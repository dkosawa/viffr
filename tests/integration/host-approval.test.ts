import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { execFileSync } from 'node:child_process';
import { createServer as createProbe } from 'node:net';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket, WebSocketServer } from 'ws';
import type { IncomingHttpHeaders } from 'node:http';
import { Connections } from '../../apps/host/connections/manager.ts';
import { connectionRequest } from '../../apps/host/connections/routes.ts';
import { tailnetEndpoint } from '../../apps/host/connections/transport.ts';
import { startTailscaleGateway } from '../../apps/host/web/tailscale.ts';
import { forwardUpgrade } from '../../apps/host/web/upgrade.ts';
import { accountServer } from '../../apps/host/web/account-server.ts';
import { prepareRuntimeCleanup } from '../../apps/host/runtime-cleanup.ts';
import { machineApiPath } from '../../packages/connections/index.ts';
import type { Machine } from '../../packages/connections/index.ts';
import type { TerminalRecord } from '../../packages/sessions/index.ts';

/** An approved browser on the remote computer. */
function browser(origin: string) {
  const cookies = new Map<string, string>(); let tag = '';
  return async (path: string, input?: object, status = 200) => {
    const res = await fetch(origin + '/api/' + path, { method: input ? 'POST' : 'GET', body: JSON.stringify(input), signal: AbortSignal.timeout(10000),
      headers: { origin, 'x-workspace-client': '1', 'content-type': 'application/json', 'x-viffr-session': tag, cookie: [...cookies.values()].join('; ') } });
    for (const value of res.headers.getSetCookie()) cookies.set(value.split('=')[0]!, value.split(';')[0]!);
    const data = await res.json();
    assert.equal(res.status, status, path + ' ' + JSON.stringify(data));
    if (data.tag) tag = data.tag;
    return data;
  };
}

/** The account server in front of a stand-in host, on every platform. */
async function approvalFixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'viffr-host-approval-'));
  writeFileSync(join(root, 'host.token'), 'owner-secret'); writeFileSync(join(root, 'index.html'), '<head></head>');
  const seen: string[] = [];
  const host = createServer((req, res) => {
    assert.equal(req.headers.authorization, 'Bearer owner-secret');
    assert.equal(req.headers['x-viffr-host-key'], undefined, 'the key stops at the account server');
    seen.push(req.url!);
    if (req.url === '/api/host') { res.setHeader('x-viffr-host', '1'); res.end(JSON.stringify({ connectionProtocol: 1 })); return; }
    res.end(JSON.stringify({ version: 1, hostId: 'approval-remote', revision: 0, workspaces: [] }));
  });
  host.listen(0, '127.0.0.1'); await once(host, 'listening');
  const options = { dataDirectory: root, webRoot: root, webPort: 0, hostPort: (host.address() as { port: number }).port };
  const web = accountServer(options);
  web.server.listen(0, '127.0.0.1'); await once(web.server, 'listening');
  options.webPort = (web.server.address() as { port: number }).port;
  const connections = new Connections(join(root), () => 'approval-local');
  t.after(async () => {
    await connections.close(); web.close();
    for (const server of [web.server, host]) { server.closeAllConnections(); server.close(); }
    rmSync(root, { recursive: true, force: true });
  });
  const connect = async () => {
    const id = connections.add({ name: 'Remote', kind: 'forwarded', localPort: options.webPort, webPort: options.webPort }).machines[0]!.id;
    await connections.refresh(id, true);
    return id;
  };
  return { root, seen, connections, connect, origin: 'http://127.0.0.1:' + options.webPort, current: () => connections.index().machines[0]! };
}

