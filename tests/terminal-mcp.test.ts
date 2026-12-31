import test from 'node:test';
import assert from 'node:assert/strict';
import { gridPlacements, placeTerminalWindows, saveWindows } from '../apps/host/mcp/layout.ts';
import { TerminalMcpTools } from '../apps/host/mcp/terminal-tools.ts';
import { screenText } from '../apps/host/mcp/screen.ts';
import type { HostCall } from '../apps/host/mcp/transport.ts';
import type { SavedLayout } from '../packages/window-state/index.ts';
import { validateRemotePath } from '../apps/host/connections/transport.ts';

const rectangle = { x: 20, y: 30, width: 1000, height: 700 };
const empty: SavedLayout = { version: 1, revision: 0, windows: [] };
const terminal = { workspaceId: 'w1', terminalId: 't1', runtimeId: 'r1' };
const mock = (fn: (path: string, input?: unknown) => unknown): HostCall => async <T>(path: string, input?: unknown) => await fn(path, input) as T;

test('3x3 placement preserves other apps, window identities and exact desktop geometry', () => {
  const ids = Array.from({ length: 9 }, (_, i) => `terminal-${i}`);
  const placements = gridPlacements(ids, 3, rectangle, 8);
  const unrelated = { id: 'editor', resourceId: 'file:readme', bounds: rectangle, floatingBounds: rectangle, mode: 'floating' as const };
  const result = placeTerminalWindows({ ...empty, windows: [unrelated] }, placements);
  assert.equal(result.length, 10); assert.equal(result[0], unrelated);
  assert.equal(result[1]!.bounds.x, 20); assert.equal(result[4]!.bounds.y, 30 + 236);
  const last = result.at(-1)!.bounds;
  assert.equal(last.x + last.width, 1020); assert.equal(last.y + last.height, 730);
  const minimized = placeTerminalWindows({ ...empty, windows: result }, [{ terminalId: ids[0]!, minimized: true }]);
  assert.equal(minimized[1]!.id, result[1]!.id); assert.deepEqual(minimized[1]!.bounds, result[1]!.bounds);
  const closed = placeTerminalWindows({ ...empty, windows: minimized }, [{ terminalId: ids[0]!, visible: false }]);
  assert.equal(closed.length, 9); assert.equal(closed[0], unrelated);
  assert.throws(() => gridPlacements(ids, 3, { ...rectangle, width: 500 }, 8), /at least/);
});

test('layout commits retain the read revision and expose a concurrent writer conflict', async () => {
  const writes: unknown[] = [];
  const call = mock((_, input) => { if (!input) return { ...empty, revision: 4 }; writes.push(input); throw new Error('layout conflict'); });
  await assert.rejects(saveWindows(call, 'w1', [{ terminalId: 't1', bounds: rectangle }], 'operation'), /conflict/);
  assert.equal((writes[0] as { revision: number }).revision, 4);
  assert.equal(writes.length, 1);
});

test('scope, invalid arguments, duplicate IDs and stale runtime are rejected before writes', async () => {
  const calls: string[] = [];
  const call = mock((path, input) => { assert.equal(input, undefined); calls.push(path); return { terminals: [{ id: 't1', runtimeId: 'r1' }] }; });
  const tools = new TerminalMcpTools(call, 'w1');
  await assert.rejects(tools.execute('terminal_write', { ...terminal, workspaceId: 'w2', operationId: 'op', data: 'bad' }), /scoped/);
  await assert.rejects(tools.execute('terminals_list', { target: { connectionId: 'remote', hostId: 'host' } }), /scoped/);
  await assert.rejects(tools.execute('terminal_create', { workspaceId: 'w1', operationId: 'op', name: 'x', typeId: 'shell', bounds: { ...rectangle, x: -1 } }));
  await assert.rejects(tools.execute('terminal_windows_set', { workspaceId: 'w1', operationId: 'op', windows: [{ terminalId: 't1' }, { terminalId: 't1' }] }), /Duplicate/);
  assert.equal(calls.length, 0);
  await assert.rejects(tools.execute('terminal_write', { ...terminal, runtimeId: 'old', operationId: 'op', data: 'bad' }), /stale/);
  assert.equal(calls.length, 1);
});

