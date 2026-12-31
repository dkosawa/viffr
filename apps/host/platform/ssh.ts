import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { win32 } from 'node:path';
import { createServer } from 'node:net';
import { hostPlatform } from './index.ts';
import { runtimeSelection } from './runtime.ts';
import { sshPrompts } from './ssh-prompts.ts';
import { parseMachine } from '../../../packages/connections/index.ts';
import type { MachineConfig, SshChallenge } from '../../../packages/connections/index.ts';
export interface SshTunnel {
  port: number; error: () => string | undefined; close: () => Promise<void>;
  challenge?: () => SshChallenge | undefined; answer?: (id: string, answer: string) => void;
  retryable?: () => boolean;
  ready?: () => void;
}
/** Only known network failures can restart automatically; auth/trust failures wait for the user. */
export function retryableSshFailure(message: string) {
  if (/permission denied|authentication failed|host key verification failed|host identification has changed|sign-in timed out|sign-in cancelled/i.test(message)) return false;
  return /connection (?:timed out|refused|reset|closed)|network is unreachable|no route to host|could not resolve hostname|broken pipe|timeout, server .* not responding/i.test(message);
}
export function sshCapability(platform: NodeJS.Platform, executable: string | undefined) {
  if (!['linux', 'darwin', 'win32'].includes(platform)) return { available: false, reason: 'Managed SSH is supported on Linux, macOS and Windows.' };
  return executable ? { available: true } : { available: false, reason: platform === 'win32'
    ? 'Install OpenSSH Client in Windows Settings → Optional features, then restart Viffr.'
    : 'Install the OpenSSH client on this computer, then restart Viffr.' };
}
export function sshArguments(input: MachineConfig, port: number): string[] {
  const config = parseMachine(input);
  if (config.kind !== 'ssh' || !Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid SSH tunnel configuration.');
  return ['-N', '-T', '-o', 'BatchMode=no', '-o', 'StrictHostKeyChecking=ask', '-o', 'NumberOfPasswordPrompts=3', '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
    '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-o', 'PermitLocalCommand=no',
    '-o', 'ControlMaster=no', '-o', 'ControlPath=none', '-p', String(config.sshPort),
    '-L', `127.0.0.1:${port}:127.0.0.1:${config.webPort}`, ...(config.username ? ['-l', config.username] : []), config.host];
}
export function sshExecutable(platform = hostPlatform.id, env = process.env, resolve = hostPlatform.resolveExecutable) {
  const systemRoot = Object.entries(env).find(([key]) => key.toLowerCase() === 'systemroot')?.[1];
  if (platform === 'win32' && systemRoot && win32.isAbsolute(systemRoot)) {
    const native = resolve(win32.join(systemRoot, 'System32', 'OpenSSH', 'ssh.exe'));
    if (native) return native;
  }
  return resolve('ssh');
}
export function managedSshCapability() { return sshCapability(hostPlatform.id, sshExecutable()); }
export async function openSshTunnel(config: MachineConfig, options: { configFile?: string } = {}): Promise<SshTunnel> {
  const executable = sshExecutable();
  const capability = sshCapability(hostPlatform.id, executable);
  if (!capability.available || !executable) throw new Error(capability.reason);
  const helper = runtimeSelection().executable;
  const { stdout } = await promisify(execFile)(helper, ['--describe'], { timeout: 5000, maxBuffer: 16384 });
  if (JSON.parse(stdout).capabilities?.sshAskpass !== true) throw new Error('Update the local Viffr host package to enable SSH sign-in inside Viffr.');
  const socket = createServer();
  await new Promise<void>((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
  const port = (socket.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  // A bind race fails explicitly; never attach to someone else's SSH master.
  // configFile is a host-side fixture/embedding option, never a browser-supplied value.
  const args = [...(options.configFile ? ['-F', options.configFile] : []), ...sshArguments(config, port)];
  const prompts = await sshPrompts();
  const child = spawn(executable, args, { shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, ...prompts.environment, SSH_ASKPASS: helper, SSH_ASKPASS_REQUIRE: 'force', DISPLAY: process.env.DISPLAY || 'viffr:0' } });
  let message = '', failure: string | undefined, ready = false;
  child.stderr.on('data', chunk => { message = (message + String(chunk)).slice(-2000); });
  child.on('error', error => { failure = error.message; });
  const exited = new Promise<void>(resolve => child.once('close', code => { failure ??= message.trim() || `SSH tunnel closed (${code ?? 'signal'}).`; void prompts.close(); resolve(); }));
  return { port, challenge: prompts.challenge, answer: prompts.answer, error: () => prompts.error() ?? failure,
    ready: () => { ready = true; },
    retryable: () => !prompts.error() && (ready || !prompts.requested()) && !!failure && retryableSshFailure(failure), close: async () => {
    await prompts.close();
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    child.kill('SIGTERM');
    const timer = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); }, 3000);
    try { await exited; } finally { clearTimeout(timer); }
  } };
}
