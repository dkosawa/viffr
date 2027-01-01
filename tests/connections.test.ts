import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dashboardWorkspaces, remoteWorkspaceId, workspaceScope, parseMachine } from '../packages/connections/index.ts';
import { workspaceRequestTarget } from '../apps/web/src/connections/request.ts';
import { sshArguments, sshCapability, sshExecutable } from '../apps/host/platform/ssh.ts';
import { Connections } from '../apps/host/connections/manager.ts';
import { loopbackEndpoint, remoteRequest, tailnetEndpoint } from '../apps/host/connections/transport.ts';
import { servicePackage } from '../scripts/service-package.ts';
const config = { name: 'Server', kind: 'ssh' as const, host: 'my-server', username: 'dev', sshPort: 2222, webPort: 5173, localPort: 5174 };
test('identical workspace IDs on different hosts have distinct cache identities and route to their owner', () => {
  const first = remoteWorkspaceId('one', 'host-one', 'same'), second = remoteWorkspaceId('two', 'host-two', 'same');
  assert.notEqual(first, second); assert.notEqual(first, 'same');
  assert.deepEqual(workspaceScope(first), { connectionId: 'one', hostId: 'host-one', workspaceId: 'same' });
  const input = { workspaceId: first, name: 'Terminal', doc: { text: first } };
  const target = workspaceRequestTarget(first, '/api/terminals', input);
  assert.equal(target.path, '/api/connections/one/host/host-one/api/terminals');
  assert.equal(target.data?.workspaceId, 'same'); assert.equal(input.workspaceId, first);
  assert.deepEqual(target.data?.doc, input.doc);
  assert.equal(workspaceRequestTarget(first, `/api/files/list?workspaceId=${encodeURIComponent(first)}&path=C%3A%5Ccode`).path,
    '/api/connections/one/host/host-one/api/files/list?workspaceId=same&path=C%3A%5Ccode');
  const deletion = workspaceRequestTarget(first, `/api/workspaces/${encodeURIComponent(first)}/delete`, { confirmWorkspaceId: first });
  assert.equal(deletion.path, '/api/connections/one/host/host-one/api/workspaces/same/delete');
  assert.equal(deletion.data?.confirmWorkspaceId, 'same');
  assert.throws(() => workspaceRequestTarget(first, '/api/files/list?workspaceId=same'), /mismatch/);
  assert.throws(() => workspaceScope('remote:broken'), /Invalid/);
  assert.throws(() => workspaceScope('remote:one:host:../escape'), /Invalid/);
  assert.deepEqual(workspaceRequestTarget('local', '/api/host'), { path: '/api/host', data: undefined });
});
test('offline machine cards retain identities and can be ordered alongside local workspaces', () => {
  const workspace = { id: 'same', name: 'Project', description: '', hostId: 'legacy', rootPath: '', createdAt: new Date().toISOString(), template: 'empty' as const };
  const id = remoteWorkspaceId('one', 'remote-host', 'same');
  const cards = dashboardWorkspaces([workspace], [{ ...config, id: 'one', enabled: true, hostId: 'remote-host', status: 'offline', workspaces: [workspace] }], [id, 'same']);
  assert.deepEqual(cards.map(item => item.id), [id, 'same']);
  assert.equal(cards[0]?.online, false); assert.equal(cards[0]?.hostId, 'remote-host');
  assert.equal(cards[1]?.machineName, 'This computer'); assert.equal(cards[1]?.online, true);
});
test('SSH policy uses argument arrays, strict known-host checks and loopback-only forwards', () => {
  const args = sshArguments(config, 32000);
  assert.ok(args.includes('StrictHostKeyChecking=ask')); assert.ok(args.includes('BatchMode=no'));
  assert.ok(args.includes('ControlPath=none')); assert.ok(args.includes('127.0.0.1:32000:127.0.0.1:5173'));
  assert.equal(args.at(-1), 'my-server');
  for (const host of ['-oProxyCommand=evil', 'host;evil', 'host\nother', 'user@host', 'host/path']) assert.throws(() => parseMachine({ ...config, host }));
  assert.throws(() => parseMachine({ ...config, username: '-o' }));
  assert.throws(() => parseMachine({ ...config, webPort: 80 }));
  assert.equal(sshCapability('linux', '/usr/bin/ssh').available, true);
  assert.equal(sshCapability('darwin', '/usr/bin/ssh').available, true);
  assert.equal(sshCapability('win32', 'C:\\Windows\\ssh.exe').available, true);
  assert.equal(sshCapability('linux', undefined).available, false);
});
test('Tailscale connections accept only a private .ts.net address and always use HTTPS', () => {
  const parse = (host: string) => parseMachine({ name: 'Studio', kind: 'tailscale', host });
  for (const host of ['studio.tail123.ts.net', 'https://studio.tail123.ts.net', 'https://Studio.tail123.ts.net/', 'studio.tail123.ts.net.', 'studio.tail123.ts.net:443']) assert.equal(parse(host).host, 'studio.tail123.ts.net', host);
  assert.equal(parse('https://studio.tail123.ts.net:8443').host, 'studio.tail123.ts.net:8443');
  for (const host of ['', 'studio', '100.64.0.1', 'http://studio.tail123.ts.net', 'studio.tail123.ts.net.evil.example', 'evil.example/studio.tail123.ts.net', 'user@studio.tail123.ts.net', 'studio.tail123.ts.net/path', 'studio.tail123.ts.net:0', 'studio.tail123.ts.net:70000', 'studio.tail123.ts.net\nevil'])
    assert.throws(() => parse(host), /full Tailscale address/, host);
  assert.deepEqual(tailnetEndpoint('studio.tail123.ts.net:8443'), { upstream: { hostname: 'studio.tail123.ts.net', port: 8443 }, host: 'studio.tail123.ts.net:8443', origin: 'https://studio.tail123.ts.net:8443', tailnet: true });
  assert.equal(tailnetEndpoint('studio.tail123.ts.net').origin, 'https://studio.tail123.ts.net');
});
test('remote gateway cannot recursively access connections or escape its API allowlist', () => {
  for (const path of ['/api/connections', '/api/files/../../connections', '/api/files/%2e%2e/connections', '//example.com/api/host', '/private', '/api/host\r\nInjected: yes']) assert.throws(() => remoteRequest(loopbackEndpoint(5174, 5173), path), /Unsupported/);
});
test('corrupt saved connections fail closed without rewriting data', t => {
  const root = mkdtempSync(join(tmpdir(), 'viffr-connections-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'connections.json');
  for (const raw of ['null', '{broken', '{"version":99}']) {
    writeFileSync(path, raw);
    assert.throws(() => new Connections(root, () => 'local').index(), /preserved/);
    assert.equal(readFileSync(path, 'utf8'), raw);
  }
});
test('service-only package retains locked server dependencies and omits frontend packages', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const result = servicePackage(pkg, lock);
  for (const name of Object.keys(pkg.optionalDependencies)) assert.ok(result.lock.packages['node_modules/' + name]);
  assert.equal(result.manifest.name, 'viffr-service'); assert.equal(result.manifest.devDependencies, undefined);
  for (const name of ['@xterm/headless', '@modelcontextprotocol/sdk', 'zod', 'ws']) assert.ok(result.lock.packages[`node_modules/${name}`]);
  for (const name of ['react', 'react-dom', 'vite', 'monaco-editor', '@tiptap/core']) assert.equal(result.lock.packages[`node_modules/${name}`], undefined);
  for (const [path, entry] of Object.entries(result.lock.packages)) if (path) {
    assert.equal(entry.version, lock.packages[path].version); assert.equal(entry.integrity, lock.packages[path].integrity);
  }
  // Every package the server imports must ship; these three serve only source checkouts and older Node keepers.
  const development = new Set(['vite', 'node-pty', '@xterm/addon-serialize']);
  for (const folder of ['../apps/host/', '../packages/']) {
    const root = new URL(folder, import.meta.url);
    for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) if (file.endsWith('.ts')) {
      const source = readFileSync(join(fileURLToPath(root), file), 'utf8');
      for (const [, name] of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]((?:@[\w.-]+\/)?[\w-][\w.-]*)(?:\/[^'"]*)?['"]/g))
        if (!development.has(name!)) assert.ok(result.lock.packages[`node_modules/${name}`], `${folder}${file} needs ${name}`);
    }
  }
});

test('Windows managed SSH prefers native OpenSSH and tolerates environment key casing', () => {
  const native = String.raw`C:\Windows\System32\OpenSSH\ssh.exe`;
  assert.equal(sshExecutable('win32', { SystemRoot: String.raw`C:\Windows` }, name => name === native ? name : undefined), native);
  assert.equal(sshExecutable('win32', { SYSTEMROOT: 'relative' }, name => name === 'ssh' ? 'path-ssh.exe' : undefined), 'path-ssh.exe');
  assert.equal(sshExecutable('linux', { SystemRoot: String.raw`C:\Windows` }, name => name === 'ssh' ? '/usr/bin/ssh' : undefined), '/usr/bin/ssh');
});

test('explicit remote workspace selection never imports other or newly discovered workspaces', async () => {
  const { selectedWorkspaces, parseWorkspaceSelection } = await import('../packages/connections/index.ts');
  const first = { id: 'retirement', name: 'Retirement', description: '', hostId: 'remote', rootPath: '', createdAt: '2026-11-05T00:00:00.000Z', template: 'empty' as const };
  const second = { ...first, id: 'other', name: 'Other' };
  const machine = { ...config, id: 'machine', hostId: 'remote', enabled: true, status: 'online' as const, workspaces: [first, second], selectedWorkspaceIds: ['retirement'] };
  assert.deepEqual(dashboardWorkspaces([], [machine], []).map(item => item.name), ['Retirement']);
  assert.deepEqual(selectedWorkspaces({ ...machine, selectedWorkspaceIds: [] }), []);
  assert.equal(selectedWorkspaces({ ...machine, selectedWorkspaceIds: undefined }).length, 2, 'legacy connections retain their current dashboard');
  assert.equal(dashboardWorkspaces([], [{ ...machine, status: 'offline', workspaces: [...machine.workspaces, { ...first, id: 'later' }] }], []).length, 1);
  for (const input of [null, 'all', ['retirement', 'retirement'], ['../escape']]) assert.throws(() => parseWorkspaceSelection(input));
});

test('dead terminal endpoints explain recovery without hiding permission or authentication errors', async () => {
  const { runtimeTransportError } = await import('../apps/host/transport.ts');
  for (const code of ['ECONNREFUSED', 'ENOENT']) {
    const source = Object.assign(new Error('internal path/control.sock'), { code });
    const error = runtimeTransportError(source);
    assert.match(error.message, /Open a new terminal/); assert.doesNotMatch(error.message, /control.sock/);
    assert.equal(error.cause, source);
  }
  const permission = Object.assign(new Error('Permission denied'), { code: 'EACCES' });
  assert.equal(runtimeTransportError(permission), permission);
});

test('SSH recovery retries network failures but never rejected credentials or host keys', async () => {
  const { retryableSshFailure } = await import('../apps/host/platform/ssh.ts');
  for (const message of ['Connection reset by peer', 'connect to host server port 22: Connection refused', 'Network is unreachable', 'Could not resolve hostname server', 'Broken pipe']) assert.equal(retryableSshFailure(message), true, message);
  for (const message of ['Permission denied (publickey,password). Connection closed', 'Host key verification failed.', 'REMOTE HOST IDENTIFICATION HAS CHANGED!', 'SSH sign-in timed out.', 'Unknown configuration error']) assert.equal(retryableSshFailure(message), false, message);
});
