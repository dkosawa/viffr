import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultWorkspaceToolSettings, parseWorkspaceToolSettings, parseWorkspaceToolStates, emptySidebarLayout, parseSidebarLayout, sidebarOrder, changeSidebar, sidebarItemId, MAX_SIDEBAR_ITEMS } from '../packages/workspace-tools/index.ts';

test('tool states keep unknown plugin IDs but reject malformed entries', () => {
  assert.deepEqual(parseWorkspaceToolStates({ 'future-tool': { enabled: false } }), { 'future-tool': { enabled: false } });
  for (const value of [null, [], { Notes: { enabled: true } }, { notes: { enabled: 'yes' } }, { notes: { enabled: true, extra: 1 } }, { notes: null }])
    assert.throws(() => parseWorkspaceToolStates(value), /Invalid workspace tool/);
  assert.throws(() => parseWorkspaceToolStates(Object.fromEntries(Array.from({ length: 65 }, (_, index) => [`tool-${index}`, { enabled: true }]))), /Too many/);
  assert.throws(() => parseWorkspaceToolSettings({ version: 2, revision: 0, tools: {} }), /Invalid/);
  assert.throws(() => parseWorkspaceToolSettings({ version: 1, revision: -1, tools: {} }), /Invalid/);
});
test('sidebar ordering retains hidden hubs and plugin blocks while appending new sections', () => {
  const layout = { order: ['terminals', 'hidden-hub', 'files'], heights: { terminals: 300, 'hidden-hub': 150 } };
  const ids = ['terminals', 'files', 'repos', 'app-editor'];
  assert.deepEqual(sidebarOrder(ids, layout), ids);
  const moved = changeSidebar(layout, { kind: 'move', id: 'app-editor', targetId: 'files', placement: 'before', ids });
  assert.deepEqual(sidebarOrder(ids, moved), ['terminals', 'app-editor', 'files', 'repos']);
  assert.deepEqual(sidebarOrder([...ids, 'hidden-hub'], moved), ['terminals', 'hidden-hub', 'app-editor', 'files', 'repos']);
  assert.deepEqual(moved.heights, layout.heights);
  assert.deepEqual(changeSidebar(moved, { kind: 'resize', id: 'terminals', height: null }).heights, { 'hidden-hub': 150 });
  assert.equal(layout.heights.terminals, 300);
});
test('sidebar settings validate sizes, unique identities and move targets before persistence', () => {
  for (const height of [0, 95, 4001, 100.5, NaN, Infinity, '200']) {
    assert.throws(() => parseSidebarLayout({ order: [], heights: { files: height } }), /Invalid/);
  }
  for (const order of [['files', 'files'], ['../files'], Array.from({ length: MAX_SIDEBAR_ITEMS + 1 }, (_, i) => `hub-${i}`)]) {
    assert.throws(() => parseSidebarLayout({ order, heights: {} }), /Invalid/);
  }
  assert.throws(() => changeSidebar(emptySidebarLayout(), { kind: 'move', id: 'files', targetId: 'missing', placement: 'before', ids: ['files'] }), /unavailable/);
  const sidebar = { order: ['files', 'terminals'], heights: { files: 240 } };
  assert.deepEqual(parseWorkspaceToolSettings({ ...defaultWorkspaceToolSettings(), sidebar }).sidebar, sidebar);
  assert.deepEqual(parseWorkspaceToolSettings(defaultWorkspaceToolSettings()), defaultWorkspaceToolSettings());
});
test('individual sidebar resources retain distinct identities and independent positions among hubs', () => {
  const first = sidebarItemId('terminal:one'), second = sidebarItemId('terminal:two');
  const file = sidebarItemId('host-file:C:\\Work\\notes 📝.md');
  const ids = ['files', first, second, file];
  const moved = changeSidebar(emptySidebarLayout(), { kind: 'move', id: second, targetId: 'files', placement: 'before', ids });
  assert.deepEqual(sidebarOrder(ids, moved), [second, 'files', first, file]);
  assert.deepEqual(parseWorkspaceToolSettings({ ...defaultWorkspaceToolSettings(), sidebar: moved }).sidebar, moved);
  assert.notEqual(sidebarItemId('terminal:a-b'), sidebarItemId('terminal:a:b'));
  const unusualPath = sidebarItemId('host-file:/tmp/new\nline.md');
  assert.deepEqual(parseSidebarLayout({ order: [unusualPath], heights: {} }).order, [unusualPath]);
  for (const id of ['', 'x'.repeat(1025)]) assert.throws(() => sidebarItemId(id), /Invalid/);
});

test('AppHub views and tabs from older clients stay readable and validated', () => {
  const original = { order: ['files', 'custom-design'], heights: { files: 240 } };
  const tabbed = changeSidebar(changeSidebar(original, { kind: 'hub-view', id: 'files', view: 'tabs' }), { kind: 'select', id: 'custom-design' });
  assert.deepEqual(tabbed, { ...original, views: { files: 'tabs' }, activeHub: 'custom-design' });
  assert.deepEqual(changeSidebar(tabbed, { kind: 'resize', id: 'files', height: 360 }), { ...tabbed, heights: { files: 360 } });
  for (const bad of [{ view: 'invalid' }, { activeHub: '../bad' }, { views: null }, { views: { files: 'invalid' } }])
    assert.throws(() => parseSidebarLayout({ ...original, ...bad }), /Invalid/);
  assert.deepEqual(parseWorkspaceToolStates({ terminals: { mode: 'tabs' }, files: { enabled: false } }), { terminals: { mode: 'tabs' }, files: { enabled: false } });
  for (const state of [{ mode: 'off' }, { mode: null }, { mode: 'tabs', enabled: true }, { mode: 'stacked', extra: 1 }])
    assert.throws(() => parseWorkspaceToolStates({ terminals: state }), /Invalid/);
});
