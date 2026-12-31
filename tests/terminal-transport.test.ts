import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { TerminalInputQueue, TerminalOutputPacer, TerminalOutputPoller, terminalSize } from '../apps/web/src/sessions/terminal-transport.ts';
import type { TerminalCommand } from '../apps/web/src/sessions/terminal-transport.ts';

function deferred<T = void>() { let resolve!: (value: T) => void, reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
test('queue timing includes waiting for the prior acknowledgment without changing the wire command', async context => {
  let now = 100;
  context.mock.method(performance, 'now', () => now);
  const first = deferred(), waits: number[] = [], sent: TerminalCommand[] = [];
  const queue = new TerminalInputQueue(async command => {
    sent.push(command); if (sent.length === 1) await first.promise;
  }, error => { throw error; }, wait => waits.push(wait));
  queue.enqueue('write', { data: 'a' });
  now = 110; queue.enqueue('write', { data: 'b' });
  now = 120; queue.enqueue('write', { data: 'c' });
  now = 200; first.resolve(); await queue.idle();
  assert.deepEqual(waits, [0, 90]);
  assert.deepEqual(sent, [
    { action: 'write', payload: { data: 'a' } },
    { action: 'write', payload: { data: 'bc' } },
  ]);
});
test('typing starts immediately and an in-flight request batches the remaining keys into one ordered write', async () => {
  const first = deferred(); const sent: TerminalCommand[] = [];
  const queue = new TerminalInputQueue(async command => { sent.push(structuredClone(command)); if (sent.length === 1) await first.promise; }, error => { throw error; });
  for (const data of 'abcdefghijklmnopqrstuvwxyz') queue.enqueue('write', { data, capturePrompt: false });
  assert.equal(sent.length, 1, 'The first keystroke has no batching timer');
  first.resolve(); await queue.idle();
  assert.deepEqual(sent.map(command => command.payload.data), ['a', 'bcdefghijklmnopqrstuvwxyz']);
});
test('batching retains Enter capture boundaries and resize ordering', async () => {
  const first = deferred(), sent: TerminalCommand[] = [];
  const queue = new TerminalInputQueue(async command => { sent.push(structuredClone(command)); if (sent.length === 1) await first.promise; }, error => { throw error; });
  queue.enqueue('write', { data: 'a' }); queue.enqueue('write', { data: 'b' });
  queue.enqueue('write', { data: '\r', capturePrompt: true });
  queue.enqueue('write', { data: 'c' }); queue.enqueue('write', { data: 'd' });
  queue.enqueue('resize', { cols: 80, rows: 24 }); queue.enqueue('resize', { cols: 100, rows: 28 });
  queue.enqueue('write', { data: 'e' });
  first.resolve(); await queue.idle();
  assert.deepEqual(sent.map(command => [command.action, command.payload.data ?? command.payload.cols]), [['write', 'a'], ['write', 'b'], ['write', '\r'], ['write', 'cd'], ['resize', 100], ['write', 'e']]);
  assert.equal(sent[2]!.payload.capturePrompt, true);
});
test('large paste preserves Unicode, control bytes and wire limits', async () => {
  const sent: string[] = [];
  const queue = new TerminalInputQueue(async command => { sent.push(String(command.payload.data)); }, error => { throw error; });
  const paste = '\x1b[200~' + 'a'.repeat(16377) + '🦀'.repeat(12000) + '\nlast line\x1b[201~';
  queue.enqueue('write', { data: paste, capturePrompt: false }); await queue.idle();
  assert.equal(sent.join(''), paste);
  assert.ok(sent.every(chunk => chunk.length <= 16384 && !/[\uD800-\uDBFF]$/.test(chunk)));
});
test('uncertain input is never retried and queued keys are discarded', async () => {
  const first = deferred(), sent: string[] = [], errors: unknown[] = [];
  const queue = new TerminalInputQueue(async command => { sent.push(String(command.payload.data)); await first.promise; }, error => errors.push(error));
  queue.enqueue('write', { data: 'first' }); queue.enqueue('write', { data: 'must not arrive' });
  first.reject(new Error('Connection lost')); await queue.idle();
  queue.enqueue('write', { data: 'also discarded' }); await queue.idle();
  assert.deepEqual(sent, ['first']); assert.equal(errors.length, 1);
});
test('a write queued behind a failed resize is pending when the disconnect is reported', async () => {
  const resize = deferred();
  let pending = false;
  const queue = new TerminalInputQueue(() => resize.promise, () => { pending = queue.pendingWrite; });
  queue.enqueue('resize', { cols: 80, rows: 24 });
  assert.equal(queue.pendingWrite, false);
  queue.enqueue('write', { data: 'x' });
  resize.reject(new Error('Network changed'));
  await queue.idle();
  assert.equal(pending, true);
  assert.equal(queue.pendingWrite, false);
});
test('closing a view drops its backlog and waits only for the request already in flight', async () => {
  const first = deferred(), sent: string[] = [];
  const queue = new TerminalInputQueue(async command => { sent.push(String(command.payload.data)); await first.promise; }, error => { throw error; });
  queue.enqueue('write', { data: 'first' }); queue.enqueue('write', { data: 'discard' });
  queue.stop(); first.resolve(); await queue.idle(); assert.deepEqual(sent, ['first']);
});
test('output wakes immediately, remembers input during a read, and never overlaps reads', async () => {
  const first = deferred(), started = deferred(), second = deferred();
  let reads = 0, concurrent = 0, maximum = 0;
  const poller = new TerminalOutputPoller(async () => {
    reads++; concurrent++; maximum = Math.max(maximum, concurrent);
    if (reads === 1) { started.resolve(); await first.promise; }
    else second.resolve();
    concurrent--; return 60000;
  });
  try {
    poller.wake(); await started.promise;
    poller.wake(); poller.wake(); assert.equal(reads, 1);
    first.resolve(); await second.promise;
    assert.equal(reads, 2); assert.equal(maximum, 1);
    poller.stop(); poller.wake(); await delay(5); assert.equal(reads, 2);
  } finally { poller.stop(); }
});
test('hidden terminal views never produce a resize', () => {
  for (const size of [undefined, { cols: Number.NaN, rows: 24 }, { cols: 80, rows: Number.NaN }, { cols: 0, rows: 24 }, { cols: Infinity, rows: 24 }]) assert.equal(terminalSize(size), undefined);
  assert.deepEqual(terminalSize({ cols: 1, rows: 500 }), { cols: 2, rows: 200 });
  assert.deepEqual(terminalSize({ cols: 120, rows: 40 }), { cols: 120, rows: 40 });
});
test('background output is coalesced into paced writes and can be flushed or discarded', async () => {
  const written: string[] = [];
  const pacer = new TerminalOutputPacer(data => written.push(data), 30);
  pacer.push('a'); pacer.push('b');
  await delay(5); assert.deepEqual(written, ['ab'], 'The first burst draws without waiting a full interval');
  pacer.push('c'); pacer.push('d');
  await delay(5); assert.deepEqual(written, ['ab'], 'Later output waits for the next frame slot');
  await delay(40); assert.deepEqual(written, ['ab', 'cd']);
  pacer.push('e'); pacer.flush(); assert.deepEqual(written, ['ab', 'cd', 'e'], 'Resizes and foreground output flush first');
  pacer.push('stale'); pacer.discard(); await delay(40);
  assert.deepEqual(written, ['ab', 'cd', 'e'], 'A snapshot supersedes buffered output');
});
