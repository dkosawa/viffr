// Exercise the extracted runtime and its shipped platform adapter, without source dependencies.
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

export async function smokeRuntime(root) {
  const manifest = JSON.parse(readFileSync(join(root, 'runtime-manifest.json'), 'utf8'));
  const binary = join(root, manifest.executable);
  assert.equal(createHash('sha256').update(readFileSync(binary)).digest('hex'), manifest.sha256);
  const description = JSON.parse((await promisify(execFile)(binary, ['--describe'], { timeout: 5000 })).stdout);
  assert.equal(description.engine, 'rust'); assert.equal(description.protocol, 1);
  const adapter = await import(pathToFileURL(join(root, 'apps/host/platform/index.ts')).href);
  const platform = adapter.createHostPlatform(process.platform, { env: { ...process.env, VIFFR_WINDOWS_PREVIEW: '1' }, home: tmpdir() });
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'vfr-')));
  const directory = join(temporary, 'private');
  adapter.ensurePrivateDirectory(directory);
  const configPath = join(directory, 'config.json');
  const token = randomUUID(), runtimeId = randomUUID(), client = randomUUID();
  adapter.createPrivateFile(configPath, JSON.stringify({ version: 1, runtimeId, token, directory, command: process.execPath,
    args: ['-e', 'require("node:readline").createInterface({input:process.stdin}).on("line", line => setTimeout(() => console.log("RESULT:"+line), 200));'], cwd: directory }));
  const child = spawn(binary, ['--config', configPath], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', spawnError;
  child.stdout.on('data', bytes => { output += bytes; }); child.stderr.on('data', bytes => { output += bytes; });
  child.on('error', error => { spawnError = error; });
  const exited = new Promise(resolve => child.once('exit', resolve));
  function rpc(path, data, credential = token) {
    return new Promise((resolve, reject) => {
      const body = data === undefined ? '' : JSON.stringify(data);
      const req = request({ socketPath: platform.runtimeEndpoint(directory), path, method: data === undefined ? 'GET' : 'POST',
        headers: { authorization: `Bearer ${credential}`, 'content-length': Buffer.byteLength(body) } }, response => {
        let bytes = ''; response.setEncoding('utf8'); response.on('data', chunk => { bytes += chunk; });
        response.on('end', () => { try { const data = JSON.parse(bytes); response.statusCode === 200 ? resolve(data) : reject(new Error(data.error)); } catch (e) { reject(e); } });
        response.on('error', reject);
      });
      req.setTimeout(5000, () => req.destroy(new Error('Runtime timed out'))); req.on('error', reject); req.end(body);
    });
  }
  const read = () => rpc(`/read?client=${client}&after=-1`);
  const command = (path, data = {}) => rpc(path, { runtimeId, client, commandId: randomUUID(), ...data });
  async function waitFor(check, message) {
    for (let i = 0; i < 100; i++) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Runtime exited: ${output}`);
      if (await check()) return;
      await delay(50);
    }
    throw new Error(`${message}: ${output}`);
  }
  try {
    await waitFor(async () => { try { await read(); return true; } catch { return false; } }, 'Runtime did not start');
    await assert.rejects(rpc('/status', undefined, 'incorrect'), /Unauthorized/);
    await command('/resize', { cols: 80, rows: 24 });
    await command('/write', { data: "VIF_FR_RUST_OK\r" });
    await command('/release'); await delay(400);
    await waitFor(async () => (await read()).snapshot?.includes('RESULT:VIF_FR_RUST_OK'), 'PTY did not produce expected output');
    assert.equal((await read()).cols, 80);
    await command('/stop');
    await waitFor(async () => (await read()).state === 'exited', 'Owned shell did not stop');
  } finally {
    if (!spawnError && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM'); const timeout = setTimeout(() => child.kill('SIGKILL'), 5000);
      await exited; clearTimeout(timeout);
    }
    rmSync(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  console.log('Rust PTY authentication, resize, detached output, reconnect and stop passed.');
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await smokeRuntime(resolve(process.argv[2] ?? '.'));
