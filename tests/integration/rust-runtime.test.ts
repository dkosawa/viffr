import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer, connect } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import headless from '@xterm/headless';
import { runtimeSelection } from '../../apps/host/platform/index.ts';
import { rpc } from '../../apps/host/transport.ts';
import type { TerminalUpdate } from '../../packages/sessions/index.ts';

const exec = promisify(execFile);
const root = process.env.VIFFR_RUNTIME_TEST_ROOT;
let executable: string | undefined;
try { executable = runtimeSelection(root).executable; } catch (error) { if (process.env.CI && process.platform !== 'win32') throw error; }

test('Rust PTY survives controller exit, preserves screens, orders input and bounds readers', {
  timeout: 40000,
  skip: process.platform === 'win32' ? 'Windows private IPC/containment is not implemented.' : !executable ? 'Build the Rust runtime with npm run runtime:build first.' : false,
}, async t => {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'vfr-')));
  const configPath = join(directory, 'config.json'), socket = join(directory, 'control.sock');
  const probe = createServer();
  try {
    await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(join(directory, 'probe'), resolve); });
    await new Promise<void>(resolve => probe.close(() => resolve()));
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    if (!process.env.CI && ['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) { t.skip('Sandbox blocks Unix listeners; run native tests outside it.'); return; }
    throw error;
  }
  const runtimeId = randomUUID(), token = randomUUID(), client = randomUUID();
  writeFileSync(configPath, JSON.stringify({ version: 1, runtimeId, token, directory, command: '/bin/sh', args: ['-i'], cwd: directory }), { mode: 0o600 });
  const child = spawn(executable!, ['--config', configPath], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stderr.on('data', bytes => { log += bytes; });
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
  const read = (after = -1, actor = client) => rpc<TerminalUpdate>(socket, token, `/read?client=${actor}&after=${after}`);
  const command = (path: string, data: Record<string, unknown> = {}) => rpc(socket, token, path, { runtimeId, client, commandId: randomUUID(), ...data });
  async function until(check: () => Promise<boolean>, message: string) {
    for (let i = 0; i < 100; i++) { if (child.exitCode !== null) throw new Error(log); if (await check()) return; await delay(30); }
    assert.fail(`${message}: ${log}`);
  }
  try {
    await until(async () => { try { await read(); return true; } catch { return false; } }, 'Runtime did not start');
    await assert.rejects(rpc(socket, 'wrong', '/status'), /Unauthorized/);
    await assert.rejects(command('/write', { runtimeId: 'stale', data: 'bad\r' }), /Stale/);
    const other = randomUUID(); assert.equal((await read(-1, other)).control, false);
    await assert.rejects(command('/write', { client: other, data: 'bad\r' }), /another view/);
    // An independent controller process exits completely; the runtime and delayed job survive it.
    await command('/release');
    await exec(process.execPath, ['--input-type=module', '-e', `
      import {request} from 'node:http';
      const [socketPath, token, runtimeId, client, input] = process.argv.slice(1);
      const call = (path, data) => new Promise((resolve, reject) => {
        const text = data ? JSON.stringify(data) : '';
        const req = request({socketPath,path,method:data?'POST':'GET',headers:{authorization:'Bearer '+token,'content-length':Buffer.byteLength(text)}},res=>{res.resume();res.on('end',()=>res.statusCode===200?resolve():reject(Error('RPC failed')))});
        req.on('error',reject);req.end(text);
      });
      await call('/read?client='+client+'&after=-1');
      await call('/write',{runtimeId,client,commandId:'controller-write',data:input});
      await call('/release',{runtimeId,client});
    `, socket, token, runtimeId, client, "sleep 0.2; printf 'AFTER_%s\\n' 'HOST_EXIT'\r"]);
    await until(async () => (await read()).snapshot?.includes('AFTER_HOST_EXIT') ?? false, 'Detached work did not finish');
    if (process.platform === 'linux') {
      // The runtime adopts orphaned background jobs and must reap them while the shell keeps running.
      const zombies = () => readdirSync('/proc').filter(pid => /^\d+$/.test(pid)).filter(pid => {
        try { const [state, parent] = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)!.split(' '); return state === 'Z' && Number(parent) === child.pid; }
        catch { return false; }
      });
      await command('/write', { data: "(sh -c 'sleep 0.1' &); printf 'ORPHAN_%s\\n' STARTED\r" });
      await until(async () => (await read()).snapshot?.includes('ORPHAN_STARTED') ?? false, 'Orphaned job did not start');
      await delay(300);
      await until(async () => zombies().length === 0, `Adopted processes were not reaped (${zombies().join(', ')})`);
    }
    const commandId = randomUUID();
    const data = "printf 'ONCE\\n' >> once.txt\r";
    await command('/write', { commandId, data }); await command('/write', { commandId, data });
    await assert.rejects(command('/write', { commandId, data: 'different' }), /reused/);
    await until(async () => { try { return readFileSync(join(directory, 'once.txt'), 'utf8') === 'ONCE\n'; } catch { return false; } }, 'Command did not execute exactly once');
    await command('/resize', { cols: 87, rows: 23 });
    assert.equal((await read()).cols, 87);
    await command('/write', { data: "printf '\\033[?1049h\\033[2J\\033[HEDITOR_%s\\033[?2004h' '🦀'\r" });
    await until(async () => (await read()).snapshot?.includes('EDITOR_🦀') ?? false, 'Alternate screen missing');
    const view = new headless.Terminal({ cols: 87, rows: 23, allowProposedApi: true });
    try {
      const update = await read();
      await new Promise<void>(resolve => view.write(update.snapshot!, resolve));
      assert.equal(view.buffer.active.type, 'alternate');
      assert.match(view.buffer.active.getLine(0)?.translateToString() ?? '', /EDITOR_🦀/);
    } finally { view.dispose(); }
    await command('/write', { data: "printf '\\033[?1049l'\r" });
    // Dashboard/full-workspace views can have different heights. Every line
    // must remain in the reconstructed xterm buffer after a grow/shrink cycle.
    await command('/resize', { cols: 84, rows: 23 });
    await command('/write', { data: "for i in $(seq 1 28); do printf 'tick %03d\\n' \"$i\"; done\r" });
    await until(async () => (await read()).snapshot?.includes('tick 028') ?? false, 'Initial ticks missing');
    await command('/resize', { cols: 89, rows: 31 });
    await command('/write', { data: "for i in $(seq 29 35); do printf 'tick %03d\\n' \"$i\"; done\r" });
    await until(async () => (await read()).snapshot?.includes('tick 035') ?? false, 'Expanded ticks missing');
    await command('/resize', { cols: 84, rows: 23 });
    await command('/write', { data: "for i in $(seq 36 42); do printf 'tick %03d\\n' \"$i\"; done\r" });
    await until(async () => (await read()).snapshot?.includes('tick 042') ?? false, 'Final ticks missing');
    const resized = new headless.Terminal({ cols: 84, rows: 23, scrollback: 2000, allowProposedApi: true });
    try {
      const update = await read();
      await new Promise<void>(resolve => resized.write(update.snapshot!, resolve));
      const buffer = resized.buffer.active;
      const contents = Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i)?.translateToString() ?? '').join('\n');
      for (let tick = 1; tick <= 42; tick++) assert.ok(contents.includes(`tick ${String(tick).padStart(3, '0')}`), `Resize lost tick ${tick}`);
    } finally { resized.dispose(); }
    // Four incomplete HTTP requests saturate the fixed worker pool, but output must keep draining.
    await command('/write', { data: "sleep 0.2; head -c 700000 /dev/zero | tr '\\000' x; printf '\\nAFTER_%s\\n' FLOOD\r" });
    const slow = Array.from({ length: 4 }, () => connect(socket));
    for (const socket of slow) { socket.on('error', () => {}); socket.write('GET /status HTTP/1.1\r\n'); }
    await delay(2200); for (const socket of slow) socket.destroy();
    await read();
    await until(async () => (await read()).snapshot?.includes('AFTER_FLOOD') ?? false, 'Output flood stalled');
    const monitor = await rpc<TerminalUpdate & { resync?: boolean }>(socket, token, '/events?after=0');
    assert.equal(monitor.control, false); assert.equal(monitor.resync, true);
    assert.equal((await read()).control, true);
    // A second executable cannot claim this identity, remove its socket or restart its shell.
    await assert.rejects(exec(executable!, ['--config', configPath]), /Cannot bind/);
    assert.equal((await read()).state, 'running');
    await command('/stop');
    await until(async () => (await read()).state === 'exited', 'Explicit stop failed');
  } finally {
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
    await exited; clearTimeout(timer);
    rmSync(directory, { recursive: true, force: true });
  }
});
