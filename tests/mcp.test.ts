import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createViffrMcpServer } from '../apps/host/mcp/server.ts';
import { viffrMcpConfiguration } from '../apps/host/mcp/config.ts';
import { parseMcpAccess } from '../apps/host/mcp/policy.ts';
import { allowsTool, mcpToolGroups } from '../packages/mcp/index.ts';
import type { McpAccess } from '../apps/host/mcp/policy.ts';
import type { HostCall } from '../apps/host/mcp/transport.ts';

async function fixture(t: TestContext, access: McpAccess = 'full', scope?: string) {
  const requests: { path: string; input?: unknown }[] = [];
  const call: HostCall = async <T>(path: string, input?: unknown) => {
    requests.push({ path, input });
    return { workspaces: [{ id: 'w1' }, { id: 'w2' }] } as T;
  };
  const server = createViffrMcpServer(call, scope, access);
  const client = new Client({ name: 'unified-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  t.after(async () => { await client.close(); await server.close(); });
  await server.connect(serverTransport); await client.connect(clientTransport);
  return { client, requests };
}

test('one Viffr connection exposes all 50 domain tools with unique names', async t => {
  const { client } = await fixture(t);
  const tools = (await client.listTools()).tools;
  assert.equal(client.getServerVersion()?.name, 'viffr');
  assert.equal(tools.length, 50); assert.equal(new Set(tools.map(tool => tool.name)).size, 50);
  for (const name of ['notes_create', 'terminal_write', 'terminal_grid_create', 'workspaces_list', 'workspace_create', 'terminal_auto_approval_set', 'viff_entry_create']) assert.ok(tools.some(tool => tool.name === name));
});

test('Settings describes exactly the tools each access choice offers', async t => {
  const listed = mcpToolGroups.flatMap(group => group.tools);
  assert.equal(new Set(listed.map(tool => tool.name)).size, listed.length);
  assert.ok(listed.every(tool => tool.summary.length <= 80));
  for (const access of ['full', 'read-only', 'notes', 'viffs'] as const) for (const scope of [undefined, 'w1']) {
    const offered = (await (await fixture(t, access, scope)).client.listTools()).tools;
    assert.deepEqual(listed.filter(tool => allowsTool(access, tool.name, tool.readOnly, !!scope)).map(tool => [tool.name, tool.readOnly]).sort(),
      offered.map(tool => [tool.name, !!tool.annotations?.readOnlyHint]).sort(), `${access} ${scope ?? 'all'}`);
  }
});

test('server instructions lead with debates, within what Codex shows, only when debates are available', async t => {
  const full = (await fixture(t)).client.getInstructions() ?? '';
  assert.match(full.slice(0, 200), /debate.*Claude.*Codex.*Antigravity.*Grok.*debate_agents_list.*debate_start/);
  for (const access of ['read-only', 'notes', 'viffs'] as const) {
    const limited = (await fixture(t, access)).client.getInstructions() ?? '';
    assert.match(limited, /^Viffr /); assert.doesNotMatch(limited, /debate/);
  }
});

test('workspace creation requires unscoped full access and approval changes stay inside their workspace', async t => {
  const create = { name: 'workspace_create', arguments: { name: 'Test', operationId: 'create-1' } };
  const change = { name: 'terminal_auto_approval_set', arguments: { workspaceId: 'w2', terminalId: 't', runtimeId: 'r', choice: '1h' } };
  for (const access of ['read-only', 'notes', 'viffs', 'full'] as const) {
    const { client, requests } = await fixture(t, access, access === 'full' ? 'w1' : undefined);
    const tools = (await client.listTools()).tools;
    assert.ok(!tools.some(tool => tool.name === create.name));
    assert.equal(tools.some(tool => tool.name === change.name), access === 'full');
    assert.equal((await client.callTool(create)).isError, true);
    assert.equal((await client.callTool(change)).isError, true);
    assert.equal(requests.length, 0);
  }
});

test('read-only preset rejects terminal, layout and note mutations even when called directly', async t => {
  const { client, requests } = await fixture(t, 'read-only');
  const tools = (await client.listTools()).tools;
  assert.ok(tools.every(tool => tool.annotations?.readOnlyHint));
  assert.ok(tools.some(tool => tool.name === 'terminal_read')); assert.ok(tools.some(tool => tool.name === 'notes_read'));
  for (const name of ['terminal_write', 'terminal_kill', 'terminal_windows_set', 'notes_create', 'notes_update']) {
    const result = await client.callTool({ name, arguments: {} });
    assert.equal(result.isError, true);
  }
  assert.equal(requests.length, 0);
});

test('notes-only preset keeps discovery and note writes without terminal access', async t => {
  const { client, requests } = await fixture(t, 'notes');
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, 10); assert.ok(tools.some(tool => tool.name === 'workspaces_list'));
  assert.equal((await client.callTool({ name: 'terminal_read', arguments: {} })).isError, true);
  assert.ok(!(await client.callTool({ name: 'notes_create', arguments: { workspaceId: 'w1', title: 'Plan', text: 'Tasks' } })).isError);
  assert.deepEqual(requests, [{ path: '/api/notes/create?workspaceId=w1', input: { title: 'Plan', text: 'Tasks' } }]);
});

test('viffs-only preset attributes entries to the connected client and keeps viffs inside the workspace folder', async t => {
  const { client, requests } = await fixture(t, 'viffs');
  const tools = (await client.listTools()).tools;
  assert.equal(tools.length, 11); assert.ok(tools.some(tool => tool.name === 'connections_list'));
  assert.equal((await client.callTool({ name: 'notes_create', arguments: { workspaceId: 'w1', title: 'Plan', text: 'Tasks' } })).isError, true);
  for (const viff of ['/etc/Secret.viff', 'C:\\Data\\Secret.viff', '../Outside.viff', 'research/Not a viff'])
    assert.equal((await client.callTool({ name: 'viff_read', arguments: { workspaceId: 'w1', viff } })).isError, true, viff);
  assert.equal(requests.length, 0);
  // The fake host answers every call alike, so only the forwarded request is checked here.
  await client.callTool({ name: 'viff_entry_create', arguments: { workspaceId: 'w1', viff: 'research\\Findings.viff', summary: 'Boot ID root cause',
    files: [{ path: 'logs/boot.txt', content: 'ok' }] } });
  assert.equal(requests[0]!.path, '/api/viffs/entry-create?workspaceId=w1');
  assert.deepEqual(requests[0]!.input, { path: 'research/Findings.viff', summary: 'Boot ID root cause', description: undefined,
    files: [{ path: 'logs/boot.txt', content: 'ok' }], author: { kind: 'ai', name: 'unified-test' } });
  assert.ok(!(await client.callTool({ name: 'viff_file_read', arguments: { workspaceId: 'w1', viff: 'research/Findings.viff', entry: 'Boot ID root cause', file: 'logs/boot.txt' } })).isError);
  assert.equal(requests[1]!.path, '/api/viffs/file?workspaceId=w1&path=research%2FFindings.viff&entry=Boot+ID+root+cause&file=logs%2Fboot.txt');
  // AI text without an extension becomes Markdown; replacing a file keeps its name.
  const at = { workspaceId: 'w1', viff: 'research/Findings.viff', entry: 'Boot ID root cause' };
  await client.callTool({ name: 'viff_file_write', arguments: { ...at, file: 'analysis', content: '# Hi' } });
  assert.equal((requests[2]!.input as { file: string }).file, 'analysis.md');
  await client.callTool({ name: 'viff_file_write', arguments: { ...at, file: 'LICENSE', content: 'x', revision: 'r' } });
  assert.equal((requests[3]!.input as { file: string }).file, 'LICENSE');
  await client.callTool({ name: 'viff_entry_create', arguments: { workspaceId: 'w1', viff: 'research/Findings.viff', summary: 'Second', files: [{ path: 'report', content: 'x' }, { path: 'blob', content: 'AA==', encoding: 'base64' }] } });
  assert.deepEqual((requests[4]!.input as { files: { path: string }[] }).files.map(file => file.path), ['report.md', 'blob']);
});

test('notes share remote targeting while scoped connections reject foreign workspaces and snippets', async t => {
  const remote = await fixture(t);
  const target = { connectionId: 'remote', hostId: 'host' };
  assert.ok(!(await remote.client.callTool({ name: 'notes_search', arguments: { target, workspaceId: 'w1', query: 'a & b' } })).isError);
  assert.equal(remote.requests[0]!.path, '/api/connections/remote/host/host/api/notes/search?workspaceId=w1&query=a+%26+b');
  const scoped = await fixture(t, 'full', 'w1');
  for (const [name, args] of [
    ['notes_list', { workspaceId: 'w2' }],
    ['notes_get_snippet', { snippetId: 'note:w2:n1:s1' }],
    ['notes_list', { workspaceId: 'w1', target }],
    ['terminals_list', { workspaceId: 'w2' }],
  ] as const) assert.equal((await scoped.client.callTool({ name, arguments: args })).isError, true);
  assert.equal(scoped.requests.length, 0);
  assert.ok(!(await scoped.client.callTool({ name: 'notes_get_snippet', arguments: { snippetId: 'note:w1:n1:s1' } })).isError);
});

test('note schemas reject unknown fields and invalid optional values before host calls', async t => {
  const { client, requests } = await fixture(t);
  for (const args of [
    { workspaceId: 'w1', noteId: 'n1', includeDocument: 'yes' },
    { workspaceId: 'w1', noteId: 'n1', scope: 'w2' },
    { workspaceId: 'w1', noteId: 'n1', target: { connectionId: 'remote', hostId: '../host' } },
  ]) assert.equal((await client.callTool({ name: 'notes_read', arguments: args })).isError, true);
  assert.equal(requests.length, 0);
});

test('configuration emits one server, preserves host-native paths and validates presets/scope', () => {
  for (const root of ['/var/viffr/data', 'C:\\Users\\Developer\\Viffr', '\\\\server\\share\\Viffr']) {
    const configuration = viffrMcpConfiguration(root, {}, '4317');
    assert.deepEqual(Object.keys(configuration.mcpServers), ['viffr']);
    assert.equal(configuration.mcpServers.viffr.env!.WORKSPACE_DATA_DIR, root);
    assert.equal(configuration.mcpServers.viffr.env!.WORKSPACE_MCP_WORKSPACE_ID, undefined);
    assert.equal(configuration.mcpServers.viffr.env!.WORKSPACE_MCP_ACCESS, undefined);
  }
  const env = viffrMcpConfiguration('/data', { access: 'notes', workspaceId: 'w1' }).mcpServers.viffr.env!;
  assert.equal(env.WORKSPACE_MCP_ACCESS, 'notes'); assert.equal(env.WORKSPACE_MCP_WORKSPACE_ID, 'w1');
  assert.throws(() => parseMcpAccess('typo'), /access/);
  assert.throws(() => viffrMcpConfiguration('/data', { workspaceId: '../w1' }));
});

test('workspace themes enforce access presets, scope, schema and remote host routing', async t => {
  const full = await fixture(t);
  const args = { workspaceId: 'w1', revision: 0, src: null };
  assert.ok(!(await full.client.callTool({ name: 'workspace_theme_set', arguments: args })).isError);
  assert.deepEqual(full.requests[0], { path: '/api/workspace-state/theme?workspaceId=w1', input: { revision: 0, src: null, opacity: 21 } });
  const target = { connectionId: 'remote', hostId: 'host' };
  await full.client.callTool({ name: 'workspace_theme_set', arguments: { ...args, target } });
  assert.equal(full.requests[1]!.path, '/api/connections/remote/host/host/api/workspace-state/theme?workspaceId=w1');
  for (const input of [{ ...args, opacity: 80 }, { ...args, revision: -1 }, { ...args, imagePath: '/private/file' }, { workspaceId: 'w1', src: null }])
    assert.equal((await full.client.callTool({ name: 'workspace_theme_set', arguments: input })).isError, true);
  assert.equal(full.requests.length, 2);
  for (const access of ['read-only', 'notes', 'viffs'] as const) {
    const restricted = await fixture(t, access);
    assert.ok(!(await restricted.client.listTools()).tools.some(tool => tool.name === 'workspace_theme_set'));
    assert.equal((await restricted.client.callTool({ name: 'workspace_theme_set', arguments: args })).isError, true);
    assert.equal(restricted.requests.length, 0);
  }
  const scoped = await fixture(t, 'full', 'w1');
  for (const input of [{ ...args, workspaceId: 'w2' }, { ...args, target }])
    assert.equal((await scoped.client.callTool({ name: 'workspace_theme_set', arguments: input })).isError, true);
  assert.equal(scoped.requests.length, 0);
  assert.ok(!(await scoped.client.callTool({ name: 'workspace_theme_set', arguments: args })).isError);
});
