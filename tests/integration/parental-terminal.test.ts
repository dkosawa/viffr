import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import { accountServer } from '../../apps/host/web/account-server.ts';

test('an approval device’s typed line waits for an admin, then reaches the terminal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'viffr-parental-'));
  writeFileSync(join(dir, 'host.token'), 'owner-secret');
  writeFileSync(join(dir, 'index.html'), '<head></head>');
  const streamed: string[] = [], written: string[] = [];
  const streams = new WebSocketServer({ noServer: true });
  const member = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer owner-secret');
    const url = new URL(req.url!, 'http://x');
    let text = ''; for await (const part of req) text += part;
    if (url.pathname === '/api/sessions') return res.end(JSON.stringify({ terminals: [{ id: 't1', runtimeId: 'r1' }] }));
    if (url.pathname.endsWith('/read')) return res.end(JSON.stringify({ control: true, state: 'running' }));
    if (url.pathname.endsWith('/write')) written.push(JSON.parse(text).data);
    res.end('{}');
  });
  member.on('upgrade', (req, socket, head) => { assert.equal(req.headers.authorization, 'Bearer owner-secret'); streams.handleUpgrade(req, socket, head, ws => ws.on('message', data => {
    const message = JSON.parse(String(data));
    streamed.push(message.payload.data);
    ws.send(JSON.stringify({ type: 'ack', id: message.id, result: {} }));
  })); });
  member.listen(0, '127.0.0.1'); await once(member, 'listening');
  const options = { dataDirectory: dir, webRoot: dir, webPort: 0, hostPort: (member.address() as { port: number }).port };
  const web = accountServer(options);
  web.server.listen(0, '127.0.0.1'); await once(web.server, 'listening');
  options.webPort = (web.server.address() as { port: number }).port;
  const origin = 'http://127.0.0.1:' + options.webPort;
  const client = () => {
    const cookies = new Map<string, string>(); let tag = '';
    const call = async (path: string, input?: object) => {
      const res = await fetch(origin + '/api/' + path, { method: input ? 'POST' : 'GET', body: JSON.stringify(input),
        headers: { origin, 'x-workspace-client': '1', 'x-viffr-session': tag, cookie: [...cookies.values()].join('; ') } });
      for (const value of res.headers.getSetCookie()) cookies.set(value.split('=')[0]!, value.split(';')[0]!);
      const data = await res.json(); if (data.tag) tag = data.tag;
      assert.equal(res.status, 200, path + ' ' + JSON.stringify(data));
      return data;
    };
    return Object.assign(call, { cookie: () => [...cookies.values()].join('; '), tag: () => tag });
  };
  const parent = client(), child = client();
  try {
    await parent('auth/login', { setup: true }); await parent('auth/status');
    const { code } = await child('auth/login', { name: 'Kid tablet' });
    await parent('auth/approve', { code });
    await child('auth/login', {}); const kid = await child('auth/status');
    await parent('auth/devices', { id: kid.id, approval: true });
    const ws = new WebSocket(origin.replace('http', 'ws') + '/api/terminals/t1/stream?workspaceId=w',
      ['viffr-terminal-v1', child.tag()], { headers: { origin, cookie: child.cookie() } });
    await once(ws, 'open');
    const replies: Record<string, unknown>[] = [];
    ws.on('message', data => replies.push(JSON.parse(String(data))));
    const send = async (id: string, data: string) => {
      ws.send(JSON.stringify({ id, action: 'write', payload: { data } }));
      while (!replies.some(r => r.id === id)) await new Promise(r => setTimeout(r, 10));
      return replies.find(r => r.id === id)!;
    };
    assert.deepEqual((await send('a', 'draw a cat\r')).result, { promptChecked: true, promptWarning: 'Sent for approval.' });
    assert.equal((await send('b', '\x1b[A')).type, 'ack');
    await new Promise(r => setTimeout(r, 50));
    assert.deepEqual(streamed, ['\x1b[A'], 'only the arrow key reached the terminal');
    const [request] = await parent('auth/requests');
    assert.equal(request.text, 'draw a cat');
    assert.equal(request.device, 'Kid tablet');
    assert.deepEqual(await child('auth/requests').then(list => list.map((r: { text: string }) => r.text)), ['draw a cat']);
    await parent('auth/requests', { id: request.id, approve: true });
    assert.deepEqual(written, ['draw a cat', '\r']);
    assert.deepEqual(await parent('auth/requests'), []);
    // Auto-approve passes typing straight through, including text held before it was turned on.
    await send('c', 'half');
    await parent('auth/devices', { id: kid.id, autoApprove: '30m' });
    await send('d', ' done\r');
    await new Promise(r => setTimeout(r, 50));
    assert.equal(streamed.at(-1), 'half done\r');
    assert.equal(replies.filter(r => r.type === 'ack' && !['a', 'b', 'c', 'd'].includes(r.id as string)).length, 0, 'no stray acknowledgements');
    ws.close();
  } finally {
    await web.close(); web.server.close(); member.close(); streams.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