test('input contention never sends bytes and releases only its own client', async () => {
  const calls: { path: string; input: unknown }[] = [];
  const tools = new TerminalMcpTools(mock((path, input) => {
    calls.push({ path, input });
    if (path.startsWith('/api/sessions')) return { terminals: [{ id: 't1', runtimeId: 'r1' }] };
    if (path.includes('/read?')) return { runtimeId: 'r1', state: 'running', control: false };
    return {};
  }));
  await assert.rejects(tools.execute('terminal_write', { ...terminal, operationId: 'op', data: 'bad' }), /No input was sent/);
  assert.equal(calls.some(item => item.path.includes('/write?')), false);
  assert.match(calls.at(-1)!.path, /release/);
});

test('input uses stable command identities across bridge restarts and sends Enter separately', async () => {
  const writes: unknown[] = [];
  const call = mock((path, input) => {
    if (path.startsWith('/api/sessions')) return { terminals: [{ id: 't1', runtimeId: 'r1' }] };
    if (path.includes('/read?')) return { runtimeId: 'r1', state: 'running', control: true };
    if (path.includes('/write?')) writes.push(input);
    return {};
  });
  const args = { ...terminal, operationId: 'write-1', data: 'hello', submit: true };
  await new TerminalMcpTools(call).execute('terminal_write', args);
  await new TerminalMcpTools(call).execute('terminal_write', args);
  assert.deepEqual(writes[0], writes[2]); assert.deepEqual(writes[1], writes[3]);
  assert.equal((writes[1] as { data: string }).data, '\r');
  assert.notEqual((writes[0] as { commandId: string }).commandId, (writes[1] as { commandId: string }).commandId);
});

test('remote operations use only the explicitly pinned connection and host', async () => {
  let path = '';
  const tools = new TerminalMcpTools(mock(p => { path = p; return { types: [] }; }));
  await tools.execute('terminal_types_list', { target: { connectionId: 'remote-1', hostId: 'host-1' } });
  assert.equal(path, '/api/connections/remote-1/host/host-1/api/terminal-types');
  assert.doesNotThrow(() => validateRemotePath('/api/mcp/config'));
  assert.throws(() => validateRemotePath('/api/mcp/terminals/config'));
  assert.throws(() => validateRemotePath('/api/mcp/anything-else'));
});

test('workspace and grid launch validate all approval choices before writing anything', async () => {
  const tools = new TerminalMcpTools(mock((path, input) => {
    assert.equal(input, undefined);
    assert.equal(path, '/api/terminal-types');
    return { types: [{ id: 'shell', profile: 'shell', available: true }, { id: 'codex', profile: 'codex', available: true }] };
  }));
  for (const [tool, args] of [['workspace_create', { name: 'Work' }],
    ['terminal_grid_create', { workspaceId: 'w1', bounds: rectangle, columns: 1 }]] as const) {
    const request = (typeId: string, autoApproval: string) => tools.execute(tool, { ...args, operationId: 'batch',
      terminals: [{ name: 'First', typeId: 'shell' }, { name: 'Second', typeId, autoApproval }] });
    await assert.rejects(request('shell', '1h'), /AI activity profile/);
    await assert.rejects(request('codex', 'always'), /Update the selected Viffr host/);
    await assert.rejects(request('codex', 'forever'), /Invalid/);
  }
});