test('a host that requires devices approves another host by code, limits it, and can withdraw access', { timeout: 30000 }, async t => {
  const { root, seen, connections, connect, origin, current } = await approvalFixture(t);
  const admin = browser(origin);
  // Nothing can be approved before the remote computer has an admin.
  const id = await connect();
  assert.match(current().error ?? '', /set up its first device/);
  await admin('auth/login', { setup: true }); const self = await admin('auth/status');
  await connections.change(id, 'connect'); await connections.refresh(id, true);
  const waiting = current();
  assert.match(waiting.approval?.code ?? '', /^\d{8}$/); assert.equal(waiting.status, 'connecting'); assert.equal(waiting.error, undefined);
  assert.ok(waiting.retryAt, 'the connection keeps asking by itself');
  assert.deepEqual(seen, [], 'nothing reaches the remote host before approval');
  await connections.refresh(id, true);
  assert.equal(current().approval?.code, waiting.approval!.code, 'asking again keeps the same code');

  const key = JSON.parse(readFileSync(join(root, 'connections.json'), 'utf8')).machines[0].hostKey as string;
  assert.match(key, /^[\w-]{43}$/);
  assert.ok(!JSON.stringify(connections.index()).includes(key), 'browsers never receive the key');
  const asHost = (path: string, input?: object, headers: Record<string, string> = {}) => fetch(origin + path, { method: input ? 'POST' : 'GET', body: JSON.stringify(input),
    headers: { 'x-workspace-client': '1', 'content-type': 'application/json', 'x-viffr-host-key': key, ...headers } });
  assert.equal((await asHost('/api/workspace-state/catalog')).status, 401);
  assert.equal((await asHost('/api/auth/host', { name: 'Page' }, { origin })).status, 403, 'a web page cannot ask as a host');

  assert.deepEqual(await admin('auth/approve', { code: waiting.approval!.code, scope: 'created' }), { approved: true, kind: 'host' });
  await connections.refresh(id, true);
  assert.equal(current().status, 'online', current().error); assert.equal(current().approval, undefined);
  const listed = (await admin('auth/devices')).devices.find((d: { id: string }) => d.id !== self.id);
  assert.deepEqual([listed.kind, listed.admin, listed.scope, listed.sessions], ['host', false, 'all', 1]);
  assert.ok(!readFileSync(join(root, 'browser-accounts.json'), 'utf8').includes(key), 'the remote stores only a digest');
  // An approved host reaches workspaces, never devices, settings or onward connections.
  assert.equal((await asHost('/api/workspace-state/catalog')).status, 200);
  for (const path of ['/api/connections', '/api/settings/tailscale', '/api/dictation/settings', '/api/files/../settings/tailscale']) {
    assert.equal((await asHost(path)).status, 403, path);
  }
  assert.equal((await asHost('/api/auth/devices')).status, 403);
  assert.equal((await asHost('/api/workspace-state/catalog', undefined, { 'x-viffr-access': 'tailscale' })).status, 401, 'the key is not accepted through the phone gateway');
  await admin('auth/devices', { id: listed.id, admin: true }, 400);
  await admin('auth/devices', { id: listed.id, approval: true });
  assert.equal((await asHost('/api/terminals/t1/write?workspaceId=w', { data: 'hi' })).status, 403, 'typing approval also covers hosts');
  await admin('auth/devices', { id: listed.id, approval: false });

  await admin('auth/devices', { id: listed.id, enabled: false });
  await assert.rejects(connections.forward(id, 'approval-remote', '/api/workspace-state/catalog', 'GET'), /no longer accepts/);
  await connections.refresh(id, true);
  assert.match(current().error ?? '', /disabled this connection/); assert.equal(current().retryAt, undefined);
  await admin('auth/devices', { id: listed.id, enabled: true });
  await connections.change(id, 'connect'); await connections.refresh(id, true);
  assert.equal(current().status, 'online', 'enabling needs no new code');
  await admin('auth/devices', { id: listed.id, remove: true });
  await connections.refresh(id, true);
  assert.match(current().approval?.code ?? '', /^\d{8}$/, 'a removed host needs a new code');
});

test('an older remote that requires devices explains what to update and creates no key', async t => {
  const root = mkdtempSync(join(tmpdir(), 'viffr-host-old-'));
  const web = createServer((_req, res) => { res.setHeader('x-viffr-host', '1'); res.end('{"loginRequired":true}'); });
  web.listen(0, '127.0.0.1'); await once(web, 'listening');
  const connections = new Connections(root, () => 'local');
  t.after(async () => { await connections.close(); web.closeAllConnections(); web.close(); rmSync(root, { recursive: true, force: true }); });
  const port = (web.address() as { port: number }).port;
  const id = connections.add({ name: 'Old', kind: 'forwarded', localPort: port, webPort: port }).machines[0]!.id;
  await connections.refresh(id, true);
  assert.match(connections.index().machines[0]!.error ?? '', /cannot approve other computers/);
  assert.ok(!readFileSync(join(root, 'connections.json'), 'utf8').includes('hostKey'));
});

