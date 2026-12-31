import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Catalog } from '../apps/host/storage.ts';
import { killTerminal } from '../apps/host/terminal-deletion.ts';

function fixture(t: TestContext) {
  const dataRoot = mkdtempSync(join(tmpdir(), 'viffr-kill-'));
  t.after(() => rmSync(dataRoot, { recursive: true, force: true }));
  const runtime = join(dataRoot, 'runtimes', 'runtime-1'); mkdirSync(runtime, { recursive: true });
  const other = join(dataRoot, 'runtimes', 'runtime-2'); mkdirSync(other);
  writeFileSync(join(runtime, 'last-prompt.json'), 'remove');
  const workspace = join(dataRoot, 'project'); mkdirSync(workspace); writeFileSync(join(workspace, 'keep.txt'), 'work');
  let catalog: Catalog = { version: 1,
    sessions: [{ id: 'session', workspaceId: 'workspace', name: 'Session', createdAt: 'today' }],
    terminals: [1, 2].map(i => ({ id: `terminal-${i}`, runtimeId: `runtime-${i}`, workspaceId: 'workspace', sessionId: 'session', name: 'Shell', profile: 'shell', createdAt: 'today', state: 'running' })),
    requests: { request: { terminalId: 'terminal-1', fingerprint: 'original-create' } },
  };
  const dependencies = { dataRoot, save: (next: Catalog) => { catalog = next; } };
  const kill = (prepareStop: (id: string) => () => Promise<void>) => killTerminal('terminal-1', 'workspace', 'runtime-1', 'terminal-1', catalog, { ...dependencies, prepareStop });
  return { dependencies, catalog: () => catalog, kill, runtime, other, workspace };
}

test('Kill stops only its runtime, removes output and entry, and retains workspace files and other terminals', async t => {
  const f = fixture(t);
  await f.kill(id => { assert.equal(id, 'runtime-1'); return async () => {
    assert.equal(f.catalog().terminalDeletions?.[0]?.phase, 'stopping');
    assert.ok(existsSync(f.runtime)); assert.equal(f.catalog().terminals.length, 2);
  }; });
  assert.ok(!existsSync(f.runtime)); assert.ok(existsSync(f.other));
  assert.equal(readFileSync(join(f.workspace, 'keep.txt'), 'utf8'), 'work');
  assert.deepEqual(f.catalog().terminals.map(t => t.id), ['terminal-2']);
  assert.equal(f.catalog().sessions.length, 1);
  assert.equal(f.catalog().requests.request?.terminalId, 'terminal-1');
  assert.equal(f.catalog().terminalDeletions?.[0]?.phase, 'deleted');
  await f.kill(() => { throw new Error('Completed kill must not run cleanup again'); });
});

test('Kill requires matching confirmation, workspace and runtime before stopping anything', async t => {
  const f = fixture(t); const dependencies = { ...f.dependencies, prepareStop: () => { throw new Error('must not stop'); } };
  for (const [workspace, runtime, confirmation] of [['wrong', 'runtime-1', 'terminal-1'], ['workspace', 'wrong', 'terminal-1'], ['workspace', 'runtime-1', 'wrong']]) {
    await assert.rejects(killTerminal('terminal-1', workspace!, runtime, confirmation, f.catalog(), dependencies), /identity|confirmation/);
  }
  assert.ok(existsSync(f.runtime)); assert.equal(f.catalog().terminalDeletions, undefined);
});

test('Kill preflight or stop failure preserves the entry and permits retry', async t => {
  const f = fixture(t);
  await assert.rejects(f.kill(() => { throw new Error('Cleanup unavailable'); }), /unavailable/);
  assert.equal(f.catalog().terminalDeletions, undefined);
  await assert.rejects(f.kill(() => async () => { throw new Error('still running'); }), /retry Kill/i);
  assert.ok(existsSync(f.runtime)); assert.equal(f.catalog().terminals.length, 2);
  await f.kill(() => async () => {});
  assert.equal(f.catalog().terminals.length, 1);
});

test('Kill resumes after file removal when the final catalog save failed', async t => {
  const f = fixture(t);
  await assert.rejects(killTerminal('terminal-1', 'workspace', 'runtime-1', 'terminal-1', f.catalog(), {
    ...f.dependencies, prepareStop: () => async () => {}, save: next => {
      if (next.terminalDeletions?.[0]?.phase === 'deleted') throw new Error('disk failure');
      f.dependencies.save(next);
    },
  }), /disk failure/);
  assert.ok(!existsSync(f.runtime)); assert.equal(f.catalog().terminals.length, 2);
  assert.equal(f.catalog().terminalDeletions?.[0]?.phase, 'removing');
  await f.kill(() => { throw new Error('Runtime already stopped'); });
  assert.equal(f.catalog().terminals.length, 1);
});

test('Kill refuses a replaced runtime directory and preserves its symlink target', async t => {
  const f = fixture(t); rmSync(f.runtime, { recursive: true });
  try { symlinkSync(f.other, f.runtime, process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EPERM') { t.skip('Symlink permission unavailable'); return; } throw error; }
  await assert.rejects(f.kill(() => { throw new Error('must not stop'); }), /symlink/);
  assert.ok(existsSync(f.other)); assert.equal(f.catalog().terminals.length, 2);
});
