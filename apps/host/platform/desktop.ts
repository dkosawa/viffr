// Bundled into Desktop's main process. No renderer-supplied paths or commands.
import { execFile, spawn } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { get } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:net';
import { dirname, isAbsolute, join, resolve, win32 } from 'node:path';
import { promisify } from 'node:util';
import { distributionLayout, releaseTarget } from './distribution.ts';
import type { ServiceConfig } from '../service/config.ts';
import { recoverPersonal } from './windows-service.ts';
import { bootTaskRunning, configureStartup, type WindowsStartup } from './windows-startup.ts';
export { takeStartupChoice, configureStartup, usesBootTask, bootTaskRunning } from './windows-startup.ts';
export { servicePaths } from './service.ts';
import { servicePaths } from './service.ts';

const exec = promisify(execFile);
const present = (file: string) => !!lstatSync(file, { throwIfNoEntry: false });
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

export function desktopPlan(port: number, paths = servicePaths()) {
  const registration = join(dirname(paths.launcher), 'installation.json');
  if (present(paths.config)) {
    const config = json(paths.config);
    if (config.version !== 1 || config.interface === 'headless') throw new Error('This configuration needs a separate Viffr web dashboard.');
    if (config.webPort !== port) throw new Error(`Your existing service uses port ${config.webPort}. Enter that port under Local service settings.`);
    if (config.mode !== 'release') throw new Error('Start your development service and retry.');
    if (present(registration) && json(registration).configFile === resolve(paths.config) &&
        [paths.command, paths.launcher, paths.unit].every(present)) return 'start';
  } else if (![registration, paths.command, paths.launcher, paths.unit].some(present)) {
    if (port === 5173) return 'setup';
    throw new Error('Start your service on this port or select 5173 for automatic setup.');
  }
  throw new Error('Found an existing or incomplete Viffr installation. Check its configuration and start it manually. No files were replaced.');
}

export function validateDesktopRelease(directory: string, version: string) {
  const manifest = json(join(directory, 'viffr-release.json'));
  const node = join(directory, distributionLayout(process.execPath).node);
  if (!releaseTarget(process.platform, process.arch) || manifest.version !== 1 || manifest.distribution !== 'full' ||
      manifest.releaseVersion !== version || manifest.platform !== process.platform || manifest.arch !== process.arch ||
      ![node, join(directory, 'viffr.mjs'), join(directory, 'apps/web/dist/index.html')].every(existsSync)) {
    throw new Error('Desktop requires a matching full Viffr release for this computer.');
  }
  return node;
}

export function archiveTool(id = process.platform, env = process.env) {
  if (id !== 'win32') return '/usr/bin/tar';
  const root = env.SystemRoot ?? env.SYSTEMROOT;
  if (!root || !win32.isAbsolute(root)) throw new Error('Windows SystemRoot is unavailable.');
  return win32.join(root, 'System32', 'tar.exe');
}

// A permanent, unique directory keeps service executables independent of app
// replacement, uninstallation, disk-image ejection and old live terminal keepers.
export async function extractService(resources: string, version: string, parent: string) {
  await mkdir(parent, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(realpathSync(parent), 'desktop-'));
  try {
    await exec(archiveTool(), ['-xzf', join(resources, 'service.tar.gz'), '-C', directory], { windowsHide: true, timeout: 180000 });
    const node = validateDesktopRelease(directory, version);
    return { directory, node };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

async function requireFreePort(port: number) {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', () => reject(new Error(`Port ${port} is unavailable. Check for another local service and retry.`)));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve()));
  });
}

export async function ensureService(resources: string, version: string, port: number, progress?: (message: string) => void) {
  const paths = servicePaths();
  const plan = desktopPlan(port, paths);
  const options = { windowsHide: true, timeout: 300000 };
  if (plan === 'start') {
    progress?.('Starting the installed Viffr service…');
    await exec(paths.command, ['start'], options);
    return;
  }
  await requireFreePort(4317);
  progress?.('Unpacking the bundled service. Keep this window open…');
  const { directory, node } = await extractService(resources, version, join(dirname(paths.data), 'releases'));
  // Setup may have registered this copy even if enabling it fails. Never delete
  // a release after handing it to the installer.
  if (desktopPlan(port, paths) !== 'setup') throw new Error('Another installation completed. Retry to connect.');
  await requireFreePort(port);
  await requireFreePort(4317);
  progress?.('Installing the local service and setting up automatic startup…');
  await exec(node, [join(directory, 'viffr.mjs'), 'setup'], {
    ...options, cwd: directory, env: process.platform === 'win32' ? { ...process.env, VIFFR_WINDOWS_PREVIEW: '1' } : process.env,
  });
}