const openssl = (() => { try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// Real TLS, Viffr's real private gateway and device approval. Only Tailscale itself is a stand-in.
test('hosts connect directly through Tailscale with the same approval, changes, downloads and streams', { timeout: 30000, skip: !openssl && 'Creating the test certificate needs openssl' }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'viffr-host-tailnet-')), local = join(root, 'local');
  mkdirSync(local);
  for (const [name, text] of [['host.token', 'owner-secret'], ['index.html', '<head></head>'],
    ['cert.conf', '[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=studio.tail123.ts.net\n[ext]\nsubjectAltName=DNS:studio.tail123.ts.net\n']]) writeFileSync(join(root, name!), text!);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-config', 'cert.conf', '-keyout', 'key.pem', '-out', 'cert.pem'], { cwd: root, stdio: 'ignore' });
  const listen = async (server: { listen: (port: number, host: string) => unknown; address: () => unknown }) => {
    await Promise.all([once(server as never, 'listening'), server.listen(0, '127.0.0.1')]);
    return (server.address() as { port: number }).port;
  };
  const created: unknown[] = [], token = 'a'.repeat(64);
  const host = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer owner-secret'); assert.equal(req.headers['x-viffr-host-key'], undefined);
    let text = ''; for await (const part of req) text += part;
    if (req.url === '/api/host') { res.setHeader('x-viffr-host', '1'); res.end(JSON.stringify({ connectionProtocol: 1 })); return; }
    if (req.url === `/api/files/transfer/${token}/download`) { res.writeHead(200, { 'content-disposition': 'attachment; filename="a.txt"' }).end('file through tailnet'); return; }
    if (req.method === 'POST') created.push(JSON.parse(text));
    res.end(JSON.stringify({ version: 1, hostId: 'tailnet-remote', revision: 0, workspaces: [] }));
  });
  const streams = new WebSocketServer({ noServer: true, handleProtocols: () => 'viffr-terminal-v1' });
  host.on('upgrade', (req, socket, head) => streams.handleUpgrade(req, socket, head, ws => ws.on('message', data => ws.send('echo ' + data))));
  const options = { dataDirectory: root, webRoot: root, webPort: 0, hostPort: await listen(host) };
  const web = accountServer(options); options.webPort = await listen(web.server);
  const probe = createProbe(), gatewayPort = await listen(probe); await new Promise(resolve => probe.close(resolve));
  const access = { origin: 'https://studio.tail123.ts.net', login: 'owner@example.com', port: gatewayPort };
  const gateway = await startTailscaleGateway(access, options.webPort, true);
  // Like Serve: terminates HTTPS, drops the caller's identity headers and adds the verified one.
  let identity: string | undefined = 'owner@example.com';
  const served = (headers: IncomingHttpHeaders) => ({ ...Object.fromEntries(Object.entries(headers).filter(([key]) => !key.startsWith('tailscale-'))),
    'x-forwarded-proto': 'https', ...(identity ? { 'tailscale-user-login': identity } : {}) });
  const serve = createSecureServer({ key: readFileSync(join(root, 'key.pem')), cert: readFileSync(join(root, 'cert.pem')) }, (req, res) => {
    const call = httpRequest({ hostname: '127.0.0.1', port: gatewayPort, method: req.method, path: req.url, headers: served(req.headers) }, reply => { res.writeHead(reply.statusCode!, reply.headers); reply.pipe(res); });
    call.on('error', () => res.destroy()); req.pipe(call);
  });
  serve.on('upgrade', (req, socket, head) => forwardUpgrade(req, socket, head, gatewayPort, served(req.headers)));
  const servePort = await listen(serve);
  let ca: Buffer | undefined = readFileSync(join(root, 'cert.pem'));
  // Everything is the production endpoint except where the name resolves and which CA signed it.
  const connections = new Connections(local, () => 'tailnet-local', undefined, address => {
    const endpoint = tailnetEndpoint(address);
    return { ...endpoint, upstream: { hostname: '127.0.0.1', port: servePort, servername: 'studio.tail123.ts.net', ca } };
  });
  const dashboard = createServer((req, res) => void connectionRequest(req, res, new URL(req.url!, 'http://x'), connections).catch(error => res.writeHead(error.status ?? 400).end(error.message)));
  dashboard.on('upgrade', (req, socket, head) => {
    const target = connections.streamTarget(id, 'tailnet-remote', req.url!); target.track(socket);
    forwardUpgrade(req, socket, head, target.upstream, { ...target.headers, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-key': req.headers['sec-websocket-key'],
      'sec-websocket-version': req.headers['sec-websocket-version'], 'sec-websocket-protocol': 'viffr-terminal-v1' });
  });
  const dashboardPort = await listen(dashboard);
  let stream: WebSocket | undefined;
  t.after(async () => {
    stream?.terminate(); await connections.close(); await gateway(); web.close();
    for (const server of [dashboard, serve, web.server, host]) { server.closeAllConnections(); server.close(); }
    rmSync(root, { recursive: true, force: true });
  });
  const admin = browser('http://127.0.0.1:' + options.webPort);
  await admin('auth/login', { setup: true }); const self = await admin('auth/status');
  const id = connections.add({ name: 'Studio', kind: 'tailscale', host: 'https://studio.tail123.ts.net/' }).machines[0]!.id;
  const current = () => connections.index().machines[0]!;
  const retry = async () => { await connections.change(id, 'connect'); await connections.refresh(id, true); return current(); };

  identity = undefined; await connections.refresh(id, true);
  assert.match(current().error ?? '', /refused this Tailscale connection/); assert.equal(current().retryAt, undefined);
  identity = access.login; const trusted = ca; ca = undefined;
  assert.match((await retry()).error ?? '', /certificate/, 'an untrusted certificate is never accepted');
  assert.ok(!readFileSync(join(local, 'connections.json'), 'utf8').includes('hostKey'), 'no key is created for an unverified computer');
  ca = trusted;
  const waiting = await retry(); assert.match(waiting.approval?.code ?? '', /^\d{8}$/, waiting.error);
  await admin('auth/approve', { code: waiting.approval!.code }); await connections.refresh(id, true);
  assert.equal(current().status, 'online', current().error);
  const peer = (await admin('auth/devices')).devices.find((d: { id: string }) => d.id !== self.id);
  assert.deepEqual([peer.kind, peer.lastVia], ['host', 'tailscale']);
  // The approval covers this route only.
  const key = JSON.parse(readFileSync(join(local, 'connections.json'), 'utf8')).machines[0].hostKey;
  assert.equal((await fetch(`http://127.0.0.1:${options.webPort}/api/workspace-state/catalog`, { headers: { 'x-workspace-client': '1', 'x-viffr-host-key': key } })).status, 401);

  await connections.forward(id, 'tailnet-remote', '/api/workspace-state/create', 'POST', { id: 'new', name: 'New' });
  assert.deepEqual(created, [{ id: 'new', name: 'New' }]);
  const base = `127.0.0.1:${dashboardPort}`;
  assert.equal(await (await fetch('http://' + base + machineApiPath(id, 'tailnet-remote', `/api/files/transfer/${token}/download`))).text(), 'file through tailnet');
  stream = new WebSocket(`ws://${base}/api/terminals/t/stream?workspaceId=w`, 'viffr-terminal-v1');
  await once(stream, 'open'); stream.send('keys');
  assert.equal(String((await once(stream, 'message'))[0]), 'echo keys');
  const closed = once(stream, 'close');
  await admin('auth/devices', { id: peer.id, enabled: false }); await closed;
  await connections.refresh(id, true); assert.match(current().error ?? '', /disabled this connection/);
});

