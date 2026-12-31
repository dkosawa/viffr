import test from 'node:test';
import assert from 'node:assert/strict';
import { forgetHistoryItem, isFileHistoryItem, ITEM_HISTORY_CHANGED, itemHistoryKey, MAX_HISTORY_ITEMS, parseItemHistory, readItemHistory, recordItemLaunch } from '../apps/web/src/apps/item-history.ts';
import { frequentApps } from '../apps/web/src/apps/launch-history.ts';
import { appFileWindowId, hostFilePath, hostFileWindowId } from '../apps/web/src/files/file-windows.ts';

test('frequently opened requires both a file association and a reopenable resource', () => {
  const editor = { opensFiles: true, windows: { history: { accepts: (id: string) => hostFilePath(id) !== null } } };
  for (const id of [hostFileWindowId('/notes/readme.md'), hostFileWindowId('C:\\Work\\readme.md'), appFileWindowId('hex', '\\\\server\\share\\data.bin')]) {
    assert.equal(isFileHistoryItem(editor, id), true, id);
  }
  for (const id of ['untitled:document', 'file-browser', 'viff-start', 'web-apps']) {
    assert.equal(isFileHistoryItem(editor, id), false, id);
  }
  assert.equal(isFileHistoryItem({ opensFiles: true }, 'host-file:/notes/readme.md'), false);
  assert.equal(isFileHistoryItem(undefined, 'host-file:/notes/readme.md'), false);
});

test('legacy terminal and repository shortcuts cannot displace saved files in frequent items', () => {
  const accepts = () => true;
  const fileApp = { opensFiles: true, windows: { history: { accepts } } };
  const toolApp = { windows: { history: { accepts } } };
  const items = [
    { id: 'terminal:one', title: 'Shell', app: toolApp, count: 100 },
    { id: 'repo-tool:one:git-history', title: 'Git history', app: toolApp, count: 50 },
    { id: 'host-file:/readme.md', title: 'Readme', app: fileApp, count: 2 },
    { id: 'note:one', title: 'Notes', app: fileApp, count: 3 },
    { id: 'viff:/tasks.viff', title: 'Tasks', app: fileApp, count: 4 },
    { id: 'web-app:/recipes.vapp', title: 'Recipes', app: fileApp, count: 5 },
  ];
  const history = parseItemHistory(JSON.stringify(Object.fromEntries(items.map(item => [item.id, { count: item.count, last: 1 }]))));
  const ranked = frequentApps(items.filter(item => isFileHistoryItem(item.app, item.id)), history);
  assert.deepEqual(ranked.map(item => item.title), ['Recipes', 'Tasks', 'Notes', 'Readme']);
});

test('item history preserves opaque paths and rejects malformed counters', () => {
  const paths = ['host-file:C:\\Work\\Readme.md', 'host-file:C:\\work\\readme.md', 'host-file:\\\\server\\share\\notes.md', 'host-file:/tmp/日本語\nnotes.md', 'app-file:hex:/tmp/readme.md'];
  const input = Object.fromEntries(paths.map(id => [id, { count: 2, last: 10 }]));
  assert.deepEqual(parseItemHistory(JSON.stringify(input)), input);
  for (const raw of [null, '{', '[]', 'null', '2']) assert.deepEqual(parseItemHistory(raw), {});
  assert.deepEqual(parseItemHistory(JSON.stringify({
    'host-file:good': { count: 1, last: 0 }, 'terminal:bad': { count: -1, last: 2 }, 'note:bad': null,
    'host-file:bad': { count: 2, last: 'now' }, text: { count: 3, last: 2 }, ['host-file:' + 'x'.repeat(1024)]: { count: 1, last: 2 },
  })), { 'host-file:good': { count: 1, last: 0 } });
});

test('bounded history evicts old items but ranks retained resources by actual use', () => {
  const entries = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`host-file:/file-${i}`, { count: i === 60 ? 100 : 1, last: i }]));
  const history = parseItemHistory(JSON.stringify(entries));
  assert.equal(Object.keys(history).length, MAX_HISTORY_ITEMS);
  assert.equal(history['host-file:/file-49'], undefined);
  const ranked = frequentApps(Object.keys(history).map(id => ({ id, title: id })), history);
  assert.equal(ranked[0]?.id, 'host-file:/file-60');
  assert.equal(ranked[1]?.id, 'host-file:/file-149');
});

test('item history is isolated by host and workspace, persists counts, and removes only the chosen shortcut', () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Map<string, string>(), events: string[] = [];
  const target = new EventTarget(); let fail = false;
  target.addEventListener(ITEM_HISTORY_CHANGED, event => events.push((event as CustomEvent<string>).detail));
  Object.defineProperty(globalThis, 'window', { configurable: true, value: target });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem(key: string) { if (fail) throw new Error('Unavailable'); return storage.get(key) ?? null; },
    setItem(key: string, value: string) { if (fail) throw new Error('Quota'); storage.set(key, value); },
  } });
  try {
    const a = itemHistoryKey('host-a', 'same'), b = itemHistoryKey('host-b', 'same'), c = itemHistoryKey('host-a', 'other');
    assert.equal(new Set([a, b, c]).size, 3);
    assert.notEqual(itemHistoryKey('a:b', 'c'), itemHistoryKey('a', 'b:c'));
    recordItemLaunch(a, 'host-file:/README.md'); recordItemLaunch(a, 'host-file:/README.md');
    recordItemLaunch(b, 'host-file:/README.md'); recordItemLaunch(a, 'terminal:one');
    assert.equal(readItemHistory(a).history['host-file:/README.md']?.count, 2);
    assert.equal(readItemHistory(b).history['host-file:/README.md']?.count, 1);
    assert.deepEqual(readItemHistory(c).history, {});
    forgetHistoryItem(a, 'host-file:/README.md');
    assert.deepEqual(Object.keys(readItemHistory(a).history), ['terminal:one']);
    assert.equal(readItemHistory(b).history['host-file:/README.md']?.count, 1);
    fail = true; recordItemLaunch(a, 'note:one');
    assert.equal(readItemHistory(a).history['note:one']?.count, 1);
    assert.equal(readItemHistory(a).unsaved, true);
    fail = false; recordItemLaunch(a, 'note:one');
    assert.equal(readItemHistory(a).unsaved, false);
    assert.equal(JSON.parse(storage.get(a)!)['note:one'].count, 2);
    assert.equal(events.length, 7);
    assert.equal(events[2], b);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage); else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
