import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { WorkspaceStateStore } from '../../apps/host/workspaces/store.ts';
import { workspaceRequest } from '../../apps/host/workspaces/routes.ts';
import { arrange, openWindow, resizeDivider, windowDividers } from '../../packages/window-state/index.ts';
const workspace = { id: 'project', name: 'Project', description: 'Existing work', hostId: 'browser-local', rootPath: '/keep/path', createdAt: '2026-10-15T00:00:00Z', template: 'empty' };
const windows = openWindow([], 'terminal:live', 'window-1', { width: 1200, height: 800 });
const migration = { importId: 'browser-one', workspaces: [workspace], layouts: [{ workspaceId: 'project', layout: { version: 1, revision: 5, windows } }] };
function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'workspace-state-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, store: new WorkspaceStateStore(root) };
}
test('resized snap proportions survive host persistence and reload without changing floating restore bounds', t => {
  const { root, store } = fixture(t); store.importBrowser(migration);
  const viewport = { width: 1201, height: 800 };
  const pair = [arrange(windows[0]!, 'left', viewport), arrange({ ...windows[0]!, id: 'second', resourceId: 'terminal:second' }, 'right', viewport)];
  const resized = resizeDivider(pair, windowDividers(pair)[0]!, 135, viewport);
  store.saveLayout('project', { revision: 5, windows: resized, operationId: 'resize-snap' });
  const restored = new WorkspaceStateStore(root).layout('project').windows;
  assert.deepEqual(restored, resized);
  assert.deepEqual(restored.map(window => arrange(window, window.mode, viewport)), resized);
  assert.deepEqual(arrange(restored[0]!, 'floating', viewport).bounds, windows[0]!.bounds);
});
test('browser import atomically preserves metadata, identities, order, layouts and receipts across host reloads', t => {
  const { root, store } = fixture(t);
  const result = store.importBrowser(migration);
  assert.equal(result.imported, 1); assert.deepEqual(result.workspaces, [workspace]);
  const fresh = new WorkspaceStateStore(root);
  assert.deepEqual(fresh.layout('project'), migration.layouts[0]!.layout);
  fresh.saveLayout('project', { revision: 5, windows: [], operationId: 'save-one' });
  assert.equal(fresh.importBrowser(migration).imported, 0);
  assert.deepEqual(fresh.layout('project').windows, []);
  assert.equal(fresh.list().hostId, result.hostId);
});
test('another browser adds missing workspaces but cannot replace host state or resurrect deletions', t => {
  const { store } = fixture(t); store.importBrowser(migration);
  store.saveLayout('project', { revision: 5, windows: [], operationId: 'save-one' });
  const result = store.importBrowser({ ...migration, importId: 'browser-two', workspaces: [{ ...workspace, name: 'Stale' }, { ...workspace, id: 'other' }] });
  assert.equal(result.retained, 1); assert.equal(result.imported, 1);
  assert.equal(store.list().workspaces[0]?.name, 'Project'); assert.deepEqual(store.layout('project').windows, []);
  store.reconcileDeleted(['project']);
  const stale = store.importBrowser({ ...migration, importId: 'browser-three' });
  assert.equal(stale.skipped, 1); assert.throws(() => store.layout('project'), /no longer exists/);
  assert.throws(() => store.saveLayout('project', { revision: 6, windows, operationId: 'stale-save' }), /no longer exists/);
});
test('separate browser writes use per-workspace revisions and acknowledged-write retries are idempotent', t => {
  const { root, store } = fixture(t); store.importBrowser(migration);
  const second = new WorkspaceStateStore(root);
  second.create({ id: 'other', name: 'Other', description: '' });
  const write = { revision: 5, windows: [], operationId: 'write-one' };
  const saved = store.saveLayout('project', write);
  assert.deepEqual(second.saveLayout('project', write), saved);
  assert.throws(() => second.saveLayout('project', { ...write, revision: 6, windows }), /reused/);
  assert.throws(() => second.saveLayout('project', { revision: 5, windows, operationId: 'write-two' }), error => (error as { status: number }).status === 409);
  second.saveLayout('other', { revision: 0, windows, operationId: 'write-three' });
  assert.equal(second.layout('other').revision, 1);
  assert.deepEqual(store.layout('project').windows, []);
});
test('catalog mutations preserve other clients creations and reject stale card reorder', t => {
  const { root, store } = fixture(t);
  const a = store.create({ id: 'a', name: 'A', description: '' });
  const other = new WorkspaceStateStore(root); other.create({ id: 'b', name: 'B', description: '' });
  assert.throws(() => store.move({ id: 'a', targetId: 'b', placement: 'after', revision: a.revision }), /another connection/);
  const current = store.list();
  assert.deepEqual(store.move({ id: 'a', targetId: 'b', placement: 'after', revision: current.revision }).workspaces.map(item => item.id), ['b', 'a']);
  assert.equal(store.create({ id: 'a', name: 'A', description: '' }).created.id, 'a');
  assert.throws(() => store.create({ id: 'new', name: ' a ', description: '' }), /already exists/);
});
test('invalid imports and corrupt host files are preserved without partial migration writes', t => {
  const { root, store } = fixture(t); store.list();
  const path = join(root, 'workspace-state.json'), before = readFileSync(path, 'utf8');
  assert.throws(() => store.importBrowser({ ...migration, layouts: [{ workspaceId: 'project', layout: { version: 1, revision: 5, windows: [{}] } }] }));
  assert.equal(readFileSync(path, 'utf8'), before);
  for (const raw of ['null', '{broken', '{"version":99}']) {
    writeFileSync(path, raw);
    assert.throws(() => store.importBrowser(migration), /preserved/);
    assert.throws(() => store.create({ id: 'new', name: 'New', description: '' }), /preserved/);
    assert.equal(readFileSync(path, 'utf8'), raw);
  }
});
test('workspace routes enforce methods, deletion guards, request limits and persist through a fresh store', async t => {
  const { root, store } = fixture(t);
  const call = (action: string, input?: unknown, method = input === undefined ? 'GET' : 'POST', unavailable: string[] = []) => {
    const request = Readable.from(input === undefined ? [] : [Buffer.from(JSON.stringify(input))]) as IncomingMessage; request.method = method;
    return workspaceRequest(request, new URL(`http://host/api/workspace-state/${action}`), store, unavailable);
  };
  await call('import', migration); assert.deepEqual(await call('layout?workspaceId=project'), migration.layouts[0]!.layout);
  await assert.rejects(call('layout?workspaceId=project', { revision: 5, windows: [], operationId: 'save' }, 'POST', ['project']), /deletion/);
  await assert.rejects(call('create', { id: 'deleting', name: 'Deleting', description: '' }, 'POST', ['deleting']), /deletion/);
  await assert.rejects(call('catalog', undefined, 'DELETE'), /method/);
  await assert.rejects(call('layout?workspaceId=..%2Fescape'), /Invalid/);
  await assert.rejects(call('create', { description: 'x'.repeat(2 * 1024 * 1024) }), /too large/);
  await call('layout?workspaceId=project', { revision: 5, windows: [], operationId: 'save' });
  assert.deepEqual(new WorkspaceStateStore(root).layout('project').windows, []);
});
test('workspace tool settings use revisions, survive reloads, are removed with their workspace and leave older fields intact', t => {
  const { root, store } = fixture(t); store.create({ id: 'a', name: 'A', description: '' });
  assert.deepEqual(store.tools('a'), { version: 1, revision: 0, tools: {} });
  const saved = store.saveTools('a', { revision: 0, tools: { terminals: { enabled: false } } });
  assert.equal(saved.revision, 1);
  assert.throws(() => store.saveTools('a', { revision: 0, tools: {} }), error => (error as { status: number }).status === 409);
  assert.throws(() => store.saveTools('a', { revision: 1, tools: { terminals: { enabled: 'no' } } }), /Invalid/);
  assert.throws(() => store.tools('missing'), /no longer exists/);
  const fresh = new WorkspaceStateStore(root);
  assert.deepEqual(fresh.tools('a').tools, { terminals: { enabled: false } });
  assert.equal(fresh.saveDefaultTools({ revision: 0, tools: { notes: { enabled: false } } }).revision, 1);
  assert.throws(() => fresh.saveDefaultTools({ revision: 0, tools: {} }), error => (error as { status: number }).status === 409);
  assert.deepEqual(new WorkspaceStateStore(root).defaultTools().tools, { notes: { enabled: false } });
  fresh.reconcileDeleted(['a']);
  const file = JSON.parse(readFileSync(join(root, 'workspace-state.json'), 'utf8'));
  assert.deepEqual(file.tools, []); assert.equal(file.version, 1);
  assert.deepEqual(file.defaultTools.tools, { notes: { enabled: false } });
});
test('settings left behind by an older host for a deleted workspace are dropped, not treated as corruption', t => {
  const { root, store } = fixture(t); store.create({ id: 'a', name: 'A', description: '' });
  const path = join(root, 'workspace-state.json'), file = JSON.parse(readFileSync(path, 'utf8'));
  file.tools = [{ workspaceId: 'gone', settings: { version: 1, revision: 3, tools: {} } }];
  writeFileSync(path, JSON.stringify(file));
  assert.equal(new WorkspaceStateStore(root).tools('a').revision, 0);
});
test('tool settings routes read and write through the workspace-state API', async t => {
  const { store } = fixture(t); store.create({ id: 'a', name: 'A', description: '' });
  const request = (method: string, input?: unknown) => {
    const request = Readable.from(input === undefined ? [] : [Buffer.from(JSON.stringify(input))]) as IncomingMessage; request.method = method; return request;
  };
  const url = (action: string) => new URL(`http://host/api/workspace-state/${action}`);
  assert.equal((await workspaceRequest(request('POST', { revision: 0, tools: { repos: { enabled: false } } }), url('tools?workspaceId=a'), store) as { revision: number }).revision, 1);
  assert.deepEqual(await workspaceRequest(request('GET'), url('tools?workspaceId=a'), store), { version: 1, revision: 1, tools: { repos: { enabled: false } } });
  await assert.rejects(workspaceRequest(request('POST', { revision: 1, tools: {} }), url('tools?workspaceId=a'), store, ['a']), /deletion/);
  assert.equal((await workspaceRequest(request('GET'), url('default-tools'), store) as { revision: number }).revision, 0);
});
test('sidebar sizes and order persist per workspace, preserve visibility settings, and reject stale or invalid writes', t => {
  const { root, store } = fixture(t);
  store.create({ id: 'a', name: 'A', description: '' }); store.create({ id: 'b', name: 'B', description: '' });
  store.saveTools('a', { revision: 0, tools: { shares: { enabled: false } } });
  store.saveSidebar('a', { revision: 1, change: { kind: 'resize', id: 'terminals', height: 320 } });
  store.saveSidebar('a', { revision: 2, change: { kind: 'move', id: 'files', targetId: 'terminals', placement: 'before', ids: ['terminals', 'files', 'shares'] } });
  const saved = new WorkspaceStateStore(root).tools('a');
  assert.deepEqual(saved.sidebar, { order: ['files', 'terminals', 'shares'], heights: { terminals: 320 } });
  assert.deepEqual(saved.tools, { shares: { enabled: false } });
  assert.equal(new WorkspaceStateStore(root).tools('b').sidebar, undefined);
  store.saveTools('a', { revision: 3, tools: { shares: { enabled: true } } });
  assert.deepEqual(store.tools('a').sidebar, saved.sidebar);
  const before = readFileSync(join(root, 'workspace-state.json'), 'utf8');
  assert.throws(() => store.saveSidebar('a', { revision: 2, change: { kind: 'resize', id: 'files', height: 200 } }), error => (error as { status: number }).status === 409);
  assert.throws(() => store.saveSidebar('a', { revision: 4, change: { kind: 'resize', id: 'files', height: -1 } }), /Invalid/);
  assert.equal(readFileSync(join(root, 'workspace-state.json'), 'utf8'), before);
  store.saveSidebar('a', { revision: 4, change: { kind: 'resize', id: 'terminals', height: null } });
  assert.deepEqual(store.tools('a').sidebar?.heights, {});
  store.reconcileDeleted(['a']);
  assert.throws(() => store.saveSidebar('a', { revision: 5, change: { kind: 'resize', id: 'files', height: 200 } }), /no longer exists/);
});
test('sidebar API enforces deletion guards and returns saved workspace settings', async t => {
  const { store } = fixture(t); store.create({ id: 'a', name: 'A', description: '' });
  const url = new URL('http://host/api/workspace-state/sidebar?workspaceId=a');
  const request = () => {
    const request = Readable.from([Buffer.from(JSON.stringify({ revision: 0, change: { kind: 'resize', id: 'files', height: 250 } }))]) as IncomingMessage;
    request.method = 'POST'; return request;
  };
  await assert.rejects(workspaceRequest(request(), url, store, ['a']), /deletion/);
  const saved = await workspaceRequest(request(), url, store);
  assert.deepEqual(saved, store.tools('a'));
  assert.equal(store.tools('a').sidebar?.heights.files, 250);
  const moved = store.saveSidebar('a', { revision: 1, change: { kind: 'move', id: 'item:terminal:second', targetId: 'files', placement: 'before', ids: ['files', 'item:terminal:first', 'item:terminal:second'] } });
  assert.deepEqual(store.tools('a'), moved);
  assert.deepEqual(moved.sidebar?.order, ['item:terminal:second', 'files', 'item:terminal:first']);
});

