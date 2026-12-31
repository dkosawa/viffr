import test from 'node:test';
import assert from 'node:assert/strict';
import { frequentApps, parseLaunchHistory, recordAppLaunch, readLaunchHistory, LAUNCH_HISTORY_CHANGED } from '../apps/web/src/apps/launch-history.ts';
import { appFileWindowId, describeFileWindow, fileWindowApp, hostFilePath, hostFileWindowId } from '../apps/web/src/files/file-windows.ts';

test('launcher ranks by frequency, then recency, with deterministic discovery for unused apps', () => {
  const apps = [{ id: 'text', title: 'Text' }, { id: 'terminal', title: 'Terminal' }, { id: 'hex', title: 'Hex' }, { id: 'note', title: 'Note' }];
  const history = { text: { count: 8, last: 1 }, terminal: { count: 2, last: 20 }, hex: { count: 2, last: 10 }, removed: { count: 99, last: 99 } };
  assert.deepEqual(frequentApps(apps, history).map(app => app.id), ['text', 'terminal', 'hex', 'note']);
  assert.deepEqual(frequentApps(apps, {}).map(app => app.id), ['hex', 'note', 'terminal', 'text']);
  assert.equal(apps[0]!.id, 'text');
});

test('malformed launch history cannot poison ordering or prevent opening the launcher', () => {
  for (const raw of [null, '', '{', 'null', '[]', '3', 'true']) assert.deepEqual(parseLaunchHistory(raw), {});
  assert.deepEqual(parseLaunchHistory(JSON.stringify({
    text: { count: 3, last: 100 }, hex: { count: -1, last: 2 }, terminal: { count: 0.5, last: 1 },
    note: null, files: { count: 1, last: '2' }, markdown: { count: 1, last: -3 }, 'bad id': { count: 1, last: 2 },
  })), { text: { count: 3, last: 100 } });
});

test('launches persist across readers, notify other workspaces, and survive unavailable storage', () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const target = new EventTarget(); let notifications = 0, raw = '{}', fail = false;
  target.addEventListener(LAUNCH_HISTORY_CHANGED, () => notifications++);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: target });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem() { if (fail) throw new Error('Unavailable'); return raw; },
    setItem(_key: string, value: string) { if (fail) throw new Error('Quota'); raw = value; },
  } });
  try {
    recordAppLaunch('text'); recordAppLaunch('text'); recordAppLaunch('terminal');
    assert.equal(JSON.parse(raw).text.count, 2);
    assert.equal(readLaunchHistory().history.terminal?.count, 1);
    fail = true; recordAppLaunch('text');
    assert.equal(readLaunchHistory().history.text?.count, 3);
    assert.equal(readLaunchHistory().unsaved, true);
    fail = false; recordAppLaunch('terminal');
    assert.equal(readLaunchHistory().unsaved, false);
    assert.equal(JSON.parse(raw).text.count, 3);
    assert.equal(JSON.parse(raw).terminal.count, 2);
    assert.equal(notifications, 5);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else Reflect.deleteProperty(globalThis, 'window');
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage); else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('explicit file app survives saved layouts and preserves remote paths without changing ordinary IDs', () => {
  for (const path of ['/workspace/README.md', '/space and :colon/a\\b.txt', 'C:\\work\\README.md', '\\\\server\\share\\README.md']) {
    const resourceId = appFileWindowId('hex', path);
    assert.equal(fileWindowApp(resourceId), 'hex');
    assert.equal(hostFilePath(resourceId), path);
    assert.equal(describeFileWindow(resourceId, []).detail, path);
    assert.equal(hostFilePath(hostFileWindowId(path)), path);
    assert.equal(fileWindowApp(hostFileWindowId(path)), null);
  }
  assert.equal(hostFilePath('terminal:one'), null);
  assert.equal(fileWindowApp('app-file:bad id:path'), null);
});
