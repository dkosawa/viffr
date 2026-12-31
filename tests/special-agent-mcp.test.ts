import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createViffrMcpServer } from '../apps/host/mcp/server.ts';
import { executeSpecialAgentTool } from '../apps/host/mcp/special-agent-tools.ts';
import { SpecialAgentStore } from '../apps/host/special-agents.ts';
import { TerminalMcpTools } from '../apps/host/mcp/terminal-tools.ts';
import type { HostCall } from '../apps/host/mcp/transport.ts';
import type { McpAccess } from '../apps/host/mcp/policy.ts';

const agent = { agentId: 'researcher', name: 'Researcher', description: 'Review evidence', icon: { kind: 'text', text: '📊' }, prompt: 'Review filings.\nCite evidence.' };
async function fixture(t: TestContext, access: McpAccess = 'full', scope?: string) {
  const root = mkdtempSync(join(tmpdir(), 'special-agent-mcp-')), store = new SpecialAgentStore(root);
  const requests: { path: string; input?: unknown }[] = [];
  const call: HostCall = async <T>(path: string, input?: unknown) => {
    requests.push({ path, input });
    assert.ok(path.endsWith('/api/special-agents'));
    return (input === undefined ? store.list() : store.save(input as Record<string, unknown>)) as T;
  };
  const server = createViffrMcpServer(call, scope, access), client = new Client({ name: 'agent-test', version: '1' });
  const [left, right] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); rmSync(root, { recursive: true, force: true }); });
  await server.connect(right); await client.connect(left);
  return { root, store, requests, client, call };
}
test('MCP creates and updates persistent agent presets without overwriting unrelated agents', async t => {
  const f = await fixture(t);
  const tools = (await f.client.listTools()).tools;
  assert.equal(tools.find(tool => tool.name === 'special_agents_list')?.annotations?.readOnlyHint, true);
  assert.equal(tools.find(tool => tool.name === 'special_agent_create')?.annotations?.readOnlyHint, false);
  assert.ok(!(await f.client.callTool({ name: 'special_agents_list', arguments: {} })).isError);
  assert.ok(!(await f.client.callTool({ name: 'special_agent_create', arguments: { ...agent, revision: 0 } })).isError);
  assert.equal(new SpecialAgentStore(f.root).find(agent.agentId)?.prompt, agent.prompt);
  assert.ok(!(await f.client.callTool({ name: 'special_agent_create', arguments: { ...agent, agentId: 'other', revision: 1 } })).isError);
  const other = f.store.find('other');
  assert.ok(!(await f.client.callTool({ name: 'special_agent_update', arguments: { ...agent, name: 'Updated researcher', revision: 2 } })).isError);
  assert.equal(f.store.find(agent.agentId)?.name, 'Updated researcher');
  assert.deepEqual(f.store.find('other'), other);
  for (const [name, args] of [
    ['special_agent_create', { ...agent, revision: 0 }],
    ['special_agent_create', { ...agent, revision: 3 }],
    ['special_agent_update', { ...agent, agentId: 'missing', revision: 3 }],
  ] as const) assert.equal((await f.client.callTool({ name, arguments: args })).isError, true);
  assert.equal(f.store.list().revision, 3);
});
test('invalid presets fail before making any host calls', async t => {
  const f = await fixture(t);
  for (const change of [{ prompt: '' }, { prompt: ' ' }, { prompt: 'bad\x1b[201~' }, { prompt: 'x'.repeat(8001) },
    { agentId: '../bad' }, { revision: -1 }, { revision: undefined }, { extra: true }, { name: 'bad\nname' },
    { icon: { kind: 'text', text: 'FOUR' } }, { icon: { kind: 'image', src: 'https://example.com/x.png' } },
    { icon: { kind: 'glyph', glyph: 'unknown' } }]) {
    assert.equal((await f.client.callTool({ name: 'special_agent_create', arguments: { ...agent, revision: 0, ...change } })).isError, true);
  }
  assert.equal(f.requests.length, 0);
});
test('agent access presets and workspace scope enforce restrictions on discovery and direct dispatch', async t => {
  for (const access of ['read-only', 'notes', 'viffs', 'full'] as const) {
    const f = await fixture(t, access, access === 'full' ? 'workspace' : undefined);
    const names = (await f.client.listTools()).tools.map(tool => tool.name);
    assert.equal(names.includes('special_agents_list'), access === 'read-only' || access === 'full');
    for (const name of ['special_agent_create', 'special_agent_update']) {
      assert.ok(!names.includes(name));
      assert.equal((await f.client.callTool({ name, arguments: { ...agent, revision: 0 } })).isError, true);
    }
    assert.equal(f.requests.length, 0);
  }
  const f = await fixture(t, 'full', 'workspace');
  await assert.rejects(executeSpecialAgentTool(f.call, 'special_agent_create', { ...agent, revision: 0 }, 'workspace'), /unscoped/);
  assert.equal((await f.client.callTool({ name: 'special_agents_list', arguments: { target: { connectionId: 'remote', hostId: 'host' } } })).isError, true);
  assert.equal(f.requests.length, 0);
});
test('remote agent operations pin both connection and host identities', async t => {
  const f = await fixture(t), target = { connectionId: 'remote', hostId: 'pinned-host' };
  assert.ok(!(await f.client.callTool({ name: 'special_agents_list', arguments: { target } })).isError);
  assert.ok(!(await f.client.callTool({ name: 'special_agent_create', arguments: { ...agent, revision: 0, target } })).isError);
  assert.ok(f.requests.every(request => request.path === '/api/connections/remote/host/pinned-host/api/special-agents'));
});
test('a concurrent library edit between MCP read and write remains protected by the host revision', async t => {
  const f = await fixture(t);
  const concurrent: HostCall = async <T>(path: string, input?: unknown) => {
    if (input) f.store.save({ revision: 0, agents: [{ id: 'concurrent', name: 'Concurrent', description: '', icon: { kind: 'glyph', glyph: 'robot' }, prompt: 'Other work' }] });
    return f.call<T>(path, input);
  };
  await assert.rejects(executeSpecialAgentTool(concurrent, 'special_agent_create', { ...agent, revision: 0 }), /changed/);
  assert.equal(f.store.find(agent.agentId), undefined);
  assert.equal(f.store.find('concurrent')?.prompt, 'Other work');
});
test('MCP terminal creation forwards the selected agent for single and grid launches', async () => {
  for (const grid of [false, true]) {
    const creations: Record<string, unknown>[] = [];
    const call: HostCall = async <T>(path: string, input?: unknown) => {
      if (path === '/api/workspace-state/catalog') return { workspaces: [{ id: 'w', name: 'Workspace' }] } as T;
      if (path === '/api/terminal-types') return { types: [{ id: 'codex', available: true, profile: 'codex' }] } as T;
      if (path === '/api/terminals') { creations.push(input as Record<string, unknown>); return { id: 't', runtimeId: 'r' } as T; }
      if (path.startsWith('/api/workspace-state/layout')) return { version: 1, revision: 0, windows: [] } as T;
      throw new Error(path);
    };
    const item = { typeId: 'codex', name: 'Research', specialAgentId: 'researcher' };
    await new TerminalMcpTools(call).execute(grid ? 'terminal_grid_create' : 'terminal_create', { workspaceId: 'w', operationId: 'op',
      ...(grid ? { terminals: [item], columns: 1, bounds: { x: 0, y: 0, width: 600, height: 400 } } : item) });
    assert.equal(creations.length, 1); assert.equal(creations[0]!.specialAgentId, 'researcher');
  }
});