test('remote workspace creation and approval edits stay on the pinned host and skip input leases', async () => {
  const target = { connectionId: 'remote', hostId: 'host' };
  const tools = new TerminalMcpTools(mock((path, input) => {
    assert.ok(path.startsWith('/api/connections/remote/host/host/api/'));
    if (path.endsWith('/workspace-state/create')) return { created: input };
    if (path.endsWith('/sessions?workspaceId=w1')) return { terminals: [{ id: 't1', runtimeId: 'r1' }] };
    assert.ok(path.endsWith('/terminals/t1/auto-approval?workspaceId=w1'));
    assert.equal((input as { choice: string }).choice, 'always');
    return { autoApproval: { mode: 'always' } };
  }));
  const create = () => tools.execute('workspace_create', { target, name: 'Remote', operationId: 'remote-create' });
  const result = await create() as { workspaceId: string; workspace: { id: string } };
  assert.ok(result.workspaceId); assert.equal(result.workspaceId, result.workspace.id);
  assert.deepEqual(await create(), result);
  const change = (args: object) => tools.execute('terminal_auto_approval_set', { ...terminal, target, ...args });
  await assert.rejects(change({ choice: 'always', runtimeId: 'old' }), /stale/);
  await assert.rejects(change({ choice: 'extend', minutes: 30 }), /expectedUntil/);
  await assert.rejects(change({ choice: 'always', minutes: 30 }), /only for extend/);
  assert.deepEqual(await change({ choice: 'always' }), { ...terminal, target, autoApproval: { mode: 'always' } });
});

test('grid launch failures preserve created identities and retries reuse durable creation request IDs', async () => {
  let fail = true; const created = new Map<string, { id: string }>(), ids: string[] = [];
  const call = mock((path, input) => {
    if (path === '/api/workspace-state/catalog') return { workspaces: [{ id: 'w1', name: 'Workspace' }] };
    if (path === '/api/terminal-types') return { types: [{ id: 'custom', profile: 'shell', available: true }] };
    if (path.startsWith('/api/workspace-state/layout')) {
      if (input) throw new Error('layout conflict');
      return empty;
    }
    if (path === '/api/terminals') {
      const request = input as { requestId: string }; ids.push(request.requestId);
      if (fail && ids.length === 2) throw new Error('launch failed');
      if (!created.has(request.requestId)) created.set(request.requestId, { id: `t${created.size + 1}` });
      return created.get(request.requestId);
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  const input = { workspaceId: 'w1', operationId: 'grid', columns: 2, bounds: rectangle, terminals: [{ typeId: 'custom', name: 'One' }, { typeId: 'custom', name: 'Two' }] };
  const first = await new TerminalMcpTools(call).execute('terminal_grid_create', input) as { complete: boolean; terminals: unknown[]; error: string };
  assert.equal(first.complete, false); assert.equal(first.terminals.length, 1); assert.match(first.error, /launch failed/);
  fail = false;
  const second = await new TerminalMcpTools(call).execute('terminal_grid_create', input) as { complete: boolean; terminals: unknown[]; layoutError: string };
  assert.equal(created.size, 2); assert.equal(ids[0], ids[2]); assert.equal(ids[1], ids[3]);
  assert.equal(second.complete, false); assert.equal(second.terminals.length, 2); assert.match(second.layoutError, /layout conflict/);
});

test('screen projection handles cursor edits, alternate screens and bounded scrollback', async () => {
  const update = { version: 1 as const, runtimeId: 'r1', sequence: 1, control: true, state: 'running' as const, cols: 40, rows: 4 };
  const edited = await screenText({ ...update, snapshot: 'wrong\r\x1b[Kright' }, 4);
  assert.equal(edited.text, 'right');
  const alternate = await screenText({ ...update, snapshot: 'shell\x1b[?1049h\x1b[HClaude screen' }, 4);
  assert.equal(alternate.buffer, 'alternate'); assert.match(alternate.text, /Claude screen/); assert.doesNotMatch(alternate.text, /shell/);
  const bounded = await screenText({ ...update, snapshot: Array.from({ length: 20 }, (_, i) => `line${i}`).join('\r\n') }, 3);
  assert.equal(bounded.truncated, true); assert.match(bounded.text, /line19/); assert.doesNotMatch(bounded.text, /line0\b/);
});