test('AppHub view and selected tab survive reload per workspace alongside sizes, order and visibility', t => {
  const { root, store } = fixture(t);
  store.create({ id: 'a', name: 'A', description: '' }); store.create({ id: 'b', name: 'B', description: '' });
  store.saveSidebar('a', { revision: 0, change: { kind: 'resize', id: 'custom-design', height: 320 } });
  store.saveSidebar('a', { revision: 1, change: { kind: 'view', view: 'tabs' } });
  store.saveSidebar('a', { revision: 2, change: { kind: 'select', id: 'custom-design' } });
  store.saveTools('a', { revision: 3, tools: { files: { enabled: false } } });
  const fresh = new WorkspaceStateStore(root);
  assert.deepEqual(fresh.tools('a').sidebar, { order: [], heights: { 'custom-design': 320 }, view: 'tabs', activeHub: 'custom-design' });
  assert.equal(fresh.tools('b').sidebar, undefined);
  assert.throws(() => fresh.saveSidebar('a', { revision: 2, change: { kind: 'select', id: 'files' } }), /another connection/);
  assert.throws(() => fresh.saveSidebar('a', { revision: 4, change: { kind: 'view', view: 'invalid' } }), /Invalid/);
  assert.equal(fresh.tools('a').revision, 4);
  const stacked = fresh.saveSidebar('a', { revision: 4, change: { kind: 'view', view: 'stacked' } });
  assert.equal(stacked.sidebar?.heights['custom-design'], 320);
  assert.equal(stacked.sidebar?.activeHub, 'custom-design');
});

