import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { accountServer } from '../../apps/host/web/account-server.ts';
import { BrowserAccounts, browserName } from '../../apps/host/web/accounts.ts';
import { trustedTailscaleRequest } from '../../apps/host/web/tailscale.ts';

test('Tailscale still requires a user, HTTPS, private Serve and the correct origin in account mode', () => {
  const access = { origin: 'https://host.example.ts.net', port: 5180, login: 'owner' };
  const headers = { host: 'host.example.ts.net', 'x-forwarded-proto': 'https', 'tailscale-user-login': 'member', origin: access.origin };
  const allowed = (values: object) => trustedTailscaleRequest({ method: 'POST', url: '/api/auth/login', headers: { ...headers, ...values } }, '127.0.0.1', access, false, true);
  assert.ok(allowed({}));
  for (const change of [{ 'tailscale-user-login': undefined }, { 'tailscale-funnel-request': '1' }, { origin: 'http://other' }, { 'x-forwarded-proto': 'http' }]) assert.equal(allowed(change), false);
});

test('older person-based account files become devices; the first owner browser stays admin', () => {
  const dir = mkdtempSync(join(tmpdir(), 'viffr-devices-'));
  try {
    const key = (c: string) => c.repeat(64);
    writeFileSync(join(dir, 'a.json'), JSON.stringify({ version: 1, users: [
      { id: 'owner', name: 'Owner', devices: [key('a'), key('b')] }, { id: 'member-1', name: 'Sam', devices: [key('c')], mode: 'host' }] }));
    const accounts = new BrowserAccounts(join(dir, 'a.json'));
    const saved = JSON.parse(readFileSync(join(dir, 'a.json'), 'utf8'));
    assert.equal(saved.version, 2);
    assert.deepEqual(saved.devices.map((d: { name: string; scope: string; admin?: boolean }) => [d.name, d.scope, !!d.admin]),
      [['Owner 1', 'all', true], ['Owner 2', 'all', false], ['Sam', 'created', false]]);
    assert.ok(accounts.admin(saved.devices[0].id));
    assert.equal(browserName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'), 'Safari on iPhone');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('devices: approval, workspace scope, admin rights, enable/disable, stats, approval gate and removal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'viffr-login-'));
  writeFileSync(join(dir, 'host.token'), 'owner-secret');
  writeFileSync(join(dir, 'index.html'), '<head></head>');
  const host = createServer((req, res) => {
    assert.equal(req.headers.authorization, 'Bearer owner-secret');
    assert.equal(req.headers.cookie, undefined);
    res.end(JSON.stringify({ path: req.url, device: req.headers['x-viffr-device'] ?? null }));
  });
  host.listen(0, '127.0.0.1'); await once(host, 'listening');
  const options = { dataDirectory: dir, webRoot: dir, webPort: 0, hostPort: (host.address() as { port: number }).port };
  const web = accountServer(options);
  web.server.listen(0, '127.0.0.1'); await once(web.server, 'listening');
  options.webPort = (web.server.address() as { port: number }).port;
  const origin = 'http://127.0.0.1:' + options.webPort;
  function client(remote = false) {
    const cookies = new Map<string, string>();
    let tag = '';
    return async (path: string, input?: object, status = 200) => {
      const res = await fetch(origin + '/api/' + path, { method: input ? 'POST' : 'GET', body: JSON.stringify(input),
        headers: { origin, 'x-workspace-client': '1', 'x-viffr-session': tag, cookie: [...cookies.values()].join('; '), 'user-agent': 'Mozilla/5.0 (Android 15) Chrome/140',
          ...(remote ? { 'x-viffr-access': 'tailscale' } : {}) } });
      for (const value of res.headers.getSetCookie()) cookies.set(value.split('=')[0]!, value.split(';')[0]!);
      const data = await res.json();
      assert.equal(res.status, status, path + ' ' + JSON.stringify(data));
      if (data.tag) tag = data.tag;
      return data;
    };
  }
  const a = client(), b = client(true);
  try {
    await b('auth/login', { name: 'Phone', setup: true }, 403);
    await a('auth/login', { setup: true });
    const admin = await a('auth/status');
    assert.equal(admin.admin, true);
    assert.equal(admin.name, 'Host computer');
    await b('auth/login', {}, 400);
    const { code } = await b('auth/login', { name: 'Sam’s iPhone' });
    await b('sessions', undefined, 401);
    await a('auth/approve', { code: '12345678' }, 403);
    await a('auth/approve', { code, scope: 'created' });
    await b('auth/login', {});
    const phone = await b('auth/status');
    assert.deepEqual([phone.name, phone.admin, phone.scope, phone.workspaces, phone.approval], ['Sam’s iPhone', false, 'created', [], false]);
    // Every device reaches the same Viffr host.
    assert.equal((await b('sessions')).path, '/api/sessions');
    // Settings a remote device saves are its own; the host computer's are the host's.
    assert.equal((await b('app-settings')).device, phone.id);
    assert.equal((await a('app-settings')).device, null);
    const feedback = { sounds: false, cardSounds: true, cardMedia: true, haptics: false };
    await b('auth/feedback', { ...feedback, id: admin.id }, 400);
    await b('auth/feedback', { ...feedback, sounds: 'no' }, 400);
    await b('auth/feedback', feedback);
    assert.equal((await a('auth/status')).feedback, undefined);
    assert.deepEqual((await b('auth/status')).feedback, feedback);
    const reloaded = new BrowserAccounts(join(dir, 'browser-accounts.json'));
    assert.deepEqual(reloaded.device(phone.id)?.feedback, feedback);
    reloaded.close();
    await b('auth/devices', undefined, 403);
    await b('auth/devices', { id: phone.id, admin: true }, 403);
    assert.deepEqual((await b('auth/claim', { workspaceId: 'learn-for-all' })).workspaces, ['learn-for-all']);
    const listed = (await a('auth/devices')).devices;
    assert.equal(listed.length, 2);
    const card = listed.find((d: { id: string }) => d.id === phone.id);
    assert.deepEqual([card.enabled, card.sessions, card.lastVia, card.browser, card.created], [true, 1, 'tailscale', 'Chrome on Android', ['learn-for-all']]);
    assert.ok(card.approvedAt && card.lastSeen);
    await a('auth/devices', { id: phone.id, scope: 'selected', workspaces: ['w1', 'w2'] });
    await b('auth/logout', {}); await b('auth/login', {});
    assert.deepEqual((await b('auth/status')).feedback, feedback);
    assert.deepEqual([(await b('auth/status')).scope, (await b('auth/status')).workspaces], ['selected', ['w1', 'w2']]);
    // Disabling ends its sessions and blocks login until enabled again.
    await a('auth/devices', { id: admin.id, enabled: false }, 400);
    await a('auth/devices', { id: phone.id, enabled: false });
    await b('sessions', undefined, 401);
    await b('auth/login', {}, 403);
    await a('auth/devices', { id: phone.id, enabled: true });
    await b('auth/login', {});
    await b('auth/status');
    // Any device can be made an admin, with full rights.
    await a('auth/devices', { id: phone.id, admin: true });
    assert.equal((await b('auth/status')).admin, true);
    assert.equal((await b('auth/devices')).devices.length, 2);
    await b('auth/devices', { id: phone.id, admin: false }, 400);
    await b('auth/devices', { id: admin.id, admin: false });
    await a('auth/devices', undefined, 403);
    await b('auth/devices', { id: admin.id, admin: true });
    await a('auth/devices', { id: phone.id, admin: false });
    // Approval devices cannot hand an agent text around the gate unless auto-approve is on.
    await a('auth/devices', { id: phone.id, approval: true });
    assert.equal((await b('auth/status')).approval, true);
    await b('terminals/t1/write?workspaceId=w', { data: 'hi\r' }, 403);
    await b('special-agents', { name: 'x' }, 403);
    await b('debates/start', { topic: 'x' }, 403);
    await a('auth/devices', { id: phone.id, autoApprove: 'later' }, 400);
    await a('auth/devices', { id: phone.id, autoApprove: '1h' });
    assert.equal((await b('terminals/t1/write?workspaceId=w', { data: 'hi\r' })).path, '/api/terminals/t1/write?workspaceId=w');
    await a('auth/devices', { id: phone.id, autoApprove: 'off' });
    await b('terminals/t1/write?workspaceId=w', { data: 'hi\r' }, 403);
    await a('auth/requests', { id: 'missing', approve: true }, 409);
    await a('auth/devices', { id: phone.id, name: 'Sam phone' });
    assert.equal((await b('auth/status')).name, 'Sam phone');
    await a('auth/devices', { id: phone.id, remove: true });
    await b('sessions', undefined, 401);
    assert.ok((await b('auth/login', { name: 'Again' })).code, 'a removed device needs a new approval');
  } finally {
    await web.close(); web.server.close(); host.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
