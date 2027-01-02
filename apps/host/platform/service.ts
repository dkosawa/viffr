import { windowsServicePaths, windowsServiceManager, windowsCommandLine, installWindowsCommand } from './windows-service.ts';
import type { WindowsServiceContext } from './windows-service.ts';
export { configureStartup } from './windows-startup.ts';
export { windowsCommandLine } from './windows-service.ts';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { realpathSync, mkdirSync, readFileSync, accessSync, constants, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, isAbsolute, dirname } from 'node:path';
import { execFile } from 'node:child_process';

export function servicePaths(home = homedir(), env: NodeJS.ProcessEnv = process.env, id: NodeJS.Platform = process.platform) {
  if (id === 'win32') return windowsServicePaths(home, env);
  const config = env.XDG_CONFIG_HOME || join(home, '.config');
  const data = env.XDG_DATA_HOME || join(home, '.local', 'share');
  if (!isAbsolute(config) || !isAbsolute(data)) throw new Error('XDG directories must be absolute.');
  return { config: join(config, 'viffr', 'service.json'), launcher: join(data, 'viffr', 'launcher', 'viffr.mjs'),
    command: join(home, '.local', 'bin', 'viffr'), unit: id === 'darwin'
      ? join(home, 'Library', 'LaunchAgents', 'org.viffr.server.plist') : join(config, 'systemd', 'user', 'viffr.service'),
    data: join(data, 'viffr', 'data'), logs: join(data, 'viffr', 'logs') };
}
export function assertServicePlatform(id: NodeJS.Platform = process.platform) {
  if (!['linux', 'darwin', 'win32'].includes(id)) throw new Error('Managed services are unavailable on this platform.');
}
/** The stable command is maintained by install; clients do not depend on its Node/source paths. */
export function serviceCommandScript(node: string, launcher: string, config: string, id: NodeJS.Platform = process.platform) {
  assertServicePlatform(id);
  if (id === 'win32') throw new Error('Windows uses a native executable launcher, not a shell script.');
  const quote = (value: string) => {
    if (/[\0\r\n]/.test(value)) throw new Error('Launcher paths cannot contain control characters.');
    return `'${value.replaceAll("'", "'\\''")}'`;
  };
  return `#!/bin/sh\nexec ${quote(node)} ${quote(launcher)} "$@" --config ${quote(config)}\n`;
}
export function installServiceCommand(command: string, node: string, launcher: string, config: string, source: string) {
  if (process.platform === 'win32') installWindowsCommand(command, source);
  else writeFileSync(command, serviceCommandScript(node, launcher, config), { mode: 0o700 });
}
/** Only advertise mcp after this registered launcher has actually been upgraded to support it. */
export function installedMcpCommand(configFile: string, paths = servicePaths()): string | undefined {
  try {
    const registration = JSON.parse(readFileSync(join(dirname(paths.launcher), 'installation.json'), 'utf8'));
    if (registration.mcp !== 1 || realpathSync(registration.configFile) !== realpathSync(configFile)) return undefined;
    accessSync(paths.command, constants.X_OK);
    return paths.command;
  } catch { return undefined; }
}
/** A kernel-owned lock cannot remain stale after a crash. No lock-file stealing. */
export function hostLockAddress(directory: string, id: NodeJS.Platform = process.platform) {
  const hash = createHash('sha256').update(directory).digest('hex').slice(0, 40);
  if (id === 'linux') return `\0viffr-host-${hash}`;
  if (id === 'darwin') return join(directory, 'host-owner.sock');
  if (id === 'win32') return `\\\\.\\pipe\\viffr-host-${hash}`;
  throw new Error('Host ownership locking is unavailable on this platform.');
}
export async function acquireHostLock(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const address = hostLockAddress(realpathSync(directory));
  const server = createServer(socket => socket.destroy());
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(address, resolve); });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') throw new Error('Another host owns this data directory. Stop that host before switching modes. On macOS, a crashed host may leave host-owner.sock; verify no host is running before removing it.');
    throw error;
  }
  return () => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
