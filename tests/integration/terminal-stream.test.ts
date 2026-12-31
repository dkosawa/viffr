import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { TerminalStreams } from '../../apps/host/terminal-stream.ts';
import { proxyTerminalUpgrade } from '../../apps/host/web/proxy.ts';
import type { TerminalUpdate } from '../../packages/sessions/index.ts';

test('authenticated terminal stream pushes ordered output, rejects unsafe origins and releases on disconnect', { timeout: 10000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'viffr-stream-'));
  writeFileSync(join(root, 'host.token'), 'test-token');
  const streams = new TerminalStreams();
  let released = 0, content = '', reads = 0, reading = 0, maxReading = 0;
  const writes: string[] = [];
  const host = createServer(), web = createServer();
  host.on('upgrade', (request, socket, head) => {
    assert.equal(request.headers.authorization, 'Bearer test-token');
    streams.upgrade(request, socket, head, {
      read: async after => {
        reads++; maxReading = Math.max(maxReading, ++reading); await delay(2); reading--;
        return { version: 1, runtimeId: 'runtime', state: 'running', sequence: content.length, cols: 80, rows: 24, control: true,
          ...(after < 0 ? { snapshot: content } : { output: content.slice(after) }) } as TerminalUpdate;
      },
      command: async (action, payload) => { assert.equal(action, 'write'); await delay(3); writes.push(String(payload.data)); content += String(payload.data); return {}; },
      release: async () => { released++; },
    });
  });
  await new Promise<void>(resolve => host.listen(0, '127.0.0.1', resolve));
  await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
  const hostPort = (host.address() as { port: number }).port, webPort = (web.address() as { port: number }).port;
  web.on('upgrade', (request, socket, head) => proxyTerminalUpgrade(request, socket, head, { dataDirectory: root, hostPort, webPort }));
  const url = `ws://127.0.0.1:${webPort}/api/terminals/test/stream`;
  let client: WebSocket | undefined;
  try {
    for (const origin of [undefined, 'https://evil.example', `http://localhost:${webPort}`]) {
      const rejected = new WebSocket(url, 'viffr-terminal-v1', { origin });
      await assert.rejects(once(rejected, 'open'), /403/);
    }
    client = new WebSocket(url, 'viffr-terminal-v1', { origin: `http://127.0.0.1:${webPort}` });
    const messages: { type: string; id?: string; update?: TerminalUpdate }[] = [];
    client.on('message', bytes => messages.push(JSON.parse(bytes.toString())));
    await once(client, 'open');
    for (let i = 0; i < 100 && !messages.length; i++) await delay(5);
    assert.equal(messages[0]?.type, 'output');
    for (const [id, data] of [['first', 'hello'], ['second', ' 🦀']]) client.send(JSON.stringify({ id, action: 'write', payload: { data } }));
    for (let i = 0; i < 100 && !messages.some(message => message.update?.sequence === 8); i++) await delay(5);
    assert.deepEqual(writes, ['hello', ' 🦀']);
    assert.deepEqual(messages.filter(message => message.type === 'ack').map(message => message.id), ['first', 'second']);
    assert.equal(messages.filter(message => message.update).map(message => message.update!.snapshot ?? message.update!.output ?? '').join(''), 'hello 🦀');
    assert.equal(maxReading, 1);
    client.close(); await once(client, 'close');
    for (let i = 0; i < 100 && !released; i++) await delay(5);
    assert.equal(released, 1); const before = reads; await delay(100); assert.equal(reads, before);
  } finally {
    client?.terminate(); streams.close();
    await Promise.all([new Promise<void>(resolve => web.close(() => resolve())), new Promise<void>(resolve => host.close(() => resolve()))]);
    rmSync(root, { recursive: true, force: true });
  }
});