// Only compare the two release forms accepted by the Desktop packager. An
// unknown build is never implicitly older than a bundled preview.
export function newerRelease(bundle: string, installed: string) {
  const parts = (value: string) => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-alpha\.(\d+))?$/.exec(value);
    return match?.slice(1).map(n => n === undefined ? Infinity : Number(n));
  };
  const next = parts(bundle), current = parts(installed);
  if (!next || !current) return false;
  const i = next.findIndex((n, index) => n !== current[index]);
  return i >= 0 && next[i]! > current[i]!;
}

type Paths = ReturnType<typeof servicePaths>;

function registeredRelease(paths: Paths, port: number) {
  try {
    if (desktopPlan(port, paths) !== 'start') return;
    const config = json(paths.config) as ServiceConfig;
    // Legacy browser-account hosts pin a separate UI directory.
    if (config.browserAccounts || !config.release || !isAbsolute(config.release) || !isAbsolute(config.dataDirectory)
        || !Number.isInteger(config.hostPort) || config.hostPort < 1024 || config.hostPort > 65535 || config.hostPort === port) return;
    const manifest = json(join(config.release, 'viffr-release.json'));
    if (manifest.version !== 1 || manifest.distribution !== 'full' || manifest.platform !== process.platform ||
        manifest.arch !== process.arch || manifest.dataVersion !== 1 || manifest.runtimeProtocol !== 1 ||
        typeof manifest.releaseVersion !== 'string') return;
    return { config, release: config.release, version: manifest.releaseVersion as string };
  } catch {
    // A missing or incomplete registration must not interfere with opening a
    // separately started dashboard. ensureService handles offline diagnostics.
    return;
  }
}

function upgradeCandidate(paths: Paths, port: number, version: string) {
  const previous = registeredRelease(paths, port);
  return previous && newerRelease(version, previous.version) ? previous : undefined;
}

// Ask through the dashboard so no host credentials ever go to a selected port.
// The proxy checks the target ID against its own workspace store before serving
// status. Older releases return ready without a versions field.
export async function managedStatus(port: number, hostId?: string) {
  const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    get({ hostname: '127.0.0.1', port, path: '/api/service/status', agent: false,
      signal: AbortSignal.timeout(3000), headers: { 'x-workspace-client': '1',
        ...(hostId ? { 'x-viffr-target-host': hostId } : {}) } }, resolve).on('error', reject);
  });
  let body = '';
  for await (const chunk of response) {
    body += chunk;
    if (body.length > 8192) throw new Error('Unexpected Viffr service response.');
  }
  if (response.statusCode !== 200) throw new Error(`Viffr service status returned HTTP ${response.statusCode}.`);
  const status = JSON.parse(body);
  if (status.ready !== true) throw new Error('The managed service is not ready.');
  return status.versions?.service as string | undefined;
}

// The installed launcher validates the new runtime, saves the previous config,
// retains old keeper roots and restarts only the web/API process. Avoid passing
// pipes to a long-lived Windows service that could delay launcher completion.
function runLauncher(command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: 'ignore', timeout: 300000 });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('The Viffr launcher failed. Check the service logs.')));
  });
}

async function activate(paths: Paths, directory: string, port: number, hostId: string | undefined, expected: string, legacy: boolean) {
  try {
    await runLauncher(paths.command, ['mode', 'release', '--source', directory]);
  } catch (error) {
    // A stopped macOS LaunchAgent can be unloaded. In that case the launcher
    // selects the new release but cannot boot out an existing job.
    if (process.platform !== 'darwin' || json(paths.config).release !== directory) throw error;
    await runLauncher(paths.command, ['start']);
  }
  await waitForService(port, hostId, expected, legacy);
}

async function waitForService(port: number, hostId: string | undefined, expected: string, legacy = false) {
  const deadline = Date.now() + 30000;
  for (;;) {
    try {
      const actual = await managedStatus(port, hostId);
      if (actual === expected || (legacy && actual === undefined)) return;
      throw new Error(`Expected Viffr ${expected}, but the service reported ${actual ?? 'no version'}.`);
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(250);
    }
  }
}

const startupOperations = { managedStatus, configureStartup, bootTaskRunning, runLauncher, waitForService, recoverPersonal };

