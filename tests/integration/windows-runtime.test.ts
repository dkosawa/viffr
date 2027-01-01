import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createHostPlatform, ensurePrivateDirectory, runtimeSelection, createPrivateFile } from '../../apps/host/platform/index.ts';
import { rpc } from '../../apps/host/transport.ts';
import type { TerminalUpdate } from '../../packages/sessions/index.ts';

const exec = promisify(execFile);
const native = process.platform === 'win32';
const platform = createHostPlatform('win32', { env: { ...process.env, VIFFR_WINDOWS_PREVIEW: '1' }, home: tmpdir() });

// Append one byte per tick. Overwriting a timestamp briefly truncates the
// file and can look like either a stopped worker or a new tick to a reader.
const beats = (file: string) => statSync(file, { throwIfNoEntry: false })?.size ?? 0;

// These tests deliberately spawn external keepers: assigning the test runner itself
// to a kill-on-close job would kill unrelated tests when a fixture is disposed.
test('Windows private storage, ConPTY, detached clients, duplicate launch and job cleanup', {
  skip: !native && 'Requires native Windows ACLs, named pipes, ConPTY and Job Objects', timeout: 60000,
}, async t => {
  const parent = mkdtempSync(join(tmpdir(), 'viffr windows '));
  const directory = join(parent, 'private runtime 🦀');
  const runtime = runtimeSelection();
  ensurePrivateDirectory(directory);
  const configPath = join(directory, 'config.json');
  const runtimeId = randomUUID(), token = randomUUID(), client = randomUUID();
  const powershell = platform.resolveExecutable('powershell'); assert.ok(powershell, 'Windows PowerShell must be available');
  const shell = { command: powershell, args: ['-NoLogo', '-NoProfile'] };
  createPrivateFile(configPath, JSON.stringify({ version: 1, runtimeId, token, directory, cwd: directory, ...shell, runtime }));
  const endpoint = platform.runtimeEndpoint(directory);
  const keeper = spawn(runtime.executable, ['--config', configPath], { detached: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; keeper.stderr.on('data', bytes => { log += bytes; });
  keeper.stdout.resume();
  const exited = new Promise<void>(resolve => keeper.once('exit', () => resolve()));
  t.after(async () => {
    await exec(runtime.executable, ['--cleanup-runtime', configPath]);
    await exited;
    rmSync(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const read = () => rpc<TerminalUpdate>(endpoint, token, `/read?client=${client}&after=-1`);
  const command = (path: string, data: Record<string, unknown> = {}) => rpc(endpoint, token, path, { runtimeId, client, commandId: randomUUID(), ...data });
  async function until(check: () => Promise<boolean>, message: string) {
    for (let i = 0; i < 150; i++) {
      if (keeper.exitCode !== null) assert.fail(`Keeper exited: ${log}`);
      if (await check()) return;
      await delay(50);
    }
    assert.fail(`${message}: ${log}`);
  }
  await until(async () => { try { await read(); return true; } catch { return false; } }, 'Windows runtime did not start');
  await assert.rejects(rpc(endpoint, 'wrong', '/status'), /Unauthorized/);
  await assert.rejects(command('/write', { runtimeId: 'stale', data: 'bad\r' }), /Stale/);
  await assert.rejects(exec(runtime.executable, ['--config', configPath]));
  assert.equal((await read()).state, 'running');
  await command('/resize', { cols: 87, rows: 23 });
  assert.equal((await read()).cols, 87);
  // This controller process exits completely after releasing the input lease.
  await command('/release');
  await exec(process.execPath, ['--input-type=module', '-e', `
    import { request } from 'node:http';
    const [socketPath, token, runtimeId, client] = process.argv.slice(1);
    const call = (path, data) => new Promise((resolve, reject) => {
      const text = data ? JSON.stringify(data) : '';
      const req = request({socketPath, path, method:data?'POST':'GET', headers:{authorization:'Bearer '+token,'content-length':Buffer.byteLength(text)}}, res => {
        res.resume(); res.on('end', () => res.statusCode === 200 ? resolve() : reject(Error('RPC failed')));
      }); req.on('error', reject); req.end(text);
    });
    await call('/read?client='+client+'&after=-1');
    await call('/write', {runtimeId, client, commandId:'controller-write', data:'echo AFTER_HOST_EXIT\\r'});
    await call('/release', {runtimeId, client});
  `, endpoint, token, runtimeId, client]);
  await until(async () => (await read()).snapshot?.includes('AFTER_HOST_EXIT') ?? false, 'Detached terminal lost output');
  await exec(runtime.executable, ['--validate-private-directory', directory]);
  await exec(runtime.executable, ['--validate-private-file', configPath]);
  // The shell's child deliberately detaches a grandchild. Both must stay inside
  // the keeper's job; cleanup may not report success while its heartbeat runs.
  writeFileSync(join(directory, 'descendant.cjs'), `
    const {spawn} = require('node:child_process');
    const {appendFileSync} = require('node:fs');
    if (process.argv[2] === 'worker') setInterval(() => appendFileSync('heartbeat.txt', '.'), 30);
    else { const child = spawn(process.execPath, [__filename, 'worker'], {detached:true, stdio:'ignore'}); child.unref(); }
  `);
  const nodePath = process.execPath.replaceAll("'", "''");
  await command('/write', { data: `& '${nodePath}' './descendant.cjs'\r` });
  const heartbeat = () => beats(join(directory, 'heartbeat.txt'));
  await until(async () => heartbeat() > 0, 'Detached descendant did not start');
  const firstBeat = heartbeat();
  await until(async () => heartbeat() > firstBeat, 'Descendant heartbeat did not advance');
  const originalConfig = readFileSync(configPath, 'utf8');
  try {
    writeFileSync(configPath, JSON.stringify({ ...JSON.parse(originalConfig), token: randomUUID() }));
    await assert.rejects(exec(runtime.executable, ['--check-cleanup-runtime', configPath]), /identity changed/);
    await assert.rejects(exec(runtime.executable, ['--cleanup-runtime', configPath]), /identity changed/);
  } finally { writeFileSync(configPath, originalConfig); }
  await exec(runtime.executable, ['--check-cleanup-runtime', configPath]);
  assert.equal((await read()).state, 'running', 'Cleanup preflight must not stop the shell');
  await exec(runtime.executable, ['--cleanup-runtime', configPath]);
  await exited;
  const finalBeat = heartbeat();
  assert.ok(finalBeat > firstBeat);
  await delay(250);
  assert.equal(heartbeat(), finalBeat, 'Job cleanup left a detached descendant running');
  await assert.rejects(rpc(endpoint, token, '/status'));
  await assert.rejects(exec(runtime.executable, ['--config', configPath]));
  assert.equal(JSON.parse(readFileSync(join(directory, 'cleanup-started.json'), 'utf8')).version, 1);
});

test('Windows keeper failure closes its job and stops detached descendants', {
  skip: !native && 'Requires native Windows kill-on-close Job Objects', timeout: 15000,
}, async t => {
  const parent = mkdtempSync(join(tmpdir(), 'viffr-keeper-failure-')), directory = join(parent, 'private');
  const runtime = runtimeSelection(); ensurePrivateDirectory(directory);
  const configPath = join(directory, 'config.json'), heartbeatPath = join(directory, 'heartbeat.txt');
  const worker = `setInterval(() => require('node:fs').appendFileSync(${JSON.stringify(heartbeatPath)}, '.'), 30)`;
  const shell = `const child = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(worker)}], {detached:true, stdio:'ignore'}); child.unref(); setInterval(() => {}, 1000);`;
  createPrivateFile(configPath, JSON.stringify({ version: 1, runtimeId: randomUUID(), token: randomUUID(), directory, cwd: directory,
    command: process.execPath, args: ['-e', shell], runtime }));
  const keeper = spawn(runtime.executable, ['--config', configPath], { detached: true, windowsHide: true, stdio: 'ignore' });
  const exited = new Promise<void>(resolve => keeper.once('exit', () => resolve()));
  t.after(async () => {
    await exec(runtime.executable, ['--cleanup-runtime', configPath]); await exited;
    rmSync(parent, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const heartbeat = () => beats(heartbeatPath);
  for (let i = 0; !heartbeat() && i < 100; i++) await delay(50);
  const firstBeat = heartbeat();
  assert.ok(firstBeat > 0, 'Detached descendant must be running before the keeper fails');
  await delay(150);
  assert.ok(heartbeat() > firstBeat, 'Detached descendant heartbeat must advance');
  keeper.kill(); await exited;
  // Kernel teardown can still be finishing when the keeper exit notification arrives.
  await delay(250); const finalBeat = heartbeat(); await delay(250);
  assert.ok(finalBeat > firstBeat);
  assert.equal(heartbeat(), finalBeat, 'Keeper failure left a detached descendant running');
});

test('Windows private storage refuses broad ACLs and directory junctions', {
  skip: !native && 'Requires native Windows security descriptors and junctions', timeout: 15000,
}, async () => {
  const parent = mkdtempSync(join(tmpdir(), 'viffr-acl-'));
  try {
    const runtime = runtimeSelection();
    const privatePath = join(parent, 'private');
    ensurePrivateDirectory(privatePath);
    const powershell = platform.resolveExecutable('powershell'); assert.ok(powershell);
    // Grant Everyone read access by SID; this is independent of Windows display language.
    await exec('icacls.exe', [privatePath, '/grant', '*S-1-1-0:(RX)']);
    await assert.rejects(exec(runtime.executable, ['--validate-private-directory', privatePath]), /another identity/);
    const { symlinkSync } = await import('node:fs');
    const link = join(parent, 'junction'); symlinkSync(privatePath, link, 'junction');
    await assert.rejects(exec(runtime.executable, ['--ensure-private-directory', link]), /links or junctions/);
  } finally { rmSync(parent, { recursive: true, force: true, maxRetries: 10 }); }
});
