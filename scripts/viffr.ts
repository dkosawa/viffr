import { hostPlatform, serviceVersions, ensurePrivateDirectory, createPrivateFile } from '../apps/host/platform/index.ts';
import { parseArgs } from 'node:util';
import { existsSync, realpathSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { servicePaths, configureStartup, assertServicePlatform, serviceUnit, serviceManager as platformServiceManager, installServiceCommand } from '../apps/host/platform/service.ts';
import { mcpLaunch } from '../apps/host/service/mcp.ts';
import { readConfig, writeConfig, verifyTarget, switchMode, selectedSource, serviceInterface } from '../apps/host/service/config.ts';
import type { ServiceConfig } from '../apps/host/service/config.ts';

// The stable launcher may outlive the service release it originally installed.
declare const __VIFFR_LAUNCHER_VERSION__: string;
const launcherVersion = typeof __VIFFR_LAUNCHER_VERSION__ === 'string' ? __VIFFR_LAUNCHER_VERSION__ : 'development';
const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  version: { type: 'boolean' }, config: { type: 'string' }, checkout: { type: 'string' }, 'data-dir': { type: 'string' },
  source: { type: 'string' }, 'legacy-source': { type: 'string' },
  headless: { type: 'boolean' },
  access: { type: 'string' }, workspace: { type: 'string' },
  origin: { type: 'string' }, login: { type: 'string' }, 'gateway-port': { type: 'string' },
} });
const paths = servicePaths();
const configFile = resolve(values.config ?? paths.config);
function serviceManager(action: Parameters<typeof platformServiceManager>[0]) {
  const config = readConfig(configFile);
  return platformServiceManager(action, { configFile, dataDirectory: config.dataDirectory, hostPort: config.hostPort, source: selectedSource(config) });
}
const command = positionals[0] ?? 'help';
const launcherFile = fileURLToPath(import.meta.url);
const distribution = dirname(launcherFile);
const packaged = existsSync(join(distribution, 'viffr-release.json'));
async function install() {
  const config = readConfig(configFile); verifyTarget(config);
  let contents: string | Uint8Array;
  if (packaged) contents = readFileSync(launcherFile);
  else {
    const { build } = await import('esbuild');
    const result = await build({ entryPoints: [launcherFile], bundle: true, platform: 'node', format: 'esm', packages: 'external', write: false });
    contents = result.outputFiles[0]!.contents;
  }
  for (const file of [paths.launcher, paths.command, paths.unit, join(paths.logs, 'server.log')]) ensurePrivateDirectory(dirname(file), selectedSource(config));
  writeFileSync(paths.launcher, contents, { mode: 0o600 });
  installServiceCommand(paths.command, process.execPath, paths.launcher, configFile, selectedSource(config));
  const registration = join(dirname(paths.launcher), 'installation.json');
  const metadata = JSON.stringify({ version: 1, configFile, mcp: 1, node: process.execPath, launcher: paths.launcher, windowsPreview: process.env.VIFFR_WINDOWS_PREVIEW === '1' });
  if (existsSync(registration)) writeFileSync(registration, metadata, { mode: 0o600 });
  else createPrivateFile(registration, metadata, selectedSource(config));
  writeFileSync(paths.unit, serviceUnit(process.execPath, paths.launcher, configFile, process.env.PATH ?? ''), { mode: 0o600 });
  console.log(`Installed launcher: ${paths.command}\nInstalled service: ${paths.unit}`);
  await serviceManager('daemon-reload');
}
function requireInstalledConfig() {
  const registration = JSON.parse(readFileSync(join(dirname(paths.launcher), 'installation.json'), 'utf8')) as { configFile: string };
  if (registration.configFile !== configFile) throw new Error('This configuration is not the one registered with viffr.service. Use run for a foreground instance, or install this configuration deliberately.');
}
try {
  if (values.version || command === 'version') console.log(`Viffr launcher ${launcherVersion}`);
  else if (command === 'help') {
    console.log(`Viffr service commands:
  --version                   Show the version of this launcher
  init --checkout PATH --data-dir PATH [--legacy-source PATH] [--headless]
  setup [--data-dir PATH] [--headless]  Install a downloaded release as a user service
  install                     Install the user service and stable viffr launcher
  enable                      Start now and automatically at user-manager startup
  start | stop | restart | status
  startup always-on | personal | status   Windows only. Apply at next boot.
  mode development [--source CHECKOUT]
  mode release [--source RELEASE]
  tailscale --origin HTTPS_URL --login LOGIN [--gateway-port 5180]
  tailscale off               Disable the private gateway; retains local access
  run                         Run the selected mode in the foreground
  mcp [--access full|read-only|notes|viffs] [--workspace ID]
                              Connect an MCP client to the selected installation
All commands accept --config PATH. Development uses your real data. Stop old manual servers before starting this service.`);
  } else {
    assertServicePlatform();
    hostPlatform.assertHostAvailable();
    if (command === 'setup') {
      if (!packaged) throw new Error('setup must run from an extracted release. Use init for a development checkout.');
      if (existsSync(configFile)) throw new Error(`Configuration already exists: ${configFile}. Your service and data were left unchanged. See docs/releases.md for upgrades.`);
      const release = realpathSync(distribution);
      const data = resolve(values['data-dir'] ?? paths.data);
      ensurePrivateDirectory(data, release);
      const config: ServiceConfig = { version: 1, mode: 'release', release, checkout: release, dataDirectory: realpathSync(data), runtimeSources: [release], webPort: 5173, hostPort: 4317, ...(values.headless ? { interface: 'headless' as const } : {}) };
      verifyTarget(config); ensurePrivateDirectory(dirname(configFile), selectedSource(config)); writeConfig(configFile, config);
      await install();
      console.log(await serviceManager('enable'));
      console.log(serviceInterface(config) === 'headless' ? 'Service-only installation ready. Add this machine over SSH from another Viffr dashboard (remote Viffr port 5173). Keep this release directory.' : 'Open http://localhost:5173, or install the Viffr desktop app from this release\'s installer. Keep this release directory: the service uses its bundled Node runtime.');
    } else if (command === 'init') {
      if (existsSync(configFile)) throw new Error(`Configuration already exists: ${configFile}. Use mode to change it.`);
      if (!values.checkout || !values['data-dir']) throw new Error('Provide --checkout and --data-dir explicitly.');
      const checkout = realpathSync(resolve(values.checkout));
      ensurePrivateDirectory(resolve(values['data-dir']), checkout);
      const dataDirectory = realpathSync(resolve(values['data-dir']));
      const runtimeSources = [...new Set([checkout, ...(values['legacy-source'] ? [realpathSync(resolve(values['legacy-source']))] : [])])];
      const config: ServiceConfig = { version: 1, mode: 'development', checkout, dataDirectory, runtimeSources, webPort: 5173, hostPort: 4317, ...(values.headless ? { interface: 'headless' as const } : {}) };
      verifyTarget(config); ensurePrivateDirectory(dirname(configFile), selectedSource(config)); writeConfig(configFile, config);
      console.log(`Configured development mode in ${configFile}. Data stays at ${dataDirectory}. No server was stopped or started.`);
    } else if (command === 'install') {
      await install();
    } else if (command === 'startup') {
      requireInstalledConfig();
      const mode = positionals[1] ?? 'status';
      if (mode !== 'status' && mode !== 'personal' && mode !== 'always-on') throw new Error('Choose personal, always-on or status.');
      if (mode === 'always-on') {
        verifyTarget(readConfig(configFile));
        console.log('Only enable on a trusted PC. Other local users may be able to access your dashboard while you are signed out.');
        console.log('Approve Windows Task Scheduler and enter your Windows account password in its separate prompt.');
      }
      const actual = await configureStartup(paths, mode);
      console.log(actual === 'always-on' ? 'Always On: scheduled for Windows boot.' : 'Personal: no Viffr boot task.');
    } else if (command === 'mode') {
      requireInstalledConfig();
      const mode = positionals[1];
      if (mode !== 'development' && mode !== 'release') throw new Error('Choose mode development or release.');
      const current = readConfig(configFile);
      const next = switchMode(current, mode, values.source);
      writeFileSync(`${configFile}.previous`, readFileSync(configFile), { mode: 0o600 });
      writeConfig(configFile, next);
      console.log(`Selected ${mode}: ${selectedSource(next)}. Data and browser ports are unchanged. Restarting the managed service.`);
      await serviceManager('restart');
    } else if (command === 'tailscale') {
      requireInstalledConfig();
      const config = readConfig(configFile);
      if (positionals[1] === 'off') { if (config.tailscale) config.tailscale.enabled = false; }
      else {
        if (positionals[1] || !values.origin || !values.login) throw new Error('Provide --origin and --login, or use tailscale off.');
        config.tailscale = { origin: values.origin, login: values.login, port: Number(values['gateway-port'] ?? 5180) };
      }
      verifyTarget(config);
      // writeConfig validates the complete opt-in policy before writing anything.
      writeConfig(configFile, config);
      console.log(await serviceManager('restart'));
      console.log(config.tailscale && config.tailscale.enabled !== false ? `Private gateway ready. Configure Tailscale Serve to proxy ${config.tailscale.origin} to http://127.0.0.1:${config.tailscale.port}. Access is restricted to ${config.tailscale.login}.` : 'Private gateway disabled. Local Viffr access is unchanged.');
    } else if (command === 'mcp') {
      if (positionals.length !== 1) throw new Error('Use viffr mcp [--access full|read-only|notes|viffs] [--workspace ID].');
      const launch = mcpLaunch(readConfig(configFile), {
        access: values.access ?? process.env.WORKSPACE_MCP_ACCESS,
        workspaceId: values.workspace ?? (process.env.WORKSPACE_MCP_WORKSPACE_ID || undefined),
      });
      // Resolve storage before the bridge is imported; stdout belongs exclusively to MCP.
      Object.assign(process.env, launch.env);
      await import(pathToFileURL(launch.entry).href);
    } else if (command === 'run') {
    process.env.WORKSPACE_LAUNCHER_VERSION = launcherVersion;
      const config = readConfig(configFile); verifyTarget(config);
      // Set this before importing any host module: storage paths are resolved on import.
      process.env.WORKSPACE_DATA_DIR = config.dataDirectory;
      process.env.WORKSPACE_HOST_PORT = String(config.hostPort);
      process.env.WORKSPACE_WEB_PORT = String(config.webPort);
      process.env.WORKSPACE_RUNTIME_SOURCES = JSON.stringify(config.runtimeSources);
      const entry = pathToFileURL(resolve(selectedSource(config), 'apps/host/service/run.ts')).href;
      const { runService } = await import(entry) as { runService: (config: ServiceConfig, configFile: string) => Promise<void> };
      await runService(config, configFile);
    } else if (['enable', 'start', 'stop', 'restart', 'status'].includes(command)) {
      requireInstalledConfig();
      const config = readConfig(configFile);
      if (command === 'status') console.log(JSON.stringify({ mode: config.mode, launcherVersion, configuredVersions: serviceVersions(selectedSource(config)), source: selectedSource(config), dataDirectory: config.dataDirectory, url: `http://localhost:${config.webPort}` }, null, 2));
      else if (command !== 'stop') verifyTarget(config);
      console.log(await serviceManager(command as 'enable' | 'start' | 'stop' | 'restart' | 'status'));
    } else throw new Error('Unknown command. Run with help.');
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
