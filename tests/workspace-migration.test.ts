import test from 'node:test';
import assert from 'node:assert/strict';
import { browserImport } from '../packages/workspace-state/index.ts';
import { WORKSPACE_STORAGE_KEY } from '../packages/workspaces/index.ts';
import { layoutKey, openWindow } from '../packages/window-state/index.ts';
const workspace = { id: 'project', name: 'Project', description: 'Keep this', hostId: 'browser-local', rootPath: '/existing/project', createdAt: '2026-10-15T00:00:00Z', template: 'empty' };
test('legacy migration snapshots catalog order and window identities without altering the browser backup', () => {
  const layout = { version: 1, revision: 12, windows: openWindow([], 'terminal:live', 'window-1', { width: 1200, height: 800 }) };
  const values = new Map([[WORKSPACE_STORAGE_KEY, JSON.stringify({ version: 1, workspaces: [workspace] })], [layoutKey('browser-local', 'project'), JSON.stringify(layout)]]);
  const before = [...values];
  const result = browserImport(key => values.get(key) ?? null, 'browser-one');
  assert.deepEqual(result, { importId: 'browser-one', workspaces: [workspace], layouts: [{ workspaceId: 'project', layout }] });
  assert.deepEqual([...values], before);
});
test('new browsers start empty, explicit empty catalogs stay empty, and the implicit demo migrates only when used', () => {
  assert.equal(browserImport(() => null, 'browser'), null);
  assert.deepEqual(browserImport(key => key === WORKSPACE_STORAGE_KEY ? '{"version":1,"workspaces":[]}' : null, 'browser')?.workspaces, []);
  const saved = JSON.stringify({ version: 1, revision: 1, windows: [] });
  assert.equal(browserImport(key => key === layoutKey('browser-local', 'getting-started') ? saved : null, 'browser')?.workspaces[0]?.id, 'getting-started');
});
test('corrupt legacy catalog or layout aborts the import snapshot instead of substituting empty data', () => {
  assert.throws(() => browserImport(() => '{broken', 'browser'), /preserved/);
  assert.throws(() => browserImport(key => key === WORKSPACE_STORAGE_KEY ? JSON.stringify({ version: 1, workspaces: [workspace] }) : '{broken', 'browser'), /preserved/);
});
