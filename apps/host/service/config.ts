import { readFileSync, existsSync, realpathSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { resolve, join, dirname, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { runtimeSelection } from '../platform/index.ts';
import { validateTailscaleAccess } from '../web/tailscale.ts';
import type { TailscaleAccess } from '../web/tailscale.ts';
export interface ServiceConfig {
  version: 1; mode: 'development' | 'release'; dataDirectory: string; checkout: string;
  release?: string; runtimeSources: string[]; webPort: number; hostPort: number;
  interface?: 'full' | 'headless';
  browserAccounts?: { webRoot: string };
  tailscale?: TailscaleAccess & { enabled?: boolean };
}
export function validateConfig(value: unknown): ServiceConfig {
  const c = value as ServiceConfig;
  if (!c || c.version !== 1 || !['development', 'release'].includes(c.mode)) throw new Error('Unsupported service configuration.');
  if (c.interface !== undefined && !['full', 'headless'].includes(c.interface)) throw new Error('Unsupported service interface.');
  for (const path of [c.dataDirectory, c.checkout, ...(c.release ? [c.release] : [])]) {
    if (typeof path !== 'string' || !isAbsolute(path) || /[\0\r\n]/.test(path)) throw new Error('Service paths must be absolute.');
  }
  if (!Array.isArray(c.runtimeSources) || c.runtimeSources.some(p => typeof p !== 'string' || !isAbsolute(p) || /[\0\r\n]/.test(p))) throw new Error('Invalid runtime source paths.');
  for (const port of [c.webPort, c.hostPort]) if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Use ports between 1024 and 65535.');
  if (c.webPort === c.hostPort) throw new Error('Web and host ports must differ.');
  // Older account builds also stored member sockets here; they are ignored.
  if (c.browserAccounts !== undefined && (!c.browserAccounts || !isAbsolute(c.browserAccounts.webRoot)))
    throw new Error('Use an absolute web build path for browser accounts.');
  if (c.tailscale !== undefined) validateTailscaleAccess(c.tailscale, [c.webPort, c.hostPort]);
  if (c.tailscale?.enabled !== undefined && typeof c.tailscale.enabled !== 'boolean') throw new Error('Tailscale enabled must be a boolean.');
  if (c.mode === 'release' && !c.release) throw new Error('No release has been registered.');
  return c;
}
export function readConfig(path: string) { return validateConfig(JSON.parse(readFileSync(path, 'utf8'))); }
export function writeConfig(path: string, config: ServiceConfig) {
  validateConfig(config);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  renameSync(temporary, path);
}
export function selectedSource(config: ServiceConfig) { return config.mode === 'development' ? config.checkout : config.release!; }
export function serviceInterface(config: ServiceConfig): 'full' | 'headless' {
  if (config.interface) return config.interface;
  if (config.mode === 'release' && JSON.parse(readFileSync(join(selectedSource(config), 'viffr-release.json'), 'utf8')).distribution === 'service') return 'headless';
  return 'full';
}
export function verifyTarget(config: ServiceConfig) {
  const source = selectedSource(config);
  if (!existsSync(join(source, 'apps/host/service/run.ts'))) throw new Error('Selected source does not support service mode.');
  if (!existsSync(join(source, 'node_modules/@xterm/headless/package.json'))) throw new Error('Install the selected source dependencies first.');
  if (config.mode === 'development') {
    if (serviceInterface(config) === 'full' && !existsSync(join(source, 'node_modules/vite/package.json'))) throw new Error('Development mode requires Vite. Run npm install in the checkout.');
  } else {
    const release = JSON.parse(readFileSync(join(source, 'viffr-release.json'), 'utf8'));
    if (release.version !== 1 || release.dataVersion !== 1 || release.runtimeProtocol !== 1 || (release.distribution !== undefined && !['full', 'service'].includes(release.distribution))
      || (serviceInterface(config) === 'full' && !existsSync(join(source, 'apps/web/dist/index.html')))) throw new Error('Release is missing its build or requires an unsupported data/runtime format.');
    if (release.runtimeEngine === 'rust') runtimeSelection(source);
    else if (release.runtimeEngine !== undefined) throw new Error('Unsupported release runtime engine; existing configuration was preserved.');
  }
}
export function switchMode(config: ServiceConfig, mode: ServiceConfig['mode'], source?: string) {
  const next = { ...config, mode, ...(source ? mode === 'development' ? { checkout: realpathSync(resolve(source)) } : { release: realpathSync(resolve(source)) } : {}) };
  if (mode === 'release' && !next.release) throw new Error('No release has been registered. Build a release snapshot before selecting release mode.');
  next.runtimeSources = [...new Set([...config.runtimeSources, selectedSource(config), selectedSource(next)])];
  validateConfig(next); verifyTarget(next);
  return next;
}
