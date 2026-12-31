import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import ssh2 from 'ssh2';
const { Server, utils } = ssh2;
import type { Connection } from 'ssh2';
import { Connections } from '../../apps/host/connections/manager.ts';
import { openSshTunnel, sshExecutable } from '../../apps/host/platform/ssh.ts';
import { sshPrompts } from '../../apps/host/platform/ssh-prompts.ts';

async function until<T>(read: () => T, accept: (value: T) => boolean, message: string, timeout = 20000): Promise<T> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { const value = read(); if (accept(value)) return value; await delay(50); }
  const value = read(); assert.fail(`${message}: ${JSON.stringify(value)}`);
}

// Real system OpenSSH and the packaged native askpass helper on every CI OS.
// All host keys/config/known_hosts live in an isolated temporary directory.
test('managed SSH verifies trust, signs in, forwards, remembers machines and cancels safely', { timeout: 90000 }, async t => {
  assert.ok(sshExecutable(), 'Native SSH acceptance requires the OpenSSH client');
  const root = mkdtempSync(join(tmpdir(), 'viffr ssh '));
  const known = join(root, 'known_hosts'), configFile = join(root, 'ssh_config');
  writeFileSync(known, '');
  const quoted = (path: string) => `"${path.replaceAll('\\', '/')}"`;
  writeFileSync(configFile, `Host *\n  UserKnownHostsFile ${quoted(known)}\n  GlobalKnownHostsFile ${quoted(known)}\n  IdentityAgent none\n  IdentityFile none\n  PubkeyAuthentication no\n  PreferredAuthentications password\n`);
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs1' });
  const clients = new Set<Connection>();
  let authenticated = 0, webAvailable = true, writes = 0;
  const secret = 'fixture-only-secret';
  const web = createServer((request, response) => {
    response.setHeader('content-type', 'application/json'); response.setHeader('x-viffr-host', '1');
    if (!webAvailable) { response.writeHead(503).end('Service restarting'); return; }
    if (request.method === 'POST') { writes++; request.socket.destroy(); return; }
    if (request.url === '/api/host') response.end(JSON.stringify({ connectionProtocol: 1 }));
    else response.end(JSON.stringify({ version: 1, hostId: 'remote-ssh-fixture', revision: 0, workspaces: [] }));
  });
  const ssh = new Server({ hostKeys: [key] }, client => {
    clients.add(client); client.on('error', () => {}); client.once('close', () => clients.delete(client));
    client.on('authentication', ctx => {
      if (ctx.method === 'password' && ctx.username === 'fixture' && ctx.password === secret) { authenticated++; ctx.accept(); }
      else ctx.reject(['password']);
    });
    client.on('tcpip', (accept, reject, info) => {
      if (info.destIP !== '127.0.0.1' || info.destPort !== (web.address() as { port: number }).port) { reject(); return; }
      const stream = accept(), socket = connect(info.destPort, info.destIP);
      socket.on('error', () => stream.destroy()); stream.on('error', () => socket.destroy());
      stream.once('close', () => socket.destroy()); socket.pipe(stream).pipe(socket);
    });
  });
  let connections: Connections | undefined;
  t.after(async () => {
    await connections?.close();
    for (const client of clients) client.end();
    await Promise.all([new Promise<void>(resolve => ssh.close(() => resolve())), new Promise<void>(resolve => { web.closeAllConnections(); web.close(() => resolve()); })]);
    rmSync(root, { recursive: true, force: true });
  });
  await new Promise<void>((resolve, reject) => { web.once('error', reject); web.listen(0, '127.0.0.1', resolve); });
  await new Promise<void>((resolve, reject) => { ssh.once('error', reject); ssh.listen(0, '127.0.0.1', resolve); });
  const factory = () => new Connections(root, () => 'local-ssh-fixture', config => openSshTunnel(config, { configFile }));
  connections = factory();
  const added = connections.add({ name: 'Remembered server', kind: 'ssh', host: '127.0.0.1', username: 'fixture', sshPort: (ssh.address() as { port: number }).port, webPort: (web.address() as { port: number }).port });
  const id = added.machines[0]!.id;
  const current = () => connections!.index().machines[0]!;
  const challenge = () => until(current, machine => !!machine.challenge || machine.status === 'offline' && !machine.retryAt, 'SSH prompt did not appear');
  let machine = await challenge();
  assert.equal(machine.challenge?.kind, 'confirm', machine.error);
  assert.match(machine.challenge!.message, /SHA256:/);
  assert.throws(() => connections!.answer(id, { challengeId: 'stale', answer: 'yes' }), /expired/);
  connections.answer(id, { challengeId: machine.challenge!.id, answer: 'no' });
  await until(current, machine => machine.status === 'offline', 'Host rejection did not stop the connection');
  assert.equal(authenticated, 0); assert.equal(readFileSync(known, 'utf8'), '');
  assert.equal(current().retryAt, undefined, 'Rejected host trust must not automatically repeat');
  await connections.change(id, 'connect'); machine = await challenge();
  assert.equal(machine.challenge?.kind, 'confirm', machine.error);
  connections.answer(id, { challengeId: machine.challenge!.id, answer: 'yes' });
  machine = await challenge(); assert.equal(machine.challenge?.kind, 'secret', machine.error);
  connections.answer(id, { challengeId: machine.challenge!.id, answer: 'incorrect' });
  machine = await challenge(); assert.equal(machine.challenge?.kind, 'secret', machine.error);
  connections.answer(id, { challengeId: machine.challenge!.id, answer: secret });
  machine = await until(current, machine => machine.status === 'online' || machine.status === 'offline', 'SSH did not connect');
  assert.equal(machine.status, 'online', machine.error); assert.equal(machine.hostId, 'remote-ssh-fixture');
  assert.equal(authenticated, 1); assert.ok(readFileSync(known, 'utf8').length > 0);
  assert.equal((await connections.forward(id, machine.hostId!, '/api/workspace-state/catalog', 'GET')).status, 200);
  // A brief Viffr restart preserves the authenticated SSH connection and recovers by polling.
  webAvailable = false; await connections.refresh(id, true);
  assert.equal(current().status, 'offline'); assert.ok(current().retryAt);
  const connectedClients = clients.size; assert.equal(connectedClients, 1);
  webAvailable = true;
  await until(current, machine => machine.status === 'online', 'Web outage did not recover automatically', 5000);
  assert.equal(authenticated, 1, 'A web outage must not require another SSH password');
  assert.equal(clients.size, connectedClients); assert.equal(current().retryAt, undefined);
  // An ambiguous mutation must never be retried when metadata health recovers.
  await assert.rejects(connections.forward(id, machine.hostId!, '/api/workspace-state/create', 'POST', { id: 'ambiguous', name: 'Ambiguous' }), /Cannot reach/);
  await until(current, machine => machine.status === 'online', 'Failed mutation blocked health recovery', 5000);
  assert.equal(writes, 1);
  // If SSH itself drops, reconnect automatically and present one new sign-in prompt.
  for (const client of clients) client.end();
  await delay(100);
  void connections.refresh(id, true);
  machine = await challenge(); assert.equal(machine.challenge?.kind, 'secret', machine.error);
  connections.answer(id, { challengeId: machine.challenge!.id, answer: secret });
  machine = await until(current, machine => machine.status === 'online' || machine.status === 'offline', 'SSH reconnect did not finish');
  assert.equal(machine.status, 'online', machine.error); assert.equal(authenticated, 2);
  const saved = readFileSync(join(root, 'connections.json'), 'utf8');
  for (const forbidden of [secret, 'incorrect', 'challenge', 'answer']) assert.ok(!saved.includes(forbidden));
  await connections.close();
  connections = factory(); machine = await challenge();
  assert.equal(machine.id, id); assert.equal(machine.name, 'Remembered server');
  assert.equal(machine.challenge?.kind, 'secret', 'Approved host is remembered; password is not');
  // Cancelling a prompt must close only this connection, promptly, and keep the saved entry.
  const started = Date.now(); await connections.change(id, 'disconnect');
  assert.ok(Date.now() - started < 5000);
  assert.equal(current().status, 'disconnected'); assert.equal(current().challenge, undefined);
  assert.equal(current().hostId, 'remote-ssh-fixture');
  await connections.close(); connections = factory();
  assert.equal(current().status, 'disconnected');
  // A changed host key must fail closed without offering an approval shortcut.
  const recorded = readFileSync(known, 'utf8');
  const replacement = utils.parseKey(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs1' }));
  assert.ok(!(replacement instanceof Error) && !Array.isArray(replacement));
  writeFileSync(known, recorded.replace(/(ssh-rsa )\S+/, '$1' + replacement.getPublicSSH().toString('base64')));
  await connections.change(id, 'connect');
  machine = await challenge();
  assert.equal(machine.challenge, undefined); assert.equal(machine.status, 'offline');
  assert.match(machine.error ?? '', /HOST IDENTIFICATION HAS CHANGED/); assert.equal(machine.retryAt, undefined);
  await until(current, machine => machine.status === 'offline', 'Failed verification did not stop');
});

test('SSH prompt broker rejects unauthenticated requests, stale responses and closes pending helpers', { timeout: 10000 }, async t => {
  const broker = await sshPrompts(); t.after(() => broker.close());
  const send = async (token: string) => {
    const socket = connect(Number(broker.environment.VIFFR_ASKPASS_PORT), '127.0.0.1');
    socket.on('error', () => {});
    await new Promise<void>(resolve => socket.once('connect', resolve));
    socket.write(JSON.stringify({ token, message: 'Password:', hint: '' }) + '\n'); return socket;
  };
  const invalid = await send('wrong'); await new Promise<void>(resolve => invalid.once('close', resolve));
  assert.equal(broker.challenge(), undefined);
  const socket = await send(broker.environment.VIFFR_ASKPASS_TOKEN);
  const prompt = await until(broker.challenge, value => !!value, 'Authenticated prompt missing');
  assert.throws(() => broker.answer('wrong-id', 'secret'), /expired/);
  assert.throws(() => broker.answer(prompt!.id, 'line\nbreak'), /Invalid/);
  const closed = new Promise<void>(resolve => socket.once('close', resolve));
  await broker.close(); await closed; assert.equal(broker.challenge(), undefined);
});

test('workspace choices persist, validate revisions and do not import the whole remote host', { timeout: 15000 }, async t => {
  const { dashboardWorkspaces } = await import('../../packages/connections/index.ts');
  const root = mkdtempSync(join(tmpdir(), 'viffr-selection-'));
  const workspace = (id: string, name: string) => ({ id, name, description: '', hostId: 'selection-host', rootPath: '', createdAt: '2026-11-05T00:00:00.000Z', template: 'empty' });
  const workspaces = [workspace('retirement', 'Retirement'), workspace('other', 'Other')];
  const web = createServer(async (request, response) => {
    response.setHeader('x-viffr-host', '1');
    if (request.url === '/api/host') { response.end(JSON.stringify({ connectionProtocol: 1 })); return; }
    const catalog = () => ({ version: 1, hostId: 'selection-host', revision: 0, workspaces });
    if (request.url === '/api/workspace-state/create' && request.method === 'POST') {
      const parts = []; for await (const chunk of request) parts.push(chunk);
      const input = JSON.parse(Buffer.concat(parts).toString());
      const created = workspace(input.id, input.name); workspaces.push(created);
      response.end(JSON.stringify({ ...catalog(), created })); return;
    }
    response.end(JSON.stringify(catalog()));
  });
  let connections = new Connections(root, () => 'selection-local');
  t.after(async () => { await connections.close(); web.closeAllConnections(); await new Promise<void>(resolve => web.close(() => resolve())); rmSync(root, { recursive: true, force: true }); });
  await new Promise<void>((resolve, reject) => { web.once('error', reject); web.listen(0, '127.0.0.1', resolve); });
  const port = (web.address() as { port: number }).port;
  const added = connections.add({ name: 'Selected host', kind: 'forwarded', localPort: port, webPort: port });
  const id = added.machines[0]!.id;
  await connections.refresh(id, true);
  let index = connections.index();
  assert.equal(index.machines[0]!.workspaces.length, 2); assert.deepEqual(dashboardWorkspaces([], index.machines, []), []);
  const choose = (workspaceIds: string[], revision = index.revision, hostId = 'selection-host') => connections.selectWorkspaces(id, { hostId, workspaceIds, revision });
  assert.throws(() => choose(['retirement'], index.revision, 'wrong-host'), /identity/);
  assert.throws(() => choose(['missing']), /no longer available/);
  index = choose(['retirement']);
  assert.throws(() => choose(['other'], index.revision - 1), /changed/);
  assert.deepEqual(dashboardWorkspaces([], index.machines, []).map(item => item.name), ['Retirement']);
  workspaces.push(workspace('later', 'Discovered later')); await connections.refresh(id, true);
  assert.deepEqual(dashboardWorkspaces([], connections.index().machines, []).map(item => item.name), ['Retirement']);
  await connections.forward(id, 'selection-host', '/api/workspace-state/create', 'POST', { id: 'created', name: 'Created here' });
  await connections.refresh(id, true); index = connections.index();
  assert.deepEqual(dashboardWorkspaces([], index.machines, []).map(item => item.name), ['Retirement', 'Created here']);
  index = choose(['retirement']);
  assert.equal(index.machines[0]!.workspaces.length, 4, 'hiding must not delete remote workspaces');
  await connections.change(id, 'disconnect'); await connections.close(); connections = new Connections(root, () => 'selection-local');
  index = connections.index(); assert.equal(index.machines[0]!.status, 'disconnected');
  assert.deepEqual(dashboardWorkspaces([], index.machines, []).map(item => item.name), ['Retirement']);
  index = choose([]); assert.equal(dashboardWorkspaces([], index.machines, []).length, 0);
});
