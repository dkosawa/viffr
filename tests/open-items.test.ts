import test from 'node:test';
import assert from 'node:assert/strict';
import { openItems, unavailableItem } from '../apps/web/src/workspaces/open-items.ts';
import { describeTerminalWindow, ownsTerminalWindow } from '../apps/web/src/sessions/terminal-windows.ts';
import { describeFileWindow, ownsFileWindow } from '../apps/web/src/files/file-windows.ts';
import { describeNoteWindow, noteWindowNoteId } from '../apps/web/src/notes/note-windows.ts';
import { describeRepositoryWindow } from '../apps/web/src/repos/repository-windows.ts';
import { parseRepositoryWindowId } from '../packages/repositories/index.ts';
import { raiseWindow } from '../packages/window-state/index.ts';
import type { WindowState } from '../packages/window-state/index.ts';
import { repositoryWindowId } from '../packages/repositories/index.ts';
import type { TerminalRecord } from '../packages/sessions/index.ts';

function window(id: string, resourceId = id): WindowState {
  return { id, resourceId, mode: 'floating', bounds: { x: 20, y: 30, width: 600, height: 400 }, floatingBounds: { x: 20, y: 30, width: 600, height: 400 } };
}
const terminals: TerminalRecord[] = ['open', 'closed'].map(id => ({ id, runtimeId: id, workspaceId: 'workspace', sessionId: 'session', name: `Shell ${id}`, profile: 'shell', state: 'running', createdAt: '' }));
const notes = [{ id: 'note', title: 'Design notes' }], repositories = [{ id: 'repo', name: 'Viffr', path: '/src/viffr' }], files = [{ id: 'demo', name: 'Welcome.md', path: '/demo/Welcome.md' }];
// The same composition the workspace desktop builds from the tool registry.
function resources(resourceId: string) {
  if (ownsTerminalWindow(resourceId)) return describeTerminalWindow(resourceId, terminals);
  if (noteWindowNoteId(resourceId) !== null) return describeNoteWindow(resourceId, notes);
  if (parseRepositoryWindowId(resourceId)) return describeRepositoryWindow(resourceId, repositories);
  if (ownsFileWindow(resourceId, files)) return describeFileWindow(resourceId, files);
  return unavailableItem(resourceId);
}

test('open items include every saved view in stacking order and exclude unopened resources', () => {
  const windows = [window('terminal', 'terminal:open'), window('note', 'note:note'), window('browser', 'file-browser'), window('repo', repositoryWindowId('repo', 'git-history')), window('demo')];
  const entries = openItems(windows, resources);
  assert.deepEqual(entries.map(item => item.id), ['demo', 'repo', 'browser', 'note', 'terminal']);
  assert.deepEqual(entries.map(item => item.kind), ['file', 'repository', 'browser', 'note', 'terminal']);
  assert.equal(entries.filter(item => item.front).length, 1);
  assert.equal(entries[0]!.front, true);
  assert.equal(entries.at(-1)!.title, 'Shell open');
  assert.equal(entries[3]!.title, 'Design notes');
  assert.match(entries[1]!.title, /Viffr/);
  assert.equal(windows[0]!.id, 'terminal');
});
test('file titles handle remote Windows paths and keep host paths as details', () => {
  const entries = openItems([window('one', 'host-file:/src/one/README.md'), window('two', 'host-file:C:\\src\\two\\README.md'), window('unix', 'host-file:/src/name\\part.md')], resources);
  assert.equal(entries[1]!.title, 'README.md');
  assert.match(entries[1]!.detail, /two/);
  assert.equal(entries[0]!.title, 'name\\part.md');
});
test('the front item is the top window that is not minimized', () => {
  const entries = openItems([window('back'), window('front'), { ...window('hidden'), minimized: true }], resources);
  assert.deepEqual(entries.filter(item => item.front).map(item => item.id), ['front']);
});
test('temporarily missing resources retain their window identities and remain selectable', () => {
  const entries = openItems([window('one', 'terminal:missing'), window('two', 'note:missing'), window('three', 'unknown')], resources);
  assert.equal(entries.length, 3);
  assert.equal(entries[2]!.id, 'one');
  assert.match(entries[2]!.detail, /unavailable/);
});
test('raising an obscured snapped window preserves every view and its geometry', () => {
  const first = { ...window('first'), mode: 'maximized' as const }, second = window('second');
  const windows = [first, second], before = structuredClone(windows);
  const raised = raiseWindow(windows, first.id);
  assert.deepEqual(raised, [second, first]);
  assert.equal(raised[1], first);
  assert.deepEqual(windows, before);
  assert.equal(raiseWindow(raised, first.id), raised);
  assert.equal(raiseWindow(raised, 'closed'), raised);
});