// Real services, PTY and verified cleanup, currently implemented on Linux.
test('two real hosts share files and a live terminal after approval, and removal closes only the view', { timeout: 60000, skip: process.platform !== 'linux' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'vf-approve-')), source = fileURLToPath(new URL('../..', import.meta.url));
  writeFileSync(join(root, 'index.html'), '<head></head>');
  const ports: number[] = [];
  const probes = Array.from({ length: 4 }, () => createProbe());
  for (const probe of probes) { probe.listen(0, '127.0.0.1'); await once(probe, 'listening'); ports.push((probe.address() as { port: number }).port); }
  await Promise.all(probes.map(probe => new Promise(resolve => probe.close(resolve))));
  const [localPort, localHost, remotePort, remoteHost] = ports as [number, number, number, number];
  const localData = join(root, 'local'), remoteData = join(root, 'remote');
  const children: ChildProcess[] = []; let terminal: TerminalRecord | undefined;
  async function start(webPort: number, hostPort: number, extra: object) {
    const config = join(root, webPort + '.json');
    writeFileSync(config, JSON.stringify({ version: 1, mode: 'development', checkout: source, runtimeSources: [source], webPort, hostPort, ...extra }));
    const child = spawn(process.execPath, [join(source, 'scripts/viffr.ts'), 'run', '--config', config], { env: { ...process.env, SHELL: '/bin/sh', DISPLAY: '', WAYLAND_DISPLAY: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child); let output = ''; child.stdout!.on('data', chunk => { output += chunk; }); child.stderr!.on('data', chunk => { output += chunk; });
    for (let i = 0; i < 150; i++) {
      if (child.exitCode !== null) throw new Error(output);
      try { if ((await fetch(`http://127.0.0.1:${webPort}/api/host`, { headers: { 'x-workspace-client': '1' } })).ok) return; } catch { /* Starting. */ }
      await delay(100);
    }
    throw new Error('Service failed to start: ' + output);
  }
  const local = async (path: string, input?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${localPort}${path}`, { method: input === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'x-workspace-client': '1', 'content-type': 'application/json' }, body: input === undefined ? undefined : JSON.stringify(input) });
    const value = await res.json(); assert.equal(res.status, 200, path + ' ' + JSON.stringify(value)); return value;
  };
  let stream: WebSocket | undefined;
  try {
    await Promise.all([start(localPort, localHost, { interface: 'headless', dataDirectory: localData }),
      start(remotePort, remoteHost, { dataDirectory: remoteData, browserAccounts: { webRoot: root } })]);
    const admin = browser(`http://127.0.0.1:${remotePort}`);
    await admin('auth/login', { setup: true }); const self = await admin('auth/status');
    const { id } = (await local('/api/connections/add', { name: 'Remote', kind: 'forwarded', localPort: remotePort, webPort: remotePort })).machines[0];
    const machine = async () => (await local(`/api/connections/${id}/refresh`, {})).machines[0] as Machine;
    await admin('auth/approve', { code: (await machine()).approval!.code });
    const online = await machine(); assert.equal(online.status, 'online', online.error);
    const api = (path: string, input?: unknown) => local(machineApiPath(id, online.hostId!, path), input);
    await api('/api/workspace-state/create', { id: 'shared', name: 'Shared', description: '' });
    const files = await api('/api/files/init?workspaceId=shared', { workspaceName: 'Shared' });
    await api('/api/files/create?workspaceId=shared', { parent: files.root, name: 'note.txt', kind: 'file' });
    assert.ok(files.root.startsWith(remoteData)); assert.ok(existsSync(join(files.root, 'note.txt')));
    writeFileSync(join(files.root, 'note.txt'), 'hello');
    const { token } = await api('/api/files/prepare?workspaceId=shared', { path: 'note.txt' });
    const download = await fetch(`http://127.0.0.1:${localPort}` + machineApiPath(id, online.hostId!, `/api/files/transfer/${token}/download`));
    assert.equal(await download.text(), 'hello', 'downloads carry the host approval too');
    terminal = await api('/api/terminals', { requestId: 'approved-terminal', workspaceId: 'shared', workspaceName: 'Shared', name: 'Shell', profile: 'shell' }) as TerminalRecord;
    const path = machineApiPath(id, online.hostId!, `/api/terminals/${terminal.id}/stream?workspaceId=shared&runtimeId=${terminal.runtimeId}&client=approved`);
    stream = new WebSocket(`ws://127.0.0.1:${localPort}${path}`, 'viffr-terminal-v1', { origin: `http://127.0.0.1:${localPort}` });
    const updates: any[] = []; stream.on('message', data => updates.push(JSON.parse(String(data))));
    const seen = async (accept: (item: any) => boolean, message: string) => {
      for (let i = 0; i < 300 && !updates.some(accept); i++) await delay(10);
      assert.ok(updates.some(accept), message);
    };
    await once(stream, 'open');
    await seen(item => item.update?.control, 'stream did not take control');
    stream.send(JSON.stringify({ id: 'run', action: 'write', payload: { data: "printf 'APPROVED_%s\\n' 'ALIVE'\r" } }));
    await seen(item => item.update?.output?.includes('APPROVED_ALIVE'), 'terminal output did not arrive');
    const closed = once(stream, 'close');
    const peer = (await admin('auth/devices')).devices.find((d: { id: string }) => d.id !== self.id);
    await admin('auth/devices', { id: peer.id, remove: true });
    await closed;
    assert.match((await machine()).approval?.code ?? '', /^\d{8}$/);
    assert.equal((await admin('sessions?workspaceId=shared')).terminals[0].state, 'running', 'withdrawing access never stops the terminal');
  } finally {
    stream?.terminate();
    for (const child of children) if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit'); child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000); await exited; clearTimeout(timer);
    }
    if (terminal) await prepareRuntimeCleanup(remoteData, terminal.runtimeId)();
    rmSync(root, { recursive: true, force: true });
  }
});
