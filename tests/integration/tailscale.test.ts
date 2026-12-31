import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import type { Server } from 'node:http';
import { startTailscaleGateway } from '../../apps/host/web/tailscale.ts';
import { trustedBrowserRequest } from '../../apps/host/web/proxy.ts';
async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return (server.address() as { port: number }).port;
}
async function close(server: Server) { await new Promise<void>(resolve => server.close(() => resolve())); }
// Node fetch replaces Host; emulate Serve's preserved external Host with node:http.
function get(url: string, init: { method?: string; headers: Record<string, string>; body?: string }) {
  return new Promise<Response>((resolve, reject) => {
    const call = request(url, { method: init.method, headers: init.headers }, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(chunk)); response.on('error', reject);
      response.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: response.statusCode })));
    });
    call.on('error', reject); call.setTimeout(5000, () => call.destroy(new Error('Test request timed out'))); call.end(init.body);
  });
}

test('private gateway validates before forwarding HTTP and websocket traffic, and shuts down active connections', { timeout: 15000 }, async () => {
  let count = 0;
  const upstream = createServer(async (req, res) => {
    count++;
    assert.ok(trustedBrowserRequest(req, webPort));
    assert.equal(req.headers['tailscale-user-login'], undefined);
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers['x-forwarded-host'], undefined);
    assert.equal(req.headers['x-viffr-access'], 'tailscale');
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ body: Buffer.concat(chunks).toString(), client: req.headers['x-workspace-client'], target: req.headers['x-viffr-target-host'] }));
  });
  upstream.on('upgrade', (req, socket, head) => {
    assert.ok(trustedBrowserRequest(req, webPort));
    assert.equal(req.headers['tailscale-user-login'], undefined);
    socket.on('error', () => {});
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    if (head.length) socket.write(head);
    socket.pipe(socket);
  });
  const webPort = await listen(upstream);
  const probe = createServer(); const port = await listen(probe); await close(probe);
  const access = { origin: 'https://computer.tail123.ts.net', login: 'owner@example.com', port };
  let stop: (() => Promise<void>) | undefined;
  const headers = { host: 'computer.tail123.ts.net', 'x-forwarded-proto': 'https', 'tailscale-user-login': access.login, origin: access.origin };
  const base = `http://127.0.0.1:${port}`;
  try {
    stop = await startTailscaleGateway(access, webPort);
    const response = await get(base + '/api/example', { method: 'POST', headers: { ...headers, 'x-workspace-client': '1', 'x-viffr-target-host': 'remote-identity', authorization: 'do-not-forward', 'x-forwarded-host': 'do-not-forward' }, body: 'sample request' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { body: 'sample request', client: '1', target: 'remote-identity' });
    const rejectedHeaders: Record<string, string>[] = [{ 'tailscale-user-login': 'other' }, { origin: 'https://evil.example' }, { host: 'wrong.ts.net' }, { 'tailscale-funnel-request': '?1' }];
    for (const bad of rejectedHeaders) {
      const rejected = await get(base, { headers: { ...headers, ...bad } }); await rejected.text(); assert.equal(rejected.status, 403);
    }
    assert.equal(count, 1, 'Rejected requests must not reach Viffr');
    const noClientHeader = await get(base, { headers: { ...headers, 'x-viffr-access': 'local' } });
    assert.equal((await noClientHeader.json()).client, undefined, 'Gateway must not manufacture the API CSRF header');
    await new Promise<void>((resolve, reject) => {
      const call = request(base, { headers: { ...headers, origin: 'https://evil.example', connection: 'Upgrade', upgrade: 'websocket' } });
      call.on('error', reject); call.on('response', res => { res.resume(); assert.equal(res.statusCode, 403); resolve(); });
      call.on('upgrade', () => reject(new Error('Untrusted websocket upgraded'))); call.end();
    });
    const socket = await new Promise<import('node:stream').Duplex>((resolve, reject) => {
      const call = request(base, { headers: { ...headers, connection: 'Upgrade', upgrade: 'websocket' } });
      call.on('error', reject); call.on('upgrade', (_res, socket) => resolve(socket)); call.end();
    });
    const echoed = new Promise<string>(resolve => socket.once('data', data => resolve(String(data))));
    socket.write('gateway round trip'); assert.equal(await echoed, 'gateway round trip');
    const disconnected = new Promise<void>(resolve => socket.once('close', () => resolve()));
    await stop(); stop = undefined; socket.resume(); await disconnected;
  } finally { await stop?.(); await close(upstream); }
});
