import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';

export interface LocalWhisperService {
  server: string; ffmpeg: string; model: string; vadModel: string;
  port: number; threads: number; memoryMaxMiB: number;
}
export function localTranscriptionCapability(platform: NodeJS.Platform = process.platform) {
  return platform === 'linux' ? { available: true } : { available: false,
    reason: 'Automatic Whisper service installation currently requires Linux with a systemd user manager. On this platform, run a local transcription server separately and configure its HTTP endpoint in Voice settings.' };
}
function quote(value: string, command = false) {
  if (/[\x00-\x1f\x7f]/.test(value)) throw new Error('Service values cannot contain control characters.');
  const escaped = value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%');
  return `"${command ? escaped.replaceAll('$', () => '$$') : escaped}"`;
}
const marker = '# Managed by Viffr local transcription v1';
export function localWhisperUnit(config: LocalWhisperService, platform: NodeJS.Platform = process.platform): string {
  const capability = localTranscriptionCapability(platform); if (!capability.available) throw new Error(capability.reason);
  for (const path of [config.server, config.ffmpeg, config.model, config.vadModel]) if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Whisper service paths must be absolute.');
  if (dirname(config.ffmpeg).includes(':')) throw new Error('The FFmpeg directory cannot contain a PATH separator.');
  if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65535) throw new Error('Choose a local service port between 1024 and 65535.');
  if (!Number.isInteger(config.threads) || config.threads < 1 || config.threads > 64) throw new Error('Choose between 1 and 64 inference threads.');
  if (!Number.isInteger(config.memoryMaxMiB) || config.memoryMaxMiB < 512 || config.memoryMaxMiB > 65536) throw new Error('Choose a memory limit between 512 and 65536 MiB.');
  const args = [config.server, '--host', '127.0.0.1', '--port', String(config.port), '--model', config.model,
    '--threads', String(config.threads), '--language', 'en', '--convert', '--tmp-dir', '.', '--vad', '--vad-model', config.vadModel];
  return `${marker}
[Unit]
Description=Viffr local Whisper transcription
After=network.target
StartLimitIntervalSec=120
StartLimitBurst=3

[Service]
Type=simple
ExecStart=${args.map(value => quote(value, true)).join(' ')}
Environment=${quote(`PATH=${dirname(config.ffmpeg)}:/usr/bin:/bin`)}
RuntimeDirectory=viffr-transcription
RuntimeDirectoryMode=0700
WorkingDirectory=%t/viffr-transcription
UMask=0077
Restart=on-failure
# Space automatic retries so even immediate failures stay below 3 starts per 120s.
RestartSec=45
TimeoutStopSec=20
KillMode=control-group
Nice=5
OOMScoreAdjust=500
MemoryMax=${config.memoryMaxMiB}M
NoNewPrivileges=true

[Install]
WantedBy=default.target
`;
}
export function localTranscriptionUnitPath(home = homedir(), env: NodeJS.ProcessEnv = process.env) {
  const config = env.XDG_CONFIG_HOME || join(home, '.config');
  if (!isAbsolute(config)) throw new Error('XDG_CONFIG_HOME must be absolute.');
  return join(config, 'systemd', 'user', 'viffr-transcription.service');
}
export function installLocalWhisperService(config: LocalWhisperService) {
  const unit = localWhisperUnit(config), path = localTranscriptionUnitPath();
  for (const executable of [config.server, config.ffmpeg]) accessSync(executable, constants.X_OK);
  for (const model of [config.model, config.vadModel]) accessSync(model, constants.R_OK);
  if (existsSync(path) && !readFileSync(path, 'utf8').startsWith(marker + '\n')) throw new Error('An unmanaged transcription service already exists. It has been preserved.');
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try { writeFileSync(temporary, unit, { mode: 0o600, flag: 'wx' }); renameSync(temporary, path); }
  finally { if (existsSync(temporary)) unlinkSync(temporary); }
  return path;
}
export async function localTranscriptionService(action: 'reload' | 'enable' | 'restart' | 'stop' | 'status') {
  const capability = localTranscriptionCapability(); if (!capability.available) throw new Error(capability.reason);
  if (!['reload', 'status'].includes(action) && (!existsSync(localTranscriptionUnitPath()) || !readFileSync(localTranscriptionUnitPath(), 'utf8').startsWith(marker + '\n'))) throw new Error('Install a Viffr-managed local transcription service first.');
  const args = action === 'reload' ? ['--user', 'daemon-reload'] : action === 'enable' ? ['--user', 'enable', '--now', 'viffr-transcription.service']
    : ['--user', action, 'viffr-transcription.service', ...(action === 'status' ? ['--no-pager'] : [])];
  return new Promise<string>((resolve, reject) => execFile('systemctl', args, { timeout: 30000, maxBuffer: 128 * 1024, windowsHide: true }, (error, stdout, stderr) => {
    if (error) reject(new Error(`Local transcription service ${action} failed: ${stderr.trim() || error.message}`)); else resolve(stdout);
  }));
}
