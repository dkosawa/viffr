import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionStore } from '../apps/web/src/sessions/session-store.ts';
import type { SessionList } from '../packages/sessions/index.ts';
const list: SessionList = { sessions: [], terminals: [], rootPath: '/workspace' };
function deferred() { let resolve!: (value: SessionList) => void; const promise = new Promise<SessionList>(yes => { resolve = yes; }); return { promise, resolve }; }
test('dashboard and preview share one pending refresh and retain cached sessions between views', async () => {
  let calls = 0; const first = deferred();
  const store = new SessionStore(async () => { calls++; return first.promise; }, () => true);
  const closeCard = store.subscribe(() => {}), closePreview = store.subscribe(() => {});
  const pending = store.refresh(); assert.equal(calls, 1);
  first.resolve(list); await pending;
  assert.equal(store.snapshot().loading, false); assert.equal(store.snapshot().rootPath, list.rootPath);
  closePreview(); assert.equal(store.subscribed, true); closeCard();
  const cached = store.snapshot(); const closeDesktop = store.subscribe(() => {});
  assert.equal(store.snapshot(), cached, 'Navigation keeps the cached terminal list immediately available');
  await store.refresh(); assert.equal(calls, 2); closeDesktop();
});
test('aborted session responses cannot replace newer data after a view resubscribes', async () => {
  const first = deferred(), second = deferred(); let calls = 0;
  const store = new SessionStore(async () => ++calls === 1 ? first.promise : second.promise, () => true);
  const close = store.subscribe(() => {}); const previous = store.refresh(); close();
  const closeNext = store.subscribe(() => {});
  first.resolve({ ...list, rootPath: 'stale' }); await previous;
  assert.equal(calls, 2); assert.notEqual(store.snapshot().rootPath, 'stale');
  second.resolve(list); await store.refresh(); assert.equal(store.snapshot().rootPath, list.rootPath);
  closeNext();
});
test('views without graphs keep one snapshot until something other than telemetry changes', async () => {
  const terminal = (cpuPercent: number, activity: 'output' | 'quiet', observedAt: number) => ({ id: 't', runtimeId: 'r', workspaceId: 'w', sessionId: 's', name: 'Shell', profile: 'shell', state: 'running', createdAt: '',
    activity: { state: activity, source: 'output', observedAt, lastOutputAt: observedAt },
    telemetry: { samples: [{ at: observedAt, cpuPercent, memoryBytes: 1, tokens: null }], tokenReason: '' } }) as SessionList['terminals'][number];
  const responses = [terminal(1, 'output', 1), terminal(2, 'output', 2), terminal(3, 'quiet', 3)];
  const store = new SessionStore(async () => ({ ...list, terminals: [responses.shift()!] }), () => true);
  await store.refresh(); const first = store.quietSnapshot();
  assert.equal(first.terminals[0]!.telemetry, undefined);
  await store.refresh();
  assert.notEqual(store.snapshot().terminals[0]!.telemetry, undefined, 'Graphs still receive every sample');
  assert.equal(store.quietSnapshot(), first, 'New samples and activity clocks alone do not change the snapshot');
  await store.refresh();
  assert.notEqual(store.quietSnapshot(), first); assert.equal(store.quietSnapshot().terminals[0]!.activity?.state, 'quiet');
});
