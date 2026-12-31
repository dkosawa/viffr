import test from 'node:test';
import assert from 'node:assert/strict';
import { TerminalStream } from '../apps/web/src/sessions/terminal-stream.ts';

class Socket {
  static OPEN = 1;
  static latest: Socket;
  readyState = 1;
  sent: string[] = [];
  onmessage?: (event: { data: string }) => void;
  onerror?: () => void;
  onclose?: () => void;
  constructor() { Socket.latest = this; }
  send(data: string) { this.sent.push(data); }
  close() { this.readyState = 3; this.onclose?.(); }
  receive(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
}
const update = { version: 1, runtimeId: 'runtime', state: 'running', sequence: 1, cols: 80, rows: 24, control: true, output: 'a' };

test('stream preserves output order and acknowledges each command without replay', async t => {
  const original = globalThis.WebSocket;
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  t.after(() => { globalThis.WebSocket = original; });
  const outputs: number[] = [], errors: Error[] = [];
  const stream = new TerminalStream('ws://fixture', async value => { await Promise.resolve(); outputs.push(value.sequence); }, error => errors.push(error));
  const ready = stream.start(), socket = Socket.latest;
  socket.receive({ type: 'output', update }); await ready;
  socket.receive({ type: 'output', update: { ...update, sequence: 2 } });
  const sent = stream.command({ action: 'write', payload: { data: 'a' } });
  const id = JSON.parse(socket.sent.at(-1)!).id;
  socket.receive({ type: 'ack', id, result: { promptChecked: true } });
  assert.deepEqual(await sent, { promptChecked: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(outputs, [1, 2]);
  const uncertain = stream.command({ action: 'write', payload: { data: 'b' } });
  socket.close();
  await assert.rejects(uncertain, /closed/);
  assert.equal(errors.length, 1); assert.equal(socket.sent.filter(text => JSON.parse(text).action === 'write').length, 2);
  await assert.rejects(stream.command({ action: 'write', payload: { data: 'c' } }), /closed/);
  stream.close();
});

test('a failed send closes the stream once and ignores late frames', async t => {
  const original = globalThis.WebSocket;
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  t.after(() => { globalThis.WebSocket = original; });
  let displayed = 0, failures = 0;
  const stream = new TerminalStream('ws://fixture', async () => { displayed++; }, () => { failures++; });
  const started = stream.start(), socket = Socket.latest;
  socket.receive({ type: 'output', update }); await started;
  socket.send = () => { throw new Error('Network changed'); };
  await assert.rejects(stream.command({ action: 'write', payload: { data: 'x' } }), /Network changed/);
  socket.receive({ type: 'output', update });
  socket.onerror?.();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stream.connected, false);
  assert.equal(displayed, 1);
  assert.equal(failures, 1);
});

test('unsupported stream fails before accepting input; disposal stops queued output', async t => {
  const original = globalThis.WebSocket;
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  t.after(() => { globalThis.WebSocket = original; });
  let displayed = 0, failures = 0;
  const cancelled = new TerminalStream('ws://fixture', async () => { displayed++; }, () => { failures++; });
  const connecting = cancelled.start(); cancelled.close();
  await assert.rejects(connecting, /closed/);
  const unsupported = new TerminalStream('ws://fixture', async () => { displayed++; }, () => { failures++; });
  const ready = unsupported.start(); Socket.latest.onerror?.(); await assert.rejects(ready, /failed/);
  assert.equal(failures, 0); assert.equal(unsupported.connected, false);
  const stream = new TerminalStream('ws://fixture', async () => { displayed++; }, () => { failures++; });
  const started = stream.start(); Socket.latest.receive({ type: 'output', update }); stream.close(); await started;
  await new Promise(resolve => setImmediate(resolve)); assert.equal(displayed, 0); assert.equal(failures, 0);
});
