import test from 'node:test';
import assert from 'node:assert/strict';
import { LayoutController } from '../apps/web/src/workspaces/layout-controller.ts';
import { openWindow } from '../packages/window-state/index.ts';
import type { SavedLayout } from '../packages/window-state/index.ts';
const windows = openWindow([], 'terminal:live', 'view', { width: 1200, height: 800 });
const empty: SavedLayout = { version: 1, revision: 0, windows: [] };
function gate<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
test('layout controller serializes rapid edits and keeps saving after the desktop unsubscribes', async () => {
  const first = gate<SavedLayout>();
  const calls: { windows: typeof windows; revision: number }[] = [];
  const controller = new LayoutController({ load: async () => empty, save: async (windows, revision) => {
    calls.push({ windows, revision });
    return calls.length === 1 ? first.promise : { version: 1, revision: revision + 1, windows };
  } }, () => 'operation');
  const unsubscribe = controller.subscribe(() => {});
  await controller.load(); controller.update(windows);
  const saving = controller.flush();
  controller.update([]); unsubscribe();
  first.resolve({ version: 1, revision: 1, windows }); await saving;
  assert.deepEqual(calls.map(item => item.revision), [0, 1]);
  assert.deepEqual(calls[1]?.windows, []);
  assert.equal(controller.snapshot().pending, false);
});
test('lost acknowledgments retry the exact operation before saving newer queued edits', async () => {
  let fail = true; const calls: unknown[] = []; let id = 0;
  const controller = new LayoutController({ load: async () => empty, save: async (windows, revision, operationId) => {
    calls.push({ windows, revision, operationId });
    if (fail) throw new Error('Connection lost');
    return { version: 1, revision: revision + 1, windows };
  } }, () => `operation-${++id}`);
  await controller.load(); controller.update(windows); await controller.flush();
  assert.equal(controller.snapshot().pending, true);
  assert.match(controller.snapshot().error!, /Connection lost/);
  controller.update([]); fail = false; await controller.flush();
  assert.deepEqual(calls[0], calls[1]); assert.equal(calls.length, 3);
  assert.equal(controller.snapshot().pending, false);
});
test('a conflict retains local windows and requires explicit reload; failed reload preserves them', async () => {
  let offline = false;
  const controller = new LayoutController({ load: async () => { if (offline) throw new Error('offline'); return empty; },
    save: async () => { throw Object.assign(new Error('Changed elsewhere'), { status: 409 }); } }, () => 'operation');
  await controller.load(); controller.update(windows); await controller.flush();
  assert.equal(controller.snapshot().conflict, true);
  await controller.load(); assert.deepEqual(controller.snapshot().windows, windows);
  offline = true; await controller.reload(); assert.deepEqual(controller.snapshot().windows, windows);
  assert.equal(controller.snapshot().pending, true);
  offline = false; await controller.reload();
  assert.deepEqual(controller.snapshot().windows, []); assert.equal(controller.snapshot().pending, false);
});
test('load failure blocks empty-layout writes and can be retried', async () => {
  let fail = true, writes = 0;
  const controller = new LayoutController({ load: async () => { if (fail) throw new Error('offline'); return { ...empty, revision: 3, windows }; },
    save: async () => { writes++; return empty; } }, () => 'operation');
  await controller.load(); controller.update([]); await controller.flush(); assert.equal(writes, 0);
  fail = false; await controller.load(); assert.deepEqual(controller.snapshot().windows, windows);
});
test('cached desktops stay ready during refresh and a delayed response cannot undo a new arrangement', async () => {
  const delayed = gate<SavedLayout>(); let loads = 0;
  const controller = new LayoutController({ load: async () => ++loads === 1 ? { ...empty, windows } : delayed.promise,
    save: async (windows, revision) => ({ version: 1, revision: revision + 1, windows }) }, () => 'operation');
  await controller.load(); const refreshing = controller.load();
  assert.equal(controller.snapshot().ready, true);
  assert.equal(controller.snapshot().windows, windows);
  const moved = windows.map(window => ({ ...window, bounds: { ...window.bounds, x: 90 } }));
  controller.update(moved); await controller.flush();
  delayed.resolve({ ...empty, windows }); await refreshing;
  assert.equal(controller.snapshot().windows, moved);
  assert.equal(controller.snapshot().pending, false);
});
test('a rejected invalid layout can be corrected and saved with a new operation', async () => {
  const calls: string[] = [];
  let id = 0;
  const controller = new LayoutController({ load: async () => empty, save: async (windows, revision, operationId) => {
    calls.push(operationId);
    if (calls.length === 1) throw Object.assign(new Error('Invalid layout'), { status: 400 });
    return { version: 1, revision: revision + 1, windows };
  } }, () => `operation-${++id}`);
  await controller.load(); controller.update(windows); await controller.flush();
  controller.update([]); await controller.flush();
  assert.deepEqual(calls, ['operation-1', 'operation-2']); assert.equal(controller.snapshot().pending, false);
});

test('background refresh adopts MCP layouts, keeps unchanged window references and preserves pending user edits', async () => {
  let saved: SavedLayout = empty;
  const controller = new LayoutController({ load: async () => structuredClone(saved), save: async (windows, revision) => ({ version: 1, revision: revision + 1, windows }) }, () => 'op');
  await controller.load();
  saved = { version: 1, revision: 1, windows };
  await controller.load(); assert.deepEqual(controller.snapshot().windows, windows);
  const previous = controller.snapshot().windows;
  await controller.load(); assert.equal(controller.snapshot().windows, previous);
  controller.update([]);
  saved = { ...saved, revision: 2 };
  await controller.load(); assert.deepEqual(controller.snapshot().windows, []);
  await controller.flush();
});