// Apply the installer or native menu choice only to the identified local
// service. Never send a stop request to a dashboard port or an SSH tunnel.
export async function applyDesktopStartup(port: number, mode: WindowsStartup, progress?: (message: string) => void,
  overrides: Partial<typeof startupOperations & { paths: Paths }> = {}) {
  const operations = { paths: servicePaths(), ...startupOperations, ...overrides };
  const { paths } = operations;
  const previous = registeredRelease(paths, port);
  if (!previous) throw new Error('Open the dashboard for the installed local Viffr service first.');
  const { config, version, release } = previous;
  const state = join(config.dataDirectory, 'workspace-state.json');
  // A new host creates its ID lazily on the first catalog request. Read the
  // ID from the registered data directory, never from an untrusted response.
  if (!present(state)) {
    const response = await fetch(`http://127.0.0.1:${port}/api/workspace-state/catalog`, {
      headers: { 'x-workspace-client': '1' }, redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    if (!response.ok || !present(state)) throw new Error('Could not identify the local Viffr installation.');
  }
  const hostId: string = json(state).hostId;
  const unchanged = () => {
    const current = registeredRelease(paths, port);
    if (!current || current.version !== version || JSON.stringify(current.config) !== JSON.stringify(config) ||
        json(state).hostId !== hostId) throw new Error('The local Viffr installation changed. Check the startup setting again.');
  };
  const identify = async () => {
    if (typeof hostId !== 'string' || !hostId || await operations.managedStatus(port, hostId) !== version)
      throw new Error('The open dashboard does not match the installed Viffr service.');
    unchanged();
  };
  await identify();
  const boot = mode === 'always-on';
  progress?.(boot ? 'Approve Windows startup and enter your Windows password in the Windows prompt…' : 'Approve changing to Personal mode…');
  await operations.configureStartup(paths, mode);
  // Approval can take minutes. Recheck ownership before the launcher does
  // its authenticated shutdown. Existing keepers are left in place.
  await identify();
  if (boot && await operations.bootTaskRunning(paths)) return;
  progress?.(boot ? 'Starting Always On and checking your dashboard…' : 'Starting Personal mode and checking your dashboard…');
  unchanged();
  try {
    await operations.runLauncher(paths.command, ['restart']);
    await operations.waitForService(port, hostId, version);
    if (boot && !await operations.bootTaskRunning(paths)) throw new Error('Windows did not keep the Always On task running.');
  } catch (error) {
    unchanged();
    progress?.('Checking whether Viffr can run in your current Windows session…');
    try {
      await operations.recoverPersonal(paths, { configFile: paths.config, dataDirectory: config.dataDirectory,
        hostPort: config.hostPort, source: release });
      await operations.waitForService(port, hostId, version);
    } catch (recovery) {
      throw new Error(`Could not reconnect to Viffr. Check the service logs. ${String(recovery)}`);
    }
    throw new Error(`Your dashboard is available, but the startup switch could not be verified. ${String(error)}`);
  }
}

export async function upgradeService(resources: string, version: string, port: number, running: boolean,
  progress?: (message: string) => void, operations = { paths: servicePaths(), extractService, activate, managedStatus }) {
  const { paths } = operations;
  const previous = upgradeCandidate(paths, port, version);
  if (!previous) return false;
  const { config } = previous;
  const state = join(config.dataDirectory, 'workspace-state.json');
  const hostId: string | undefined = present(state) ? json(state).hostId : undefined;
  if (running) {
    if (!hostId) return false;
    try {
      const current = await operations.managedStatus(port, hostId);
      if (current !== undefined && current !== previous.version) return false;
    } catch { return false; } // A tunnel or another host can use the same port.
  } else {
    await requireFreePort(config.hostPort);
  }
  progress?.(`Updating Viffr Service from ${previous.version} to ${version}. Keep this window open…`);
  const { directory } = await operations.extractService(resources, version, join(dirname(paths.data), 'releases'));
  try {
    // Extraction can take minutes. Never override another installation or a
    // changed port, service mode, or release while it was in progress.
    const current = upgradeCandidate(paths, port, version);
    if (!current || current.version !== previous.version || JSON.stringify(current.config) !== JSON.stringify(config))
      throw new Error('The Viffr installation changed. Retry to check the current service.');
    if (running) {
      const active = await operations.managedStatus(port, hostId);
      if (active !== undefined && active !== previous.version) throw new Error('The running service changed. Retry to reconnect.');
    } else {
      await requireFreePort(port);
      await requireFreePort(config.hostPort);
    }
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  progress?.(`Starting Viffr Service ${version}. Your terminal sessions stay running…`);
  try {
    await operations.activate(paths, directory, port, hostId, version, false);
    return true;
  } catch (error) {
    // Never overwrite a concurrent user's selection. After activation either
    // directory may contain live keepers, so retain both even on failure.
    const selected = json(paths.config);
    if (selected.mode !== 'release' || selected.release !== directory || selected.webPort !== port ||
        selected.dataDirectory !== config.dataDirectory || selected.hostPort !== config.hostPort) throw error;
    progress?.(`Restoring Viffr Service ${previous.version}…`);
    try {
      await operations.activate(paths, previous.release, port, hostId, previous.version, true);
    } catch (recovery) {
      throw new Error(`Could not verify the previous service. Check the service logs. ${String(recovery)}`);
    }
    throw new Error(`The update failed. Viffr ${previous.version} is running again at http://localhost:${port}. ${String(error)}`);
  }
}
