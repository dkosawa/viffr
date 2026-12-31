import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateConfig, switchMode, readConfig, writeConfig, verifyTarget, serviceInterface } from '../apps/host/service/config.ts';
import type { ServiceConfig } from '../apps/host/service/config.ts';
import { servicePaths, serviceUnit, assertServicePlatform, hostLockAddress } from '../apps/host/platform/service.ts';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { assetPath, serveWeb } from '../apps/host/web/static.ts';
import { trustedBrowserRequest } from '../apps/host/web/proxy.ts';
function fixture(t: { after: (fn: () => void) => void }) {
  // macOS exposes /var through /private/var. Match the canonical paths returned
  // by mode selection and asset containment without weakening their assertions.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'viffr-service-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function target(root: string) {
  for (const file of ['apps/host/service/run.ts', 'node_modules/@xterm/headless/package.json', 'node_modules/vite/package.json']) {
    const parts = file.split('/'); const name = parts.pop()!; const directory = join(root, ...parts);
    mkdirSync(directory, { recursive: true }); writeFileSync(join(directory, name), '{}');
  }
}
test('mode changes preserve data, browser origin and trusted old keeper entry points', t => {
  const root = fixture(t), checkout = join(root, 'source'), release = join(root, 'release');
  target(checkout); target(release);
  mkdirSync(join(release, 'apps/web/dist'), { recursive: true });
  writeFileSync(join(release, 'apps/web/dist/index.html'), '<html></html>');
  writeFileSync(join(release, 'viffr-release.json'), JSON.stringify({ version: 1, dataVersion: 1, runtimeProtocol: 1 }));
  const original: ServiceConfig = { version: 1, mode: 'development', checkout, dataDirectory: join(root, 'data'), runtimeSources: [checkout], hostPort: 4317, webPort: 5173 };
  const selected = switchMode(original, 'release', release);
  assert.equal(selected.dataDirectory, original.dataDirectory);
  assert.equal(selected.webPort, 5173); assert.equal(selected.hostPort, 4317);
  assert.deepEqual(selected.runtimeSources, [checkout, release]);
  const path = join(root, 'config', 'service.json'); writeConfig(path, selected);
  assert.deepEqual(readConfig(path), selected);
  assert.equal(switchMode(selected, 'development').checkout, checkout);
  writeFileSync(join(release, 'viffr-release.json'), JSON.stringify({ version: 1, dataVersion: 2, runtimeProtocol: 1 }));
  assert.throws(() => switchMode(original, 'release', release), /unsupported/);
  assert.equal(original.mode, 'development');
  // A Rust release cannot silently fall back to Node when packaging is incomplete.
  writeFileSync(join(release, 'viffr-release.json'), JSON.stringify({ version: 1, dataVersion: 1, runtimeProtocol: 1, runtimeEngine: 'rust' }));
  assert.throws(() => switchMode(original, 'release', release), /runtime:build/);
  assert.equal(original.mode, 'development');
  assert.deepEqual(original.runtimeSources, [checkout]);
  writeFileSync(join(release, 'viffr-release.json'), JSON.stringify({ version: 1, dataVersion: 1, runtimeProtocol: 1, runtimeEngine: 'unknown' }));
  assert.throws(() => switchMode(original, 'release', release), /Unsupported release runtime engine/);
});
test('invalid service configuration cannot select relative data paths or conflicting ports', t => {
  const root = fixture(t);
  const valid = { version: 1, mode: 'development', checkout: root, dataDirectory: root, runtimeSources: [root], webPort: 5173, hostPort: 4317 };
  assert.throws(() => validateConfig({ ...valid, dataDirectory: '../data' }), /absolute/);
  assert.throws(() => validateConfig({ ...valid, hostPort: 5173 }), /differ/);
  assert.throws(() => validateConfig({ ...valid, mode: 'release' }), /No release/);
  assert.throws(() => validateConfig({ ...valid, runtimeSources: ['relative'] }), /runtime/);
  assert.throws(() => validateConfig({ ...valid, interface: 'unknown' }), /interface/);
});
test('service-only targets need neither Vite nor web assets, and retain explicit headless mode across switches', t => {
  const root = fixture(t), checkout = join(root, 'source'), release = join(root, 'release');
  for (const path of [checkout, release]) {
    target(path); rmSync(join(path, 'node_modules/vite'), { recursive: true });
  }
  writeFileSync(join(release, 'viffr-release.json'), JSON.stringify({ version: 1, dataVersion: 1, runtimeProtocol: 1, distribution: 'service' }));
  const config: ServiceConfig = { version: 1, mode: 'development', checkout, dataDirectory: join(root, 'data'), runtimeSources: [checkout], hostPort: 4317, webPort: 5173 };
  assert.throws(() => verifyTarget(config), /Vite/);
  assert.doesNotThrow(() => verifyTarget({ ...config, interface: 'headless' }));
  const selected = switchMode(config, 'release', release);
  assert.equal(serviceInterface(selected), 'headless');
  assert.throws(() => verifyTarget({ ...selected, interface: 'full' }), /missing its build/);
  assert.equal(serviceInterface(switchMode({ ...selected, interface: 'headless' }, 'development')), 'headless');
  writeFileSync(join(release, 'viffr-release.json'), JSON.stringify({ version: 1, dataVersion: 1, runtimeProtocol: 1, distribution: 'unknown' }));
  assert.throws(() => verifyTarget({ ...selected, interface: 'headless' }), /unsupported/);
});
test('Linux unit preserves detached keepers and safely quotes executable paths', () => {
  const unit = serviceUnit('/node path/node', '/app%name/launcher.mjs', '/config/$literal.json', '/bin:/custom path', 'linux');
  assert.match(unit, /KillMode=process/);
  assert.match(unit, /"\/node path\/node"/);
  assert.match(unit, /app%%name/);
  assert.match(unit, /\$\$literal/);
  assert.match(unit, /Restart=on-failure/);
  assert.throws(() => serviceUnit('/node\nInjected=yes', '/app', '/config', '/bin', 'linux'), /control/);
  assert.doesNotThrow(() => assertServicePlatform('win32'));
  assert.throws(() => assertServicePlatform('freebsd'), /unavailable/);
  assert.doesNotThrow(() => assertServicePlatform('darwin'));
  assert.ok(servicePaths(tmpdir(), {}, 'linux').config.endsWith(join('.config', 'viffr', 'service.json')));
});
test('Linux ownership addresses are deterministic and short even for deeply nested data', () => {
  const a = hostLockAddress('/data/' + 'long'.repeat(100), 'linux');
  assert.equal(a, hostLockAddress('/data/' + 'long'.repeat(100), 'linux'));
  assert.ok(a.startsWith('\0')); assert.ok(Buffer.byteLength(a) < 100);
  assert.notEqual(a, hostLockAddress('/other', 'linux'));
});
test('production assets cannot expose source, traverse paths or follow external symlinks', t => {
  const root = fixture(t), web = join(root, 'web'); mkdirSync(web);
  writeFileSync(join(web, 'index.html'), 'hello'); writeFileSync(join(root, 'secret.txt'), 'private');
  assert.equal(assetPath(web, '/'), join(web, 'index.html'));
  assert.throws(() => assetPath(web, '/../secret.txt'));
  assert.throws(() => assetPath(web, '/%2e%2e/secret.txt'));
  assert.throws(() => assetPath(web, '/%5csecret.txt'));
  assert.throws(() => assetPath(web, '/missing.js'));
  try { symlinkSync(join(root, 'secret.txt'), join(web, 'link.txt')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EPERM') return; throw error; }
  assert.throws(() => assetPath(web, '/link.txt'));
});
test('other sites cannot frame the web app', async t => {
  const web = join(fixture(t), 'web'); mkdirSync(web); writeFileSync(join(web, 'index.html'), 'hello');
  const server = createServer((request, response) => serveWeb(request, response, web, { dataDirectory: web, hostPort: 1, webPort: (server.address() as AddressInfo).port }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); });
  const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  assert.equal(await response.text(), 'hello');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
});
test('browser API requires a stable loopback host and matching origin', () => {
  assert.ok(trustedBrowserRequest({ headers: { host: 'localhost:5173', origin: 'http://localhost:5173' } }, 5173));
  assert.ok(!trustedBrowserRequest({ headers: { host: 'localhost:5173', origin: 'https://evil.example' } }, 5173));
  assert.ok(!trustedBrowserRequest({ headers: { host: 'evil.example:5173' } }, 5173));
});

test('macOS LaunchAgent escapes paths and preserves detached process groups', () => {
  const unit = serviceUnit('/node & path/node', '/app/launcher', '/config/<file>', '/bin', 'darwin', '/logs');
  assert.match(unit, /node &amp; path/); assert.match(unit, /&lt;file&gt;/);
  assert.match(unit, /<key>AbandonProcessGroup<\/key><true\/>/);
  assert.match(unit, /<key>Umask<\/key><integer>63<\/integer>/);
  assert.match(unit, /<key>SuccessfulExit<\/key><false\/>/);
  assert.throws(() => serviceUnit('/node\n', '/app', '/config', '/bin', 'darwin'), /control/);
  assert.ok(servicePaths('/Users/test', {}, 'darwin').unit.endsWith(join('Library', 'LaunchAgents', 'org.viffr.server.plist')));
});

test('Windows service paths use LOCALAPPDATA and native separators with an executable launcher', () => {
  const paths = servicePaths('C:\\Users\\Test', { LOCALAPPDATA: 'D:\\Private app data' }, 'win32');
  assert.equal(paths.config, 'D:\\Private app data\\Viffr\\config\\service.json');
  assert.equal(paths.command, 'D:\\Private app data\\Viffr\\bin\\viffr.exe');
  assert.equal(paths.data, 'D:\\Private app data\\Viffr\\data');
  assert.throws(() => servicePaths('C:\\Users\\Test', { LOCALAPPDATA: 'relative' }, 'win32'), /absolute/);
});
