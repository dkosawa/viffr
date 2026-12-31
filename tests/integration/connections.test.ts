import { WebSocket } from 'ws';
import { once } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import type { MachineIndex } from '../../packages/connections/index.ts';
import { machineApiPath, remoteWorkspaceId } from '../../packages/connections/index.ts';
import { prepareRuntimeCleanup } from '../../apps/host/runtime-cleanup.ts';
import type { TerminalRecord } from '../../packages/sessions/index.ts';

// This test exercises native PTYs and verified cleanup, currently implemented on Linux.
test('headless hosts support remote creation, isolated files/layouts/terminals, reconnect and identity checks', { timeout: 60000, skip: process.platform !== 'linux' }, async t => {
  const ports = new Set<number>();
  async function port() {
    const probe = createServer();
    await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
    const value = (probe.address() as { port: number }).port;
    await new Promise<void>(resolve => probe.close(() => resolve()));
    if (ports.has(value)) return port(); ports.add(value); return value;
  }
  let localPort: number, localHostPort: number, remotePort: number, remoteHostPort: number;
  try { localPort = await port(); localHostPort = await port(); remotePort = await port(); remoteHostPort = await port(); }
  catch (error) { if (!process.env.CI && ['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) { t.skip('Sandbox blocks listeners; run outside the sandbox on Linux'); return; } throw error; }
  const root = mkdtempSync(join(tmpdir(), 'vf-remote-')), source = fileURLToPath(new URL('../..', import.meta.url));
  const localData = join(root, 'local'), remoteData = join(root, 'remote');
  const children: ChildProcess[] = []; let terminal: TerminalRecord | undefined;
  async function stop(child: ChildProcess) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<void>(resolve => child.once('exit', () => resolve())); child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000); await exited; clearTimeout(timer);
  }
  async function request(webPort: number, path: string, input?: unknown, expected = 200) {
    const response = await fetch(`http://127.0.0.1:${webPort}${path}`, { method: input === undefined ? 'GET' : 'POST',
      headers: { 'x-workspace-client': '1', 'content-type': 'application/json' }, body: input === undefined ? undefined : JSON.stringify(input), signal: AbortSignal.timeout(15000) });
    const value = await response.json(); assert.equal(response.status, expected, JSON.stringify(value)); return value;
  }
  async function start(data: string, webPort: number, hostPort: number) {
    const config = join(root, `${webPort}.json`);
    writeFileSync(config, JSON.stringify({ version: 1, mode: 'development', interface: 'headless', checkout: source, dataDirectory: data, runtimeSources: [source], webPort, hostPort }));
    const child = spawn(process.execPath, [join(source, 'scripts/viffr.ts'), 'run', '--config', config], { env: { ...process.env, SHELL: '/bin/sh', DISPLAY: '', WAYLAND_DISPLAY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child); let output = ''; child.stdout!.on('data', chunk => { output += chunk; }); child.stderr!.on('data', chunk => { output += chunk; });
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) throw new Error(output);
      try { await request(webPort, '/api/host'); return child; } catch { await delay(100); }
    }
    throw new Error(`Headless service failed to start: ${output}`);
  }
  try {
    let local = await start(localData, localPort, localHostPort); let remote = await start(remoteData, remotePort, remoteHostPort);
    for (const webPort of [localPort, remotePort]) {
      const response = await fetch(`http://127.0.0.1:${webPort}/`); assert.equal(response.status, 404); assert.match(await response.text(), /service-only/);
      assert.equal((await request(webPort, '/api/host')).connectionProtocol, 1);
    }
    await request(localPort, '/api/workspace-state/create', { id: 'same', name: 'Local', description: '' });
    const added = await request(localPort, '/api/connections/add', { name: 'Remote', kind: 'forwarded', localPort: remotePort, webPort: remotePort }) as MachineIndex;
    const id = added.machines[0]!.id;
    await request(localPort, `/api/connections/${id}/refresh`, {});
    const online = await request(localPort, '/api/connections') as MachineIndex;
    assert.equal(online.machines[0]!.status, 'online', online.machines[0]!.error);
    const hostId = online.machines[0]!.hostId!;
    const api = (path: string, input?: unknown, expected = 200) => request(localPort, machineApiPath(id, hostId, path), input, expected);
    await api('/api/workspace-state/create', { id: 'same', name: 'Remote', description: '' });
    assert.equal((await request(localPort, '/api/workspace-state/catalog')).workspaces[0].name, 'Local');
    assert.equal((await api('/api/workspace-state/catalog')).workspaces[0].name, 'Remote');
    const files = await api('/api/files/init?workspaceId=same', { workspaceName: 'Remote' });
    await api('/api/files/create?workspaceId=same', { parent: files.root, name: 'remote.txt', kind: 'file' });
    assert.ok(existsSync(join(files.root, 'remote.txt'))); assert.ok(files.root.startsWith(remoteData));
    const movie = join(files.root, 'Démo 1.mp4');
    const bytes = Buffer.alloc(3 * 1024 * 1024, 7);
    writeFileSync(movie, bytes);
    const candidates = { paths: ['www.viffr.com', './Démo 1.mp4', 'remote.txt', movie, 'missing.txt'] };
    assert.deepEqual(await api('/api/files/session-files?workspaceId=same', candidates), { paths: ['./Démo 1.mp4', 'remote.txt'] });
    const { token } = await api('/api/files/prepare?workspaceId=same', { path: './Démo 1.mp4' });
    const localBase = 'http://127.0.0.1:' + localPort;
    const uploadPath = '/api/files/attach?workspaceId=same&name=phone%20photo.jpg&size=' + bytes.length;
    const upload = await fetch(localBase + machineApiPath(id, hostId, uploadPath), {
      method: 'POST', headers: { 'x-workspace-client': '1', 'content-type': 'application/octet-stream' }, body: bytes,
    });
    const saved = await upload.json() as { path: string; size: number };
    assert.equal(upload.status, 200, JSON.stringify(saved));
    assert.ok(saved.path.startsWith(join(files.root, 'Attachments')));
    assert.deepEqual(readFileSync(saved.path), bytes);
    assert.equal(saved.size, bytes.length);
    assert.equal((await fetch(localBase + uploadPath, { method: 'POST', body: bytes.subarray(0, 2) })).status, 403);
    const link = localBase + machineApiPath(id, hostId, '/api/files/transfer/' + token);
    assert.equal((await fetch(localBase + '/api/files/transfer/' + token + '/download')).status, 410);
    assert.equal((await fetch(link + '/play', { method: 'HEAD' })).headers.get('content-length'), String(bytes.length));
    const probe = await fetch(link + '/play', { headers: { range: 'bytes=0-1' } });
    assert.equal(probe.status, 206);
    assert.equal(probe.headers.get('content-range'), 'bytes 0-1/' + bytes.length);
    assert.equal(probe.headers.get('content-type'), 'video/mp4');
    assert.deepEqual(Buffer.from(await probe.arrayBuffer()), bytes.subarray(0, 2));
    assert.equal((await fetch(link + '/play', { headers: { range: 'bytes=9999999-' } })).status, 416);
    const download = await fetch(link + '/download');
    assert.match(download.headers.get('content-disposition')!, /attachment;.*D%C3%A9mo%201.mp4/);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
    writeFileSync(movie, 'changed');
    assert.equal((await fetch(link + '/download')).status, 410);
    assert.equal((await request(localPort, '/api/files/library?workspaceId=same')).root, '');
    await api('/api/workspace-state/layout?workspaceId=same', { revision: 0, windows: [], operationId: 'remote-layout' });
    assert.equal((await api('/api/workspace-state/layout?workspaceId=same')).revision, 1);
    assert.equal((await request(localPort, '/api/workspace-state/layout?workspaceId=same')).revision, 0);
    await api('/api/workspace-state/sidebar?workspaceId=same', { revision: 0, change: { kind: 'resize', id: 'terminals', height: 280 } });
    await api('/api/workspace-state/sidebar?workspaceId=same', { revision: 1, change: { kind: 'move', id: 'files', targetId: 'terminals', placement: 'before', ids: ['terminals', 'files'] } });
    assert.deepEqual((await api('/api/workspace-state/tools?workspaceId=same')).sidebar, { order: ['files', 'terminals'], heights: { terminals: 280 } });
    assert.equal((await request(localPort, '/api/workspace-state/tools?workspaceId=same')).sidebar, undefined);
    terminal = await api('/api/terminals', { requestId: 'remote-terminal', workspaceId: 'same', workspaceName: 'Remote', name: 'Remote shell', profile: 'shell' });
    assert.equal(terminal!.state, 'running');
    assert.equal((await request(localPort, '/api/sessions?workspaceId=same')).terminals.length, 0);
    const prefix = `/api/terminals/${terminal!.id}`;
    // The same persistent transport works through both authenticated gateways.
    const streamPath = machineApiPath(id, hostId, `${prefix}/stream?workspaceId=same&runtimeId=${terminal!.runtimeId}&client=stream-test`);
    const stream = new WebSocket(`ws://127.0.0.1:${localPort}${streamPath}`, 'viffr-terminal-v1', { origin: `http://127.0.0.1:${localPort}` });
    const updates: any[] = [];
    stream.on('message', bytes => updates.push(JSON.parse(bytes.toString())));
    try {
      await once(stream, 'open');
      for (let i = 0; i < 100 && !updates.some(item => item.update?.control); i++) await delay(10);
      assert.ok(updates.some(item => item.update?.control));
      stream.send(JSON.stringify({ id: 'stream-command', action: 'write', payload: { data: "printf 'STREAM_%s\\n' 'ALIVE'\r" } }));
      for (let i = 0; i < 100 && !updates.some(item => item.update?.output?.includes('STREAM_ALIVE')); i++) await delay(10);
      assert.ok(updates.some(item => item.update?.output?.includes('STREAM_ALIVE')), 'Stream must push real PTY output');
      assert.equal(updates.filter(item => item.type === 'ack' && item.id === 'stream-command').length, 1);
      // A phone using HTTP can take over while the desktop stream stays open and polling.
      const phone = { runtimeId: terminal!.runtimeId, client: 'phone', view: true };
      const readPhone = () => api(`${prefix}/read?workspaceId=same&client=phone&view=1&after=-1`);
      const waiting = await readPhone();
      assert.equal(waiting.control, false); assert.ok(waiting.handoff);
      const take = `${prefix}/take-control?workspaceId=same`;
      await api(take, { ...phone, handoff: waiting.handoff, runtimeId: 'replaced' }, 400);
      assert.equal((await readPhone()).handoff, waiting.handoff);
      await api(take, { ...phone, handoff: waiting.handoff });
      for (let i = 0; i < 100 && !updates.at(-1)?.update?.handoff; i++) await delay(10);
      const watching = updates.at(-1)?.update;
      assert.equal(watching.control, false);
      assert.ok(watching.handoff && watching.handoff !== waiting.handoff);
      stream.send(JSON.stringify({ id: 'stale-key', action: 'write', payload: { data: 'BAD' } }));
      for (let i = 0; i < 100 && !updates.some(item => item.type === 'rejected'); i++) await delay(10);
      assert.ok(updates.some(item => item.type === 'rejected' && item.id === 'stale-key'));
      await api(take, { ...phone, client: 'another', handoff: waiting.handoff }, 400);
      assert.equal((await readPhone()).control, true);
      await api(`${prefix}/write?workspaceId=same`, { ...phone, commandId: 'phone-write', data: "printf 'PHONE_%s\\n' 'ALIVE'\r" });
      for (let i = 0; i < 100 && !updates.some(item => item.update?.output?.includes('PHONE_ALIVE')); i++) await delay(10);
      assert.ok(updates.some(item => item.update?.output?.includes('PHONE_ALIVE') && !item.update.control));
      await api(take, { ...phone, client: 'stream-test', handoff: watching.handoff });
      assert.equal((await readPhone()).control, false);
      await api(`${prefix}/write?workspaceId=same`, { ...phone, commandId: 'old-phone', data: 'BAD' }, 400);
      const closed = once(stream, 'close');
      await request(localPort, `/api/connections/${id}/disconnect`, {}); await closed;
      await request(localPort, `/api/connections/${id}/connect`, {}); await request(localPort, `/api/connections/${id}/refresh`, {});
    } finally { stream.terminate(); }

    await api(`${prefix}/read?workspaceId=same&client=test&after=-1`);
    await api(`${prefix}/write?workspaceId=same`, { runtimeId: terminal!.runtimeId, client: 'test', commandId: 'run', data: "printf 'REMOTE_%s\\n' 'ALIVE'\r" });
    await request(localPort, `/api/connections/${id}/refresh`, {});
    await request(localPort, `/api/connections/${id}/disconnect`, {});
    await api('/api/sessions?workspaceId=same', undefined, 503);
    const disconnected = await request(localPort, '/api/connections') as MachineIndex;
    assert.equal(disconnected.machines[0]!.status, 'disconnected'); assert.ok(disconnected.machines[0]!.workspaces.length > 0);
    await request(localPort, `/api/connections/${id}/connect`, {}); await request(localPort, `/api/connections/${id}/refresh`, {});
    let output = '';
    for (let i = 0; i < 30; i++) { output = (await api(`${prefix}/read?workspaceId=same&client=test&after=-1`)).snapshot ?? ''; if (output.includes('REMOTE_ALIVE')) break; await delay(100); }
    assert.match(output, /REMOTE_ALIVE/);
    await api('/api/connections', undefined, 400);
    const connected = await request(localPort, '/api/connections') as MachineIndex;
    const order = [remoteWorkspaceId(id, hostId, 'same'), 'same'];
    await request(localPort, '/api/connections/order', { order, revision: connected.revision });
    await stop(local); local = await start(localData, localPort, localHostPort);
    await request(localPort, `/api/connections/${id}/refresh`, {});
    const restored = await request(localPort, '/api/connections') as MachineIndex;
    assert.deepEqual(restored.order, order); assert.equal(restored.machines[0]!.hostId, hostId);
    assert.equal((await api('/api/sessions?workspaceId=same')).terminals[0].state, 'running');
    await api(`${prefix}/kill?workspaceId=same`, { runtimeId: terminal!.runtimeId, confirmTerminalId: terminal!.id }); terminal = undefined;
    await stop(remote);
    const stateFile = join(remoteData, 'workspace-state.json'), state = JSON.parse(readFileSync(stateFile, 'utf8'));
    state.hostId = 'replacement-host'; writeFileSync(stateFile, JSON.stringify(state));
    remote = await start(remoteData, remotePort, remoteHostPort);
    await api('/api/workspace-state/create', { id: 'wrong-target', name: 'Must not create', description: '' }, 409);
    assert.equal((await request(remotePort, '/api/workspace-state/catalog')).workspaces.some((item: { id: string }) => item.id === 'wrong-target'), false);
    await request(localPort, `/api/connections/${id}/refresh`, {});
    const changed = await request(localPort, '/api/connections') as MachineIndex;
    assert.equal(changed.machines[0]!.status, 'offline'); assert.equal(changed.machines[0]!.hostId, hostId);
  } finally {
    for (const child of children) await stop(child);
    if (terminal) await prepareRuntimeCleanup(remoteData, terminal.runtimeId)();
    rmSync(root, { recursive: true, force: true });
  }
});