export function systemdQuote(value: string, command = false) {
  if (/[\r\n\0]/.test(value)) throw new Error('Service values cannot contain control characters.');
  const escaped = value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('%', '%%');
  return `"${command ? escaped.replaceAll('$', () => '$$') : escaped}"`;
}
export function serviceUnit(node: string, launcher: string, config: string, path: string, id: NodeJS.Platform = process.platform, logs = servicePaths().logs) {
  assertServicePlatform(id);
  if (id === 'win32') return JSON.stringify({ version: 1, commandLine: windowsCommandLine([servicePaths().command, 'start']) }) + '\n';
  if (id === 'darwin') {
    const xml = (value: string) => {
      if (/[\x00-\x1f]/.test(value)) throw new Error('Service values cannot contain control characters.');
      return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
    };
    return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>
<key>Label</key><string>org.viffr.server</string>
<key>ProgramArguments</key><array>${[node, launcher, 'run', '--config', config].map(v => `<string>${xml(v)}</string>`).join('')}</array>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(path)}</string></dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>AbandonProcessGroup</key><true/>
<key>ExitTimeOut</key><integer>120</integer>
<key>ThrottleInterval</key><integer>10</integer>
<key>Umask</key><integer>63</integer>
<key>StandardOutPath</key><string>${xml(join(logs, 'server.log'))}</string>
<key>StandardErrorPath</key><string>${xml(join(logs, 'server-error.log'))}</string>
</dict></plist>\n`;
  }
  return `[Unit]\nDescription=Viffr workspace server\nAfter=network.target\nStartLimitIntervalSec=60\nStartLimitBurst=3\n\n[Service]\nType=simple\nExecStart=${[node, launcher, 'run', '--config', config].map(v => systemdQuote(v, true)).join(' ')}\nEnvironment=${systemdQuote(`PATH=${path}`)}\nRestart=on-failure\nRestartSec=3\nTimeoutStopSec=120\n# Terminal keepers deliberately outlive the service process. Never kill its cgroup.\nKillMode=process\nUMask=0077\n\n[Install]\nWantedBy=default.target\n`;
}
export async function serviceManager(action: 'daemon-reload' | 'enable' | 'start' | 'stop' | 'restart' | 'status', context?: WindowsServiceContext) {
  assertServicePlatform();
  if (process.platform === 'win32') {
    if (!context) throw new Error('Windows service operations require the registered configuration.');
    return windowsServiceManager(action, servicePaths(), context);
  }
  if (process.platform === 'darwin') {
    const domain = `gui/${process.getuid!()}`, job = `${domain}/org.viffr.server`;
    const run = (args: string[]) => new Promise<string>((resolve, reject) => {
      execFile('/bin/launchctl', args, { timeout: 130000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) reject(new Error(`launchctl ${args[0]}: ${stderr || stdout || error.message}`)); else resolve(stdout);
      });
    });
    if (action === 'daemon-reload') return 'LaunchAgent written. Use enable from a logged-in macOS desktop session.';
    if (action === 'status') return run(['print', job]);
    if (action === 'stop' || action === 'restart') {
      const status = await run(['print', job]);
      const pid = Number(status.match(/\bpid = (\d+)/)?.[1]);
      await run(['bootout', job]);
      // bootout can return before the process finishes draining requests.
      if (pid) for (let attempt = 0; ; attempt++) {
        try { process.kill(pid, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') break; throw error; }
        if (attempt >= 600) throw new Error('The previous host has not stopped. Its sessions were not force-killed.');
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      if (action === 'stop') return 'Stopped Viffr. Detached keepers are retained.';
    }
    if (action === 'enable') await run(['enable', job]);
    // A loaded job can already be running, or be stopped after a clean exit.
    let loaded = false;
    try { await run(['print', job]); loaded = true; } catch { /* bootstrap reports domain/permission errors */ }
    return loaded ? run(['kickstart', job]) : run(['bootstrap', domain, servicePaths().unit]);
  }
  return new Promise<string>((resolve, reject) => {
    const args = ['--user', action, ...(action === 'daemon-reload' ? [] : action === 'enable' ? ['--now', 'viffr.service'] : ['viffr.service']), '--no-pager'];
    execFile('systemctl', args, { timeout: 130000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`systemctl ${action}: ${stderr || stdout || error.message}`));
      else resolve(stdout);
    });
  });
}
