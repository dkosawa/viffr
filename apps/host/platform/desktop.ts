// Bundled into Desktop's main process. No renderer-supplied paths or commands.
import { execFile } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve, win32 } from 'node:path';
import { promisify } from 'node:util';
import { distributionLayout, releaseTarget } from './distribution.ts';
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
  const directory = await mkdtemp(join(parent, 'desktop-'));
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
