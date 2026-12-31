import test from 'node:test';
import assert from 'node:assert/strict';
import { trustedTailscaleRequest, validateTailscaleAccess } from '../apps/host/web/tailscale.ts';
import { validateConfig } from '../apps/host/service/config.ts';
import { tmpdir } from 'node:os';
const access = { origin: 'https://computer.tail123.ts.net', login: 'owner@example.com', port: 5180 };
const headers = { host: 'computer.tail123.ts.net', 'x-forwarded-proto': 'https', 'tailscale-user-login': access.login };
test('private gateway requires an explicit HTTPS origin, identity and separate port', () => {
  assert.deepEqual(validateTailscaleAccess(access, [4317, 5173]), access);
  for (const origin of ['http://computer.tail123.ts.net', 'https://evil.example', access.origin + '/', access.origin + '/path', access.origin + '?query', 'https://user@computer.tail123.ts.net', access.origin + '.evil.example']) {
    assert.throws(() => validateTailscaleAccess({ ...access, origin }));
  }
  for (const login of ['', 'owner\nInjected', ' owner@example.com']) assert.throws(() => validateTailscaleAccess({ ...access, login }));
  for (const port of [0, 80, 65536, NaN, 5173, 4317]) assert.throws(() => validateTailscaleAccess({ ...access, port }, [4317, 5173]));
  const config = { version: 1, mode: 'development', checkout: tmpdir(), dataDirectory: tmpdir(), runtimeSources: [], webPort: 5173, hostPort: 4317, tailscale: access };
  assert.equal(validateConfig(config).tailscale, access);
  assert.throws(() => validateConfig({ ...config, tailscale: { ...access, port: 4317 } }));
});
test('private gateway rejects missing/wrong identities, Funnel, public peers and foreign origins', () => {
  const request = { headers, method: 'GET', url: '/api/host' };
  assert.ok(trustedTailscaleRequest(request, '127.0.0.1', access));
  for (const extra of [{ 'tailscale-user-login': undefined }, { 'tailscale-user-login': 'other@example.com' }, { 'tailscale-user-login': [access.login, access.login] }, { host: 'evil.example' }, { 'x-forwarded-proto': 'http' }, { 'tailscale-funnel-request': '?1' }, { origin: 'null' }, { origin: 'https://evil.example' }, { 'sec-fetch-site': 'cross-site' }]) {
    assert.equal(trustedTailscaleRequest({ ...request, headers: { ...headers, ...extra } }, '127.0.0.1', access), false);
  }
  assert.equal(trustedTailscaleRequest(request, '100.64.0.1', access), false);
  assert.equal(trustedTailscaleRequest({ ...request, url: '//evil.example' }, '127.0.0.1', access), false);
  assert.equal(trustedTailscaleRequest({ ...request, method: 'POST' }, '127.0.0.1', access), false);
  assert.ok(trustedTailscaleRequest({ ...request, method: 'POST', headers: { ...headers, origin: access.origin } }, '127.0.0.1', access));
  assert.equal(trustedTailscaleRequest(request, '127.0.0.1', access, true), false);
  assert.ok(trustedTailscaleRequest({ ...request, headers: { ...headers, origin: access.origin } }, '127.0.0.1', access, true));
});
