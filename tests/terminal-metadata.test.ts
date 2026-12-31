import test from 'node:test';
import assert from 'node:assert/strict';
import { renameTerminal } from '../apps/host/terminal-metadata.ts';
import type { Catalog } from '../apps/host/storage.ts';

function fixture(): Catalog {
  return { version: 1, sessions: [{ id: 'session', workspaceId: 'workspace', name: 'Session', createdAt: 'today' }],
    terminals: [1, 2].map(i => ({ id: `terminal-${i}`, runtimeId: `runtime-${i}`, workspaceId: 'workspace', sessionId: 'session',
      name: 'Shell', profile: 'shell', state: 'running', createdAt: 'today' })),
    requests: { original: { terminalId: 'terminal-1', fingerprint: 'original request' } } };
}
test('rename saves only the display name while preserving runtime, session, other terminals and creation identities', () => {
  const original = fixture(); let saved: Catalog | undefined;
  const renamed = renameTerminal('terminal-1', 'workspace', 'runtime-1', '  Build shell  ', 'Shell', original, next => { saved = next; });
  assert.deepEqual(renamed, { ...original.terminals[0], name: 'Build shell' });
  assert.deepEqual(saved, { ...original, terminals: [renamed, original.terminals[1]] });
  assert.equal(original.terminals[0]!.name, 'Shell');
});
test('rename validates names and exact terminal ownership before saving', () => {
  const catalog = fixture(), save = () => { assert.fail('must not save'); };
  for (const [id, workspace, runtime] of [['missing', 'workspace', 'runtime-1'], ['terminal-1', 'other', 'runtime-1'], ['terminal-1', 'workspace', 'other']]) {
    assert.throws(() => renameTerminal(id!, workspace!, runtime, 'New', 'Shell', catalog, save), /identity/);
  }
  for (const name of [undefined, null, 42, '', '  ', 'a'.repeat(81), 'bad\nname']) {
    assert.throws(() => renameTerminal('terminal-1', 'workspace', 'runtime-1', name, 'Shell', catalog, save));
  }
});
test('rename rejects concurrent changes but permits retries after a lost successful response', () => {
  let catalog = fixture();
  renameTerminal('terminal-1', 'workspace', 'runtime-1', 'First name', 'Shell', catalog, next => { catalog = next; });
  const noSave = () => { assert.fail('must not save'); };
  assert.throws(() => renameTerminal('terminal-1', 'workspace', 'runtime-1', 'Second name', 'Shell', catalog, noSave), /renamed elsewhere/);
  assert.equal(renameTerminal('terminal-1', 'workspace', 'runtime-1', 'First name', 'Shell', catalog, noSave).name, 'First name');
});
test('rename cannot race terminal or workspace deletion', () => {
  const catalog = fixture(), noSave = () => { assert.fail('must not save'); };
  for (const phase of ['stopping', 'removing', 'deleted'] as const) {
    assert.throws(() => renameTerminal('terminal-1', 'workspace', 'runtime-1', 'New', 'Shell', { ...catalog,
      terminalDeletions: [{ terminalId: 'terminal-1', workspaceId: 'workspace', runtimeId: 'runtime-1', phase }],
    }, noSave), /Deletion/);
    assert.throws(() => renameTerminal('terminal-1', 'workspace', 'runtime-1', 'New', 'Shell', { ...catalog,
      workspaceDeletions: [{ workspaceId: 'workspace', phase }],
    }, noSave), /Deletion/);
  }
});
test('failed rename persistence preserves the current catalog for retry', () => {
  const catalog = fixture(), before = structuredClone(catalog);
  assert.throws(() => renameTerminal('terminal-1', 'workspace', 'runtime-1', 'New', 'Shell', catalog, () => { throw new Error('disk full'); }), /disk full/);
  assert.deepEqual(catalog, before);
});
