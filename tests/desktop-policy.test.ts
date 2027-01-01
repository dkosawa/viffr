import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { canNavigate, isBundled, isExternal, isService, serviceUrl, validatePort } from '../apps/desktop/src/policy.mjs';
import { check, verifyHeaders } from '../apps/desktop/src/probe.mjs';
test('only the bundled page and the selected loopback web port are navigable', () => {
  assert.ok(isService('http://localhost:5173/workspace', 5173));
  for (const url of ['https://localhost:5173/', 'http://localhost.evil.test:5173/', 'http://localhost:4317/', 'file:///etc/passwd',
    'http://192.168.1.2:5173/', 'http://127.0.0.1:5173/', 'http://user:pass@localhost:5173/', 'not a url']) assert.equal(isService(url, 5173), false, url);
  assert.equal(isService('http://localhost:5173/', 0), false, 'Nothing is navigable before a service is selected');
  assert.ok(isBundled('viffr://desktop/index.html'));
  assert.equal(isBundled('viffr://other/index.html'), false);
  assert.ok(canNavigate('viffr://desktop/index.html', 0));
  assert.equal(canNavigate('https://example.com/', 5173), false);
  assert.ok(isExternal('https://example.com/docs', 5173));
  assert.equal(isExternal('http://localhost:5173/', 5173), false);
  assert.equal(isExternal('file:///etc/passwd', 5173), false);
  assert.equal(isExternal('javascript:alert(1)', 5173), false);
});
test('ports are explicit and the private API port range is not special-cased', () => {
  assert.throws(() => validatePort(1023), /between 1024/);
  assert.throws(() => validatePort(65536), /between 1024/);
  assert.throws(() => validatePort(5173.5), /between 1024/);
  assert.equal(validatePort(65535), 65535);
  assert.equal(serviceUrl(5173), 'http://localhost:5173/');
});
test('the probe identifies Viffr without accepting redirects, errors or unrelated servers', () => {
  assert.doesNotThrow(() => verifyHeaders('HTTP/1.1 200 OK\r\nX-Viffr-Host: 1\r\n\r\n'));
  for (const input of ['HTTP/1.1 200 OK\r\n\r\n', 'HTTP/1.1 302 Found\r\nLocation: https://example.com\r\n\r\n',
    'HTTP/1.1 503 Service Unavailable\r\nx-viffr-host: 1\r\n\r\n', 'HTTP/1.1 200 OK\r\nx-viffr-host: 2\r\n\r\n', 'HTTP/1.1 200 OK\r\nx-viffr-host: 1\r\n',
    `HTTP/1.1 200 OK\r\n${'a'.repeat(9000)}\r\nx-viffr-host: 1\r\n\r\n`]) assert.throws(() => verifyHeaders(input), JSON.stringify(input.slice(0, 40)));
});
test('the probe talks to IPv4 loopback and reports unreachable services', async t => {
  const requests: string[] = [];
  const server = createServer(socket => socket.once('data', data => { requests.push(data.toString()); socket.end('HTTP/1.1 200 OK\r\nx-viffr-host: 1\r\nContent-Length: 0\r\n\r\n'); }));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  await check(port);
  assert.match(requests[0]!, /^GET \/api\/host HTTP\/1\.1\r\n/);
  assert.match(requests[0]!, /x-workspace-client: 1/);
  await new Promise<void>(resolve => server.close(() => resolve()));
  // Desktop only provisions on a real refusal, including on Windows.
  await assert.rejects(check(port), { code: 'ECONNREFUSED', message: /Cannot reach Viffr/ });
});
