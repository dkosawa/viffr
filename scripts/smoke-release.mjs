// Exercise the extracted package with its bundled Node, no source dependencies.
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = resolve(process.argv[2]);
const manifest = JSON.parse(readFileSync(join(root, 'viffr-release.json'), 'utf8'));
const headless = manifest.distribution === 'service';
for (const name of ['LICENSE', 'NOTICE']) {
  const text = readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  assert.equal(readFileSync(join(root, name), 'utf8'), text);
  if (!headless) assert.equal(readFileSync(join(root, 'apps/web/dist/licenses', `Viffr-${name}.txt`), 'utf8'), text);
}
for (const file of ['fonts.txt', 'integration-notices.txt', 'runtime-dependencies.txt', 'node-LICENSE',
  'rust/rust-dependencies.txt', 'whisper-model-MIT.txt', 'whisper.cpp-MIT.txt', 'whisper.node-MIT.txt']) {
  assert.ok(readFileSync(join(root, 'licenses', file)).length, `Missing notice for ${file}`);
}
if (headless) for (const path of ['apps/web', 'apps/desktop', 'node_modules/react', 'node_modules/vite']) assert.equal(existsSync(join(root, path)), false, `${path} must be absent from a service-only package`);
assert.equal(manifest.platform, process.platform); assert.equal(manifest.arch, process.arch);
const { distributionLayout } = await import(pathToFileURL(join(root, 'apps/host/platform/index.ts')).href);
const node = join(root, distributionLayout(process.execPath).node);
const exec = promisify(execFile);
assert.match((await exec(node, [join(root, 'viffr.mjs'), 'help'])).stdout, /Viffr service commands/);
await exec(node, [fileURLToPath(new URL('./smoke-runtime.mjs', import.meta.url)), root], { timeout: 30000 });
async function port() {
  const server = createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const value = server.address().port;
  await new Promise(resolve => server.close(resolve)); return value;
}
const temporary = mkdtempSync(join(tmpdir(), 'vf-'));
const webPort = await port(); let hostPort; do { hostPort = await port(); } while (webPort === hostPort);
const configFile = join(temporary, 'service.json');
writeFileSync(configFile, JSON.stringify({ version: 1, mode: 'release', checkout: root, release: root, runtimeSources: [root], dataDirectory: join(temporary, 'data'), webPort, hostPort }));
const child = spawn(node, [join(root, 'viffr.mjs'), 'run', '--config', configFile], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, VIFFR_WINDOWS_PREVIEW: '1' } });
let output = ''; child.stdout.on('data', b => { output += b; }); child.stderr.on('data', b => { output += b; });
let spawnError; child.on('error', error => { spawnError = error; });
try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
    if (spawnError) throw spawnError;
    if (child.exitCode !== null) throw new Error(output);
    try {
      const api = await fetch(`http://127.0.0.1:${webPort}/api/host`, { headers: { 'x-workspace-client': '1' }, signal: AbortSignal.timeout(1000) });
      assert.equal(api.status, 200); assert.equal((await api.json()).executionMode, 'release');
      const page = await fetch(`http://127.0.0.1:${webPort}/`); assert.equal(page.status, headless ? 404 : 200);
      assert.match(await page.text(), headless ? /service-only installation/ : /<html/i);
      ready = true; break;
    } catch { await delay(100); }
  }
  assert.ok(ready, `Packaged service did not become ready: ${output}`);
  const api = async (path, input) => {
    const response = await fetch(`http://127.0.0.1:${webPort}/api/${path}`, { method: input ? 'POST' : 'GET',
      headers: { 'x-workspace-client': '1', 'content-type': 'application/json' }, body: input ? JSON.stringify(input) : undefined });
    const value = await response.json(); assert.equal(response.status, 200, JSON.stringify(value)); return value;
  };
  const voice = await api('dictation/settings');
  assert.ok(voice.ready && voice.activeProviderId === 'builtin-whisper', voice.whisperUnavailable);
  const audio = readFileSync(new URL('../tests/fixtures/whisper-speech.wav', import.meta.url)).subarray(44).toString('base64');
  const result = await api('dictation/transcribe', { requestId: 'whisper-smoke', mime: 'audio/x-viffr-pcm16', audio });
  assert.match(result.text, /science museum/i);
  const created = await api('workspace-state/create', { id: 'remote-smoke', name: 'Remote workspace', description: '' });
  assert.equal(created.created.id, 'remote-smoke');
  assert.equal((await api('workspace-state/catalog')).workspaces[0].id, 'remote-smoke');
} finally {
  if (child.exitCode === null && child.signalCode === null) {
    const exited = new Promise(resolve => child.once('exit', resolve));
    try {
      const token = readFileSync(join(temporary, 'data', 'host.token'), 'utf8').trim();
      const stopped = await fetch(`http://127.0.0.1:${hostPort}/api/service/stop`, { method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ confirm: 'stop-host' }), signal: AbortSignal.timeout(3000) });
      assert.equal(stopped.status, 202);
    } catch { child.kill('SIGTERM'); }
    const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
    await exited; clearTimeout(timer);
  }
  rmSync(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
assert.equal(child.exitCode, 0, `Packaged host failed graceful shutdown: ${output}`);
console.log(`Packaged CLI, native PTY, built-in Whisper, ${headless ? 'headless API' : 'web assets'}, workspace creation and graceful shutdown passed.`);
