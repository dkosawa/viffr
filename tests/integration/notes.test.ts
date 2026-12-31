import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { mkdirSync } from 'node:fs';
import { noteRequest } from '../../apps/host/notes/routes.ts';
import type { WorkspaceDirectories } from '../../apps/host/workspace-directories.ts';
/** Each workspace's folder under the test root, as the host's directory catalog would allocate it. */
const folders = (root: string) => ({ find: (id: string) => { const path = join(root, 'workspaces', id); mkdirSync(path, { recursive: true }); return path; } }) as unknown as WorkspaceDirectories;
import { allowsTool, mcpToolGroups } from '../../packages/mcp/index.ts';
import { executeNoteTool } from '../../apps/host/notes/mcp-tools.ts';
import type { NoteRecord, NoteSnippet } from '../../packages/notes/index.ts';
test('AI creates, appends, searches and resolves snippets through the same note route as the UI', async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'notes-routes-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const call = async (workspaceId: string, action: string, input?: unknown, query: Record<string, string> = {}) => {
        const request = Readable.from(input === undefined ? [] : [Buffer.from(JSON.stringify(input))]) as IncomingMessage;
        request.method = input === undefined ? 'GET' : 'POST';
        return noteRequest(request, new URL(`http://host/api/notes/${action}?${new URLSearchParams({ workspaceId, ...query })}`), root, folders(root));
    };
    const created = await executeNoteTool('notes_create', { workspaceId: 'workspace-1', title: 'AI research', text: 'Initial findings' }, call, 'workspace-1') as NoteRecord;
    const appended = await executeNoteTool('notes_append', { workspaceId: 'workspace-1', noteId: created.id, text: 'More detail', revision: 1 }, call, 'workspace-1') as NoteRecord;
    assert.equal(appended.revision, 2);
    const results = await executeNoteTool('notes_search', { workspaceId: 'workspace-1', query: 'MORE DETAIL' }, call, 'workspace-1') as {
        id: string;
    }[];
    assert.equal(results[0]!.id, created.id);
    const reference = await executeNoteTool('notes_create_snippet', { workspaceId: 'workspace-1', noteId: created.id, revision: 2, text: 'More detail' }, call, 'workspace-1') as {
        snippet: NoteSnippet;
    };
    const resolved = await executeNoteTool('notes_get_snippet', { snippetId: reference.snippet.id }, call, 'workspace-1') as NoteSnippet;
    assert.equal(resolved.text, 'More detail');
    const read = await executeNoteTool('notes_read', { workspaceId: 'workspace-1', noteId: created.id, includeDocument: true }, call, 'workspace-1') as {
        revision: number;
        text: string;
        doc: unknown;
    };
    assert.equal(read.revision, 3);
    assert.equal(read.text, 'Initial findings\nMore detail');
    assert.ok(read.doc);
    await assert.rejects(executeNoteTool('notes_update', { workspaceId: 'workspace-1', noteId: created.id, title: 'Stale', revision: 1, doc: created.doc }, call, 'workspace-1'), /changed/);
    await assert.rejects(call('workspace-2', 'read', undefined, { id: created.id }));
    await assert.rejects(call('workspace-1', 'integration'), /Unsupported/);
    await call('workspace-1', 'delete', { id: created.id, revision: 3 });
    await assert.rejects(executeNoteTool('notes_get_snippet', { snippetId: reference.snippet.id }, call, 'workspace-1'));
});

test('official MCP client negotiates, discovers tools and edits notes through the SDK transport', async t => {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
    const { createViffrMcpServer } = await import('../../apps/host/mcp/server.ts');
    const root = mkdtempSync(join(tmpdir(), 'notes-mcp-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const server = createViffrMcpServer(async <T>(path: string, input?: unknown): Promise<T> => {
        const request = Readable.from(input === undefined ? [] : [Buffer.from(JSON.stringify(input))]) as IncomingMessage;
        request.method = input === undefined ? 'GET' : 'POST';
        return await noteRequest(request, new URL(path, 'http://host'), root, folders(root)) as T;
    }, 'workspace-1');
    const client = new Client({ name: 'notes-test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    t.after(async () => { await client.close(); await server.close(); });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const tools = await client.listTools();
    const offered = mcpToolGroups.flatMap(group => group.tools).filter(tool => allowsTool('full', tool.name, tool.readOnly, true));
    assert.deepEqual(tools.tools.map(tool => tool.name).sort(), offered.map(tool => tool.name).sort());
    assert.equal(client.getServerVersion()?.name, 'viffr');
    assert.ok(tools.tools.some(tool => tool.name === 'terminal_create'));
    assert.ok(tools.tools.some(tool => tool.name === 'notes_get_snippet'));
    const created = await client.callTool({ name: 'notes_create', arguments: { workspaceId: 'workspace-1', title: 'SDK note', text: 'From the official client' } });
    assert.ok(!created.isError);
    const content = created.content as { type: string; text: string }[];
    const note = JSON.parse(content[0]!.text) as NoteRecord;
    const appended = await client.callTool({ name: 'notes_append', arguments: { workspaceId: 'workspace-1', noteId: note.id, text: 'More findings', revision: 1 } });
    assert.ok(!appended.isError);
    const stale = await client.callTool({ name: 'notes_append', arguments: { workspaceId: 'workspace-1', noteId: note.id, text: 'Stale edit', revision: 1 } });
    assert.equal(stale.isError, true);
    const foreign = await client.callTool({ name: 'notes_list', arguments: { workspaceId: 'workspace-2' } });
    assert.equal(foreign.isError, true);
    const missing = await client.callTool({ name: 'notes_create', arguments: { workspaceId: 'workspace-1' } });
    assert.equal(missing.isError, true);
});