test('per-AppHub presentations persist independently through reload, selection, resizing and visibility writes', t => {
  const { root, store } = fixture(t);
  store.create({ id: 'a', name: 'A', description: '' }); store.create({ id: 'b', name: 'B', description: '' });
  store.saveSidebar('a', { revision: 0, change: { kind: 'hub-view', id: 'terminals', view: 'tabs' } });
  store.saveSidebar('a', { revision: 1, change: { kind: 'hub-view', id: 'files', view: 'stacked' } });
  store.saveSidebar('a', { revision: 2, change: { kind: 'select', id: 'main' } });
  store.saveSidebar('a', { revision: 3, change: { kind: 'resize', id: 'files', height: 280 } });
  store.saveTools('a', { revision: 4, tools: { terminals: { enabled: false } } });
  const fresh = new WorkspaceStateStore(root);
  assert.deepEqual(fresh.tools('a').sidebar, { order: [], heights: { files: 280 }, views: { terminals: 'tabs', files: 'stacked' }, activeHub: 'main' });
  assert.equal(fresh.tools('b').sidebar, undefined);
  assert.throws(() => fresh.saveSidebar('a', { revision: 0, change: { kind: 'hub-view', id: 'files', view: 'tabs' } }), /another connection/);
  assert.throws(() => fresh.saveSidebar('a', { revision: 5, change: { kind: 'hub-view', id: 'files', view: 'invalid' } }), /Invalid/);
  assert.equal(fresh.tools('a').revision, 5);
});

