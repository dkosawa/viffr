// Desktop-only tooling. Never installs, starts, stops or upgrades the Viffr host.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { archiveTool, validateDesktopRelease } from '../apps/host/platform/desktop.ts';
import { branding } from '../packages/branding/index.ts';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const desktop = join(root, 'apps/desktop');
const manifestFile = join(desktop, 'package.json');
const electronDist = join(desktop, 'node_modules/electron/dist');
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: desktop, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.status ?? result.signal}).`);
}
function requireInstalled() {
  if (!existsSync(electronDist)) throw new Error('Desktop dependencies are not installed. Run npm run desktop:install first; see docs/desktop.md.');
}
function prepare() {
  // Display branding changes are centralized; the app identifier stays stable for storage.
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  if (manifest.productName !== branding.productName) {
    manifest.productName = branding.productName;
    writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  }
  writeFileSync(join(desktop, 'ui/branding.js'), `window.VIFFR_BRANDING = ${JSON.stringify(branding)};\n`);
  const icon = join(root, 'apps/web/public', branding.iconUrl);
  mkdirSync(join(desktop, 'build'), { recursive: true });
  cpSync(icon, join(desktop, 'build/icon.png'));
  cpSync(icon, join(desktop, 'ui/brand.png'));
}
function doctor() {
  const locked = existsSync(join(desktop, 'package-lock.json'));
  console.log(`${locked ? 'OK' : 'MISSING'} apps/desktop/package-lock.json`);
  console.log(`${existsSync(electronDist) ? 'OK' : 'MISSING'} Electron${existsSync(electronDist) ? '' : ': run npm run desktop:install'}`);
  console.log('Development uses a running service. Installers include the full native release.');
  if (!locked || !existsSync(electronDist)) process.exitCode = 1;
}
/**
 * Installed packages set up Chromium's Linux sandbox as root. A development copy needs the same
 * when the distribution restricts unprivileged user namespaces (Ubuntu 24.04 does by default).
 */
function sandboxArguments() {
  if (process.platform !== 'linux') return [];
  const restriction = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns';
  const restricted = existsSync(restriction) && readFileSync(restriction, 'utf8').trim() === '1';
  const helper = join(electronDist, 'chrome-sandbox'), stat = statSync(helper);
  if (!restricted || (stat.uid === 0 && (stat.mode & 0o4000))) return [];
  if (process.env.VIFFR_DESKTOP_NO_SANDBOX === '1') {
    console.warn('Running the development desktop WITHOUT Chromium\'s sandbox (VIFFR_DESKTOP_NO_SANDBOX=1).');
    return ['--no-sandbox'];
  }
  throw new Error(`This system restricts user namespaces, so Electron's sandbox helper must be owned by root:\n  sudo chown root:root ${helper} && sudo chmod 4755 ${helper}\nOr accept an unsandboxed development window with VIFFR_DESKTOP_NO_SANDBOX=1. Installed packages do not need this.`);
}
async function build(installers) {
  // Installed files must be readable by every user regardless of the builder's umask.
  process.umask(0o022);
  requireInstalled(); prepare();
  const version = process.argv[3] ?? JSON.parse(readFileSync(manifestFile, 'utf8')).version;
  if (!/^\d+\.\d+\.\d+(-alpha\.\d+)?$/.test(version)) throw new Error('Use a version such as 0.1.0-alpha.1.');
  const { build: electronBuild } = createRequire(manifestFile)('electron-builder');
  const { builderConfig } = await import(pathToFileURL(join(desktop, 'builder.config.mjs')).href);
  const bundleService = installers || !!process.argv[3];
  if (bundleService) {
    const release = join(root, 'dist', `viffr-${version}-${process.platform}-${process.arch}`);
    if (!existsSync(release)) throw new Error(`Build the full release first with node scripts/package-release.mjs ${version}`);
    validateDesktopRelease(release, version);
    const { build: bundle } = await import('esbuild');
    await bundle({ entryPoints: [join(root, 'apps/host/platform/desktop.ts')], platform: 'node', format: 'esm',
      bundle: true, outfile: join(desktop, 'build/desktop-service.mjs') });
    run(archiveTool(), ['-czf', join(desktop, 'build/service.tar.gz'), '-C', release, '.']);
  }
  const config = builderConfig({ productName: branding.productName, version, bundleService });
  // Unpacked builds skip installer tools so they work on any development machine.
  const files = await electronBuild({ projectDir: desktop, config, ...(installers ? {} : { dir: true }) });
  for (const file of files) console.log(file);
}
const action = process.argv[2];
try {
  if (action === 'doctor') doctor();
  else if (action === 'prepare') prepare();
  else if (action === 'install') {
    // npm blocks install scripts; fetch Electron with its own checksum-verified installer.
    run('npm', ['ci', '--no-audit', '--no-fund'], { shell: process.platform === 'win32' });
    run(process.execPath, [join(desktop, 'node_modules/electron/install.js')]);
  } else if (action === 'dev') {
    requireInstalled(); prepare();
    run(process.execPath, [join(desktop, 'node_modules/electron/cli.js'), '.', ...sandboxArguments(), ...process.argv.slice(3)]);
  } else if (action === 'build') await build(false);
  else if (action === 'package') await build(true);
  else throw new Error('Use desktop.mjs doctor|install|prepare|dev|build|package [version]');
} catch (error) { console.error(error.message); process.exitCode = 1; }
