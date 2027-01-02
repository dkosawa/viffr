import { closeSync, copyFileSync, openSync, readFileSync } from 'node:fs';
import { spawn, execFile } from 'node:child_process';
import { request } from 'node:http';
import { win32, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { runtimeSelection } from './runtime.ts';
import { usesBootTask, windowsStartup } from './windows-startup.ts';
import { windowsPrivatePath } from './windows.ts';

export function windowsServicePaths(home: string, env: NodeJS.ProcessEnv) {
  const local = Object.entries(env).find(([key]) => key.toLowerCase() === 'localappdata')?.[1] || win32.join(home, 'AppData', 'Local');
  if (!win32.isAbsolute(local)) throw new Error('LOCALAPPDATA must be absolute.');
  const root = win32.join(local, 'Viffr');
  return { config: win32.join(root, 'config', 'service.json'), launcher: win32.join(root, 'launcher', 'viffr.mjs'),
    command: win32.join(root, 'bin', 'viffr.exe'), unit: win32.join(root, 'launcher', 'startup.json'),
    data: win32.join(root, 'data'), logs: win32.join(root, 'logs') };
}
/** Windows argv quoting for CreateProcess, never cmd.exe or PowerShell parsing. */
export function windowsCommandLine(args: readonly string[]) {
  return args.map(value => {
    if (/[\0\r\n]/.test(value)) throw new Error('Service values cannot contain control characters.');
    return '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
  }).join(' ');
}
export function installWindowsCommand(command: string, source: string) {
  // This immutable runtime also contains the small argv-preserving launcher.
  copyFileSync(runtimeSelection(source).executable, command);
}
export interface WindowsServiceContext {
  configFile: string; dataDirectory: string; hostPort: number; source: string;
}
type Paths = ReturnType<typeof windowsServicePaths>;
function hostCall(context: WindowsServiceContext, stop = false): Promise<void> {
  const token = readFileSync(join(context.dataDirectory, 'host.token'), 'utf8').trim();
  return new Promise((resolve, reject) => {
    const data = stop ? JSON.stringify({ confirm: 'stop-host' }) : '';
    const req = request({ hostname: '127.0.0.1', port: context.hostPort, path: stop ? '/api/service/stop' : '/api/service/status',
      method: stop ? 'POST' : 'GET', agent: false, headers: { authorization: `Bearer ${token}`, connection: 'close', 'content-length': Buffer.byteLength(data) } }, response => {
      response.once('error', reject);
      response.resume(); response.once('end', () => {
        if (response.statusCode === (stop ? 202 : 200)) resolve();
        else reject(Object.assign(new Error(`The host rejected this service request (${response.statusCode}); no process was terminated.`), { code: response.statusCode === 503 ? 'EHOSTSTARTING' : 'EHOSTREJECTED' }));
      });
    });
    req.setTimeout(3000, () => req.destroy(new Error('The host did not respond; no process was terminated.')));
    req.on('error', reject); req.end(data);
  });
}
async function running(context: WindowsServiceContext, readyOnly = false) {
  try { await hostCall(context); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EHOSTSTARTING') return !readyOnly;
    if (['ENOENT', 'ECONNREFUSED'].includes((error as NodeJS.ErrnoException).code ?? '')) return false;
    throw error;
  }
}
export async function windowsServiceManager(action: 'daemon-reload' | 'enable' | 'start' | 'stop' | 'restart' | 'status', paths: Paths, context: WindowsServiceContext) {
  if (action === 'daemon-reload') return 'Windows launcher installed. Enable to start now and at sign-in.';
  if (action === 'status') return await running(context) ? 'Viffr is running.' : 'Viffr is stopped.';
  if (action === 'stop' || action === 'restart') {
    if (await running(context)) {
      for (let i = 0; !await running(context, true); i++) {
        if (i >= 150) throw new Error('The host is still starting; no process was terminated.');
        await delay(100);
      }
      try { await hostCall(context, true); }
      catch (error) {
        if (!['ECONNRESET', 'EPIPE'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
        // A close may race the acknowledgement on Windows. Success still requires
        // the independent status checks below to confirm the listener is gone.
      }
      let stopped = false;
      for (let i = 0; i < 600; i++) {
        try { if (!await running(context)) { stopped = true; break; } }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ECONNRESET') throw error; }
        await delay(200);
      }
      if (!stopped) throw new Error('The host has not finished stopping. Its terminal processes were preserved.');
    }
    if (action === 'stop') return 'Stopped Viffr. Detached keepers are retained.';
  }
  if (action === 'enable') {
    const startup = JSON.parse(readFileSync(paths.unit, 'utf8'));
    const expected = windowsCommandLine([paths.command, 'start']);
    if (startup.version !== 1 || startup.commandLine !== expected) throw new Error('Invalid Windows startup registration. Run install again.');
    const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT;
    if (!systemRoot || !win32.isAbsolute(systemRoot)) throw new Error('Windows SystemRoot is unavailable.');
    await promisify(execFile)(win32.join(systemRoot, 'System32', 'reg.exe'), ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'Viffr', '/t', 'REG_SZ', '/d', expected, '/f'], { windowsHide: true, timeout: 10000 });
  }
  if (await running(context)) return 'Viffr is already running.';
  if (usesBootTask(paths) && await windowsStartup(paths, 'start') === 'always-on') {
    for (let i = 0; i < 200; i++) {
      if (await running(context, true)) return 'Viffr is running through Windows Task Scheduler.';
      await delay(100);
    }
    throw new Error('The Always On task did not start Viffr. Check Task Scheduler and your Windows account password.');
  }
  return startPersonal(paths, context, process.execPath, [paths.launcher, 'run', '--config', context.configFile]);
}

// Desktop runs inside Electron. Use the registered native launcher for a
// one-time fallback without changing the user's scheduled task or its password.
export async function recoverPersonal(paths: Paths, context: WindowsServiceContext) {
  if (await running(context)) return;
  await startPersonal(paths, context, paths.command, ['run']);
}

async function startPersonal(paths: Paths, context: WindowsServiceContext, executable: string, args: string[]) {
  windowsPrivatePath(paths.logs, 'ensure-private-directory', context.source);
  const log = openSync(join(paths.logs, 'server.log'), 'a');
  try {
    const child = spawn(executable, args, {
      detached: true, windowsHide: true, stdio: ['ignore', log, log], env: process.env,
    });
    let failed: Error | undefined;
    child.on('error', error => { failed = error; }); child.unref();
    for (let i = 0; i < 150; i++) {
      if (failed) throw failed;
      if (await running(context, true)) return 'Started Viffr on Windows. It runs in this user session and ends at sign-out.';
      if (child.exitCode !== null) throw new Error(`Viffr exited during startup. See ${join(paths.logs, 'server.log')}`);
      await delay(100);
    }
    throw new Error(`Viffr has not become ready. See ${join(paths.logs, 'server.log')}; no process was terminated.`);
  } finally { closeSync(log); }
}