test('one AppHub mode write persists atomically without changing app windows or sidebar arrangement', t => {
  const { root, store } = fixture(t); store.importBrowser(migration);
  store.saveSidebar('project', { revision: 0, change: { kind: 'resize', id: 'terminals', height: 320 } });
  const layout = store.layout('project'), sidebar = store.tools('project').sidebar;
  let revision = 1;
  for (const mode of ['tabs', 'ungrouped', 'stacked']) {
    const saved = store.saveTools('project', { revision, tools: { terminals: { mode } } });
    assert.deepEqual(new WorkspaceStateStore(root).tools('project'), saved);
    assert.deepEqual(saved.sidebar, sidebar);
    assert.deepEqual(store.layout('project'), layout);
    assert.equal(saved.revision, ++revision);
  }
  assert.throws(() => store.saveTools('project', { revision: 0, tools: { terminals: { mode: 'tabs' } } }), /another connection/);
  assert.throws(() => store.saveTools('project', { revision, tools: { terminals: { mode: 'tabs', enabled: false } } }), /Invalid/);
  assert.equal(store.tools('project').revision, revision);
  const defaults = store.saveDefaultTools({ revision: 0, tools: { terminals: { mode: 'tabs' }, files: { mode: 'ungrouped' } } });
  assert.deepEqual(new WorkspaceStateStore(root).defaultTools(), defaults);
});

const themePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZkAAAAASUVORK5CYII=';
test('card themes persist separately from catalog, preserve layouts, reject stale writes and clean up unreferenced images', t => {
  const { root, store } = fixture(t); store.importBrowser(migration);
  store.create({ id: 'second', name: 'Second', description: '' });
  const theme = store.saveTheme('project', { revision: 0, src: themePng });
  assert.equal(theme.opacity, 21); assert.equal(theme.revision, 1);
  const fresh = new WorkspaceStateStore(root);
  assert.deepEqual(fresh.list().workspaces[0]!.theme, theme);
  assert.deepEqual(fresh.themeImage('project', theme.imageId!), { src: themePng });
  assert.ok(!readFileSync(join(root, 'workspace-state.json'), 'utf8').includes('base64'));
  assert.deepEqual(fresh.layout('project'), migration.layouts[0]!.layout);
  assert.throws(() => fresh.saveTheme('project', { revision: 0, src: null }), error => (error as { status: number }).status === 409);
  assert.throws(() => fresh.themeImage('second', theme.imageId!), /not found/);
  assert.throws(() => fresh.themeImage('project', '../workspace-state'), /not found/);
  // Shared content remains available while another workspace references it.
  fresh.saveTheme('second', { revision: 0, src: themePng, opacity: 25 });
  const removed = fresh.saveTheme('project', { revision: 1, src: null });
  assert.equal(removed.revision, 2); assert.equal(removed.imageId, undefined);
  assert.deepEqual(fresh.themeImage('second', theme.imageId!), { src: themePng });
  fresh.reconcileDeleted(['second']);
  assert.throws(() => readFileSync(join(root, 'workspace-themes', `${theme.imageId}.json`)), /ENOENT/);
  assert.throws(() => fresh.saveTheme('second', { revision: 1, src: themePng }), /no longer exists/);
  assert.equal(new WorkspaceStateStore(root).list().workspaces[0]!.theme?.revision, 2);
});

test('theme API validates image bytes, limits, opacity, ownership and deletion before committing', async t => {
  const { store } = fixture(t); store.create({ id: 'a', name: 'A', description: '' });
  const url = new URL('http://host/api/workspace-state/theme?workspaceId=a');
  const request = (input: unknown, method = 'POST') => {
    const message = Readable.from([Buffer.from(JSON.stringify(input))]) as IncomingMessage;
    message.method = method; return message;
  };
  const before = store.list();
  for (const input of [
    { src: 'https://example.com/food.png' }, { src: 'data:image/svg+xml;base64,PHN2Zy8+' },
    { src: 'data:image/png;base64,aGVsbG8=' }, { src: themePng.replace('image/png', 'image/jpeg') },
    { src: `data:image/png;base64,${'A'.repeat(2_800_000)}` }, { src: themePng, opacity: 99 },
    { src: themePng, opacity: 0 }, { src: themePng, opacity: 14.5 }, {},
  ]) await assert.rejects(workspaceRequest(request({ revision: 0, ...input }), url, store));
  await assert.rejects(workspaceRequest(request({ revision: 0, src: themePng }), url, store, ['a']), /deletion/);
  assert.deepEqual(store.list(), before);
  const saved = await workspaceRequest(request({ revision: 0, src: themePng, opacity: 18 }), url, store);
  assert.deepEqual(saved, store.list().workspaces[0]!.theme);
  const imageUrl = new URL(`http://host/api/workspace-state/theme-image?workspaceId=a&imageId=${store.list().workspaces[0]!.theme!.imageId}`);
  assert.deepEqual(await workspaceRequest(request({}, 'GET'), imageUrl, store), { src: themePng });
});
