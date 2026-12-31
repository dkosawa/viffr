import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mcpToolGroups } from '../../packages/mcp/index.ts';
import { hostTransport } from '../../apps/host/mcp/transport.ts';
import { hostPlatform } from '../../apps/host/platform/index.ts';
import { writeConfig } from '../../apps/host/service/config.ts';
import { prepareRuntimeCleanup } from '../../apps/host/runtime-cleanup.ts';
import type { TerminalRecord, TerminalType } from '../../packages/sessions/index.ts';
import type { SavedLayout } from '../../packages/window-state/index.ts';

// Every process and persisted record belongs to this temporary fixture. Never touches live terminals.
test('stdio MCP creates a 3x3 custom-type grid, reads/writes PTYs across workspaces and preserves layout/process identity', {
  timeout: 60000,
  skip: hostPlatform.capabilities.runtimeCleanup.available ? false : 'Requires native hosting and verified cleanup of test process trees; portable MCP policy tests run on all platforms.',
}, async t => {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const root = mkdtempSync(join(tmpdir(), 'viffr-mcp-'));
  const source = fileURLToPath(new URL('../..', import.meta.url));
  const env = { ...process.env, WORKSPACE_DATA_DIR: root, WORKSPACE_HOST_PORT: String(port) };
  const host = spawn(process.execPath, [join(source, 'apps/host/server.ts')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; host.stdout.on('data', data => { logs += String(data); }); host.stderr.on('data', data => { logs += String(data); });
  const call = hostTransport(root, port);
  const configFile = join(root, 'service.json');
  writeConfig(configFile, { version: 1, mode: 'development', checkout: source, dataDirectory: root, hostPort: port,
    webPort: port === 5173 ? 5174 : 5173, runtimeSources: [source] });
  const client = new Client({ name: 'terminal-mcp-test', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(source, 'scripts/viffr.ts'), 'mcp', '--config', configFile],
    env: { ...Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
      WORKSPACE_DATA_DIR: join(root, 'incorrect-inherited-data'), WORKSPACE_HOST_PORT: '1' }, stderr: 'pipe' });
  t.after(async () => {
    await client.close().catch(() => {}); await transport.close().catch(() => {});
    // Use the ownership-checked platform cleanup even when an assertion failed halfway through creation.
    try { for (const runtime of readdirSync(join(root, 'runtimes'))) await (await prepareRuntimeCleanup(root, runtime))(); }
    finally {
      if (host.exitCode === null && host.signalCode === null) {
        const exited = new Promise<void>(resolve => host.once('exit', () => resolve()));
        host.kill('SIGTERM'); await Promise.race([exited, delay(5000)]);
        if (host.exitCode === null && host.signalCode === null) { host.kill('SIGKILL'); await exited; }
      }
      rmSync(root, { recursive: true, force: true });
    }
  });
  let ready = false;
  for (let i = 0; i < 80; i++) {
    if (host.exitCode !== null) throw new Error(`Test host exited: ${logs}`);
    try { await call('/api/host'); ready = true; break; } catch { await delay(100); }
  }
  assert.ok(ready, logs);
  for (const id of ['w1', 'w2']) await call('/api/workspace-state/create', { id, name: id, description: '' });
  const custom: TerminalType = { id: 'echo-test', name: 'Portable echo fixture', command: process.execPath,
    args: ['-e', 'console.log("MCP_READY"); require("node:readline").createInterface({input:process.stdin}).on("line", line => console.log("RESULT:" + line));'],
    profile: 'shell', icon: { kind: 'text', text: 'T' }, startupInput: '', submitStartupInput: false };
  const ai: TerminalType = { ...custom, id: 'ai-test', profile: 'antigravity', name: 'AI fixture', args: ['-e', `
    process.stdin.setRawMode(true);
    process.stdin.on('data', data => { if (data.toString() === '\\r') process.stdout.write('\\x1b[2J\\x1b[HAPPROVED'); });
    process.stdout.write('Allow creation of this file?\\r\\n> 1. Yes, allow creation\\r\\n  2. No, deny creation\\r\\n  ↑/↓ Navigate · f full diff\\r\\nesc to cancel');`] };
  await call('/api/terminal-types', { revision: 0, types: [custom, ai] });
  await client.connect(transport);
  const listed = (await client.listTools()).tools;
  assert.deepEqual(listed.map(tool => tool.name).sort(), mcpToolGroups.flatMap(group => group.tools).map(tool => tool.name).sort());
  assert.equal(client.getServerVersion()?.name, 'viffr');
  assert.ok(listed.some(tool => tool.name === 'terminal_grid_create'));
  assert.ok(listed.some(tool => tool.name === 'notes_create'));
  async function tool<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]!.text;
    assert.ok(!result.isError, text); return JSON.parse(text) as T;
  }
  const workspaces = await tool<{ workspaces: { id: string }[] }>('workspaces_list', {});
  assert.deepEqual(workspaces.workspaces.map(item => item.id), ['w1', 'w2']);
  const themeSrc = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZkAAAAASUVORK5CYII=';
  const theme = await tool<{ revision: number; imageId: string }>('workspace_theme_set', { workspaceId: 'w1', revision: 0, src: themeSrc, opacity: 14 });
  assert.equal(theme.revision, 1);
  assert.deepEqual(await call(`/api/workspace-state/theme-image?workspaceId=w1&imageId=${theme.imageId}`), { src: themeSrc });
  assert.equal((await client.callTool({ name: 'workspace_theme_set', arguments: { workspaceId: 'w1', revision: 0, src: null } })).isError, true);
  const removedTheme = await tool<{ revision: number; imageId?: string }>('workspace_theme_set', { workspaceId: 'w1', revision: 1, src: null });
  assert.equal(removedTheme.revision, 2); assert.equal(removedTheme.imageId, undefined);
  const config = await call<{ mcpServers: Record<string, { env: Record<string, string> }> }>('/api/mcp/config');
  assert.equal(config.mcpServers['viffr']!.env.WORKSPACE_DATA_DIR, root);
  assert.equal(config.mcpServers['viffr']!.env.WORKSPACE_MCP_WORKSPACE_ID, undefined);
  const scoped = await call<typeof config>('/api/mcp/config?access=read-only&workspaceId=w1');
  assert.equal(scoped.mcpServers.viffr!.env.WORKSPACE_MCP_ACCESS, 'read-only');
  assert.equal(scoped.mcpServers.viffr!.env.WORKSPACE_MCP_WORKSPACE_ID, 'w1');
  await assert.rejects(call('/api/mcp/terminals/config'), /Unknown endpoint/);
  type Created = { complete: boolean; terminals: TerminalRecord[]; layout: SavedLayout };
  const request = { workspaceId: 'w1', operationId: 'grid-1', columns: 3, bounds: { x: 10, y: 20, width: 1000, height: 700 },
    terminals: Array.from({ length: 9 }, (_, i) => ({ typeId: custom.id, name: `Terminal ${i + 1}` })) };
  const grid = await tool<Created>('terminal_grid_create', request);
  assert.equal(grid.complete, true, JSON.stringify(grid)); assert.equal(grid.terminals.length, 9); assert.equal(grid.layout.windows.length, 9);
  assert.ok(grid.terminals.every(item => item.state === 'running' && item.typeId === custom.id));
  const again = await tool<Created>('terminal_grid_create', request);
  assert.deepEqual(again.terminals.map(item => item.runtimeId), grid.terminals.map(item => item.runtimeId));
  assert.equal(again.layout.revision, grid.layout.revision);
  const other = await tool<Created>('terminal_create', { workspaceId: 'w2', operationId: 'other', typeId: custom.id, name: 'Other', minimized: true });
  assert.equal(other.layout.windows[0]!.minimized, true);
  const note = await tool<{ id: string }>('notes_create', { workspaceId: 'w1', title: 'Grid plan', text: 'Nine terminal workers' });
  const noteRead = await tool<{ text: string }>('notes_read', { workspaceId: 'w1', noteId: note.id });
  assert.equal(noteRead.text, 'Nine terminal workers');
  const viff = await tool<{ viff: string }>('viff_create', { workspaceId: 'w1', name: 'Grid findings' });
  assert.equal(viff.viff, 'Grid findings.viff');
  const entry = await tool<{ entry: string; author: { kind: string; name: string } }>('viff_entry_create', { workspaceId: 'w1', viff: viff.viff,
    summary: 'Workers start cleanly', description: 'All **nine** started.', files: [{ path: 'logs/start.txt', content: 'ok' }] });
  assert.deepEqual([entry.entry, entry.author], ['Workers start cleanly', { kind: 'ai', name: 'terminal-mcp-test' }]);
  const data = await tool<{ content: string; revision: string }>('viff_file_read', { workspaceId: 'w1', viff: viff.viff, entry: entry.entry, file: 'logs/start.txt' });
  await tool('viff_file_write', { workspaceId: 'w1', viff: viff.viff, entry: entry.entry, file: 'logs/start.txt', content: 'still ok', revision: data.revision });
  const viffRead = await tool<{ entries: { entry: string; summary: string }[] }>('viff_read', { workspaceId: 'w1', viff: viff.viff });
  assert.deepEqual(viffRead.entries.map(item => [item.entry, item.summary]), [['Workers start cleanly', 'Workers start cleanly']]);
  assert.deepEqual((await tool<{ viffs: { viff: string; entries: number }[] }>('viffs_list', { workspaceId: 'w1' })).viffs, [{ viff: 'Grid findings.viff', name: 'Grid findings.viff', entries: 1 }]);
  for (const terminal of [grid.terminals[0]!, other.terminals[0]!]) {
    const target = { workspaceId: terminal.workspaceId, terminalId: terminal.id, runtimeId: terminal.runtimeId };
    await tool('terminal_write', { ...target, operationId: `write-${terminal.id}`, data: 'HELLO', submit: true });
    let text = '';
    for (let i = 0; i < 30 && !text.includes('RESULT:HELLO'); i++) {
      text = (await tool<{ text: string }>('terminal_read', target)).text; await delay(50);
    }
    assert.match(text, /RESULT:HELLO/);
  }
  const first = grid.terminals[0]!, target = { workspaceId: 'w1', terminalId: first.id, runtimeId: first.runtimeId };
  const view = () => call<{ control: boolean }>(`/api/terminals/${first.id}/read?workspaceId=w1&client=human&view=1&after=-1`);
  assert.equal((await view()).control, true);
  const blocked = await client.callTool({ name: 'terminal_write', arguments: { ...target, operationId: 'blocked', data: 'BAD' } });
  assert.equal(blocked.isError, true);
  await tool('terminal_write', { ...target, operationId: 'phone', takeControl: true, data: 'PHONE', submit: true });
  assert.equal((await view()).control, true, 'the monitoring browser can resume after the MCP submission');
  let screen = '';
  for (let i = 0; i < 30 && !screen.includes('RESULT:PHONE'); i++) {
    screen = (await tool<{ text: string }>('terminal_read', target)).text; await delay(30);
  }
  assert.match(screen, /RESULT:PHONE/);
  assert.doesNotMatch(screen, /BAD/);
  await call(`/api/terminals/${first.id}/release?workspaceId=w1`, { runtimeId: first.runtimeId, client: 'human' });
  const moved = await tool<SavedLayout>('terminal_windows_set', { workspaceId: 'w1', operationId: 'move', windows: [{ terminalId: first.id, bounds: { x: 45, y: 55, width: 480, height: 320 }, minimized: true }] });
  assert.equal(moved.windows[0]!.bounds.x, 45); assert.equal(moved.windows[0]!.minimized, true); assert.equal(moved.windows.length, 9);
  const restored = await tool<SavedLayout>('terminal_windows_set', { workspaceId: 'w1', operationId: 'restore', windows: [{ terminalId: first.id, minimized: false }] });
  assert.equal(restored.windows[0]!.minimized, false);
  const stale = await client.callTool({ name: 'terminal_write', arguments: { ...target, runtimeId: 'stale', operationId: 'stale', data: 'BAD' } });
  assert.equal(stale.isError, true);
  await tool('terminal_resize', { ...target, operationId: 'resize', cols: 80, rows: 24 });
  assert.equal((await tool<{ cols: number }>('terminal_read', target)).cols, 80);
  const all = await tool<{ workspaces: { terminals: TerminalRecord[] }[] }>('terminals_list', {});
  assert.equal(all.workspaces.flatMap(item => item.terminals).length, 10);
  await tool('terminal_stop', { ...target, operationId: 'stop' });
  await tool('terminal_kill', { ...target, confirmTerminalId: first.id });

  // Start one workspace with different per-terminal policies, then retry after editing a timer.
  type Started = Created & { workspaceId: string; workspace: { id: string; name: string } };
  const start = { operationId: 'start-workspace', name: 'Team', description: 'MCP startup fixture',
    terminals: [{ typeId: ai.id, name: 'Agent', autoApproval: '1h' }, { typeId: custom.id, name: 'Shell', minimized: true }] };
  const started = await tool<Started>('workspace_create', start);
  const { workspaceId } = started;
  assert.equal(started.complete, true); assert.equal(started.workspace.id, workspaceId);
  assert.equal(started.workspace.name, 'Team'); assert.equal(started.layout.windows.length, 2);
  assert.equal(started.layout.windows[1]!.minimized, true);
  assert.equal(started.terminals[1]!.autoApproval, undefined);
  const agent = started.terminals[0]!;
  assert.ok(agent.autoApproval?.mode === 'until');
  const expectedUntil = agent.autoApproval.until;
  const identity = { workspaceId, terminalId: agent.id, runtimeId: agent.runtimeId };
  let approved = false;
  for (let i = 0; i < 60; i++) {
    if ((await tool<{ text: string }>('terminal_read', identity)).text.includes('APPROVED')) { approved = true; break; }
    await delay(150);
  }
  assert.ok(approved, 'auto-approval applied to the first prompt without a second tool call');
  const retry = await tool<Started>('workspace_create', start);
  assert.equal(retry.workspaceId, workspaceId); assert.equal(retry.terminals[0]!.runtimeId, agent.runtimeId);
  assert.deepEqual(retry.terminals[0]!.autoApproval, agent.autoApproval);
  const update = (choice: string, extra: object = {}) => tool<{ autoApproval: TerminalRecord['autoApproval'] | null }>(
    'terminal_auto_approval_set', { ...identity, choice, ...extra });
  assert.deepEqual((await update('extend', { minutes: 30, expectedUntil })).autoApproval, { mode: 'until', until: expectedUntil + 1800000 });
  await assert.rejects(update('extend', { minutes: 30, expectedUntil }), /timer changed/);
  for (const [choice, minutes] of [['30m', 30], ['1h', 60], ['6h', 360], ['24h', 1440]] as const) {
    const now = Date.now(), { autoApproval } = await update(choice);
    assert.ok(autoApproval?.mode === 'until');
    assert.ok(autoApproval.until >= now + minutes * 60000 && autoApproval.until <= Date.now() + minutes * 60000);
  }
  assert.deepEqual((await update('always')).autoApproval, { mode: 'always' });
  assert.equal((await update('off')).autoApproval, null);
  assert.equal((await tool<Started>('workspace_create', start)).terminals[0]!.autoApproval, undefined);
  const launch = { workspaceId, typeId: ai.id, name: 'Single', autoApproval: 'always', operationId: 'single-ai', visible: false };
  assert.deepEqual((await tool<Created>('terminal_create', launch)).terminals[0]!.autoApproval, { mode: 'always' });
  await assert.rejects(tool('terminal_create', { ...launch, autoApproval: 'off' }), /reused/);
  const mixed = await tool<Created>('terminal_grid_create', { workspaceId, operationId: 'mixed', columns: 2,
    bounds: request.bounds, terminals: [{ typeId: ai.id, name: 'One', autoApproval: '6h' }, { typeId: ai.id, name: 'Two', autoApproval: 'off' }] });
  assert.equal(mixed.terminals[0]!.autoApproval?.mode, 'until');
  assert.equal(mixed.terminals[1]!.autoApproval, undefined);
});
