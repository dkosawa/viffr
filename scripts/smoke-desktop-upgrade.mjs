// Windows only. Exercise the packaged Desktop updater and native launcher in
// a temporary user installation. Never enable sign-in startup in a smoke test.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [parent, resources, version, directory, node] = process.argv.slice(2);
assert.equal(process.platform, 'win32');
assert.equal(process.env.LOCALAPPDATA, parent);
const { upgradeService, managedStatus, applyDesktopStartup } = await import(pathToFileURL(join(resources, 'desktop-service.mjs')).href);
const root = join(parent, 'Viffr');
const configFile = join(root, 'config', 'service.json');
const launcher = join(root, 'bin', 'viffr.exe');
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const cli = (...args) => execFileSync(node, [join(directory, 'viffr.mjs'), ...args], {
  timeout: 30000, env: { ...process.env, VIFFR_WINDOWS_PREVIEW: '1' },
});
const run = action => execFileSync(launcher, [action], { timeout: 30000, stdio: 'ignore' });
async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

// Simulate an earlier package by changing only the extracted fixture manifest.
const manifest = join(directory, 'viffr-release.json');
const old = '0.0.0-alpha.0';
writeFileSync(manifest, JSON.stringify({ ...read(manifest), releaseVersion: old }));
const webPort = await freePort();
let hostPort;
do { hostPort = await freePort(); } while (hostPort === webPort);
cli('init', '--checkout', directory, '--headless', '--data-dir', join(parent, 'custom-data'));
const initial = read(configFile);
writeFileSync(configFile, JSON.stringify({ ...initial, mode: 'release', release: directory, interface: 'full', webPort, hostPort }));
cli('install');
try {
  run('start');
  const catalog = async () => {
    const response = await fetch(`http://127.0.0.1:${webPort}/api/workspace-state/catalog`,
      { headers: { 'x-workspace-client': '1' }, signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, 200);
    return response.json();
  };
  // Test a real restart and identity check before the first catalog load.
  // Never register or delete a task on the runner's Windows account.
  await applyDesktopStartup(webPort, 'personal', console.log, {
    configureStartup: async () => 'personal',
  });
  console.log('Verified immediate Desktop service restart without rebooting Windows.');
  const { hostId } = await catalog();
  assert.ok(hostId);
  assert.equal(await managedStatus(webPort, hostId), old);
  assert.equal(await upgradeService(resources, version, webPort, true, console.log), true);
  assert.equal(await managedStatus(webPort, hostId), version);
  assert.equal((await catalog()).hostId, hostId);
  const after = read(configFile);
  assert.equal(after.dataDirectory, initial.dataDirectory);
  assert.equal(after.hostPort, hostPort);
  assert.ok(after.runtimeSources.includes(initial.checkout));
  assert.notEqual(after.release, directory);
  assert.equal(await upgradeService(resources, version, webPort, true), false);
  console.log('Verified automatic Windows service upgrade and repeat launch.');
} finally { run('stop'); }
