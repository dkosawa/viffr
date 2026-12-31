import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { hostPlatform } from '../../apps/host/platform/index.ts';
import { prepareRuntimeCleanup } from '../../apps/host/runtime-cleanup.ts';
import { hostTransport } from '../../apps/host/mcp/transport.ts';
import { defaultTerminalTypes } from '../../packages/sessions/index.ts';
import type { SessionList, SpecialAgent, SpecialAgentList, TerminalRecord, TerminalUpdate } from '../../packages/sessions/index.ts';
import { deliverPrompt, PromptDeliveryError } from '../../apps/web/src/sessions/prompt-delivery.ts';
import { TerminalDictationActions } from '../../apps/web/src/sessions/terminal-dictation-actions.ts';

// Only isolated fixture processes; no installed AI tools, sign-ins, or live terminals.
test('host saves agents and sends a multiline prompt once to a real AI-console fixture PTY', {
  timeout: 45000,
  skip: hostPlatform.capabilities.runtimeCleanup.available ? false : 'Requires native hosting and ownership-checked cleanup; portable agent policy runs separately.',
}, async t => {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const root = mkdtempSync(join(tmpdir(), 'viffr-agent-host-'));
  const source = fileURLToPath(new URL('../..', import.meta.url));
  const host = spawn(process.execPath, [join(source, 'apps/host/server.ts')], {
    env: { ...process.env, WORKSPACE_DATA_DIR: root, WORKSPACE_HOST_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = ''; host.stdout.on('data', data => { logs += data; }); host.stderr.on('data', data => { logs += data; });
  const call = hostTransport(root, port);
  const client = new Client({ name: 'special-agent-integration', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(source, 'apps/host/mcp/stdio.ts')],
    env: { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
      WORKSPACE_DATA_DIR: root, WORKSPACE_HOST_PORT: String(port), WORKSPACE_MCP_ACCESS: 'full', WORKSPACE_MCP_WORKSPACE_ID: '' }, stderr: 'pipe' });
  async function tool<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]!.text;
    assert.ok(!result.isError, text); return JSON.parse(text) as T;
  }
  t.after(async () => {
    await client.close().catch(() => {}); await transport.close().catch(() => {});
    try { if (existsSync(join(root, 'runtimes'))) for (const runtime of readdirSync(join(root, 'runtimes'))) await (await prepareRuntimeCleanup(root, runtime))(); }
    finally {
      if (host.exitCode === null && host.signalCode === null) {
        const exited = new Promise<void>(resolve => host.once('exit', () => resolve())); host.kill('SIGTERM');
        await Promise.race([exited, delay(5000)]);
        if (host.exitCode === null && host.signalCode === null) { host.kill('SIGKILL'); await exited; }
      }
      rmSync(root, { recursive: true, force: true });
    }
  });
  let ready = false;
  for (let i = 0; i < 80; i++) {
    if (host.exitCode !== null) throw new Error(logs);
    try { await call('/api/host'); ready = true; break; } catch { await delay(100); }
  }
  assert.ok(ready, logs);
  await client.connect(transport);
  await call('/api/workspace-state/create', { id: 'w', name: 'Fixture', description: '' });
  const agent: SpecialAgent = { id: 'analyst', name: 'Financial analyst', description: 'Research stocks', icon: { kind: 'text', text: '📊' }, prompt: 'Research ABC.\nCite filings.\nCompare risks.' };
  assert.deepEqual((await call<SpecialAgentList>('/api/special-agents')).agents, []);
  const { id: agentId, ...fields } = agent;
  await tool('special_agent_create', { revision: 0, agentId, ...fields });
  assert.deepEqual((await tool<SpecialAgentList>('special_agents_list', {})).agents, [agent]);
  await assert.rejects(call('/api/special-agents', { revision: 0, agents: [] }), /changed/);
  const received = join(root, 'received.txt');
  const program = `const fs=require('node:fs');process.stdin.setRawMode(true);process.stdin.resume();let input='',reported=false;
    process.stdin.on('data', data=>{fs.appendFileSync(process.argv[1],data);input+=data.toString();
      if(!reported&&input.includes('Live follow-up')){reported=true;process.stdout.write('\\r\\nLIVE_RESPONSE_READY');}
    });process.stdout.write('\\x1b[?2004h' + (process.argv[2] ?? 'READY'));`;
  const consoleType = { id: 'fixture', name: 'Custom AI', command: process.execPath, args: ['-e', program, received], aiConsole: true,
    profile: 'shell', icon: { kind: 'text', text: 'T' }, startupInput: 'SHOULD NOT SEND', submitStartupInput: false };
  const setupFile = join(root, 'setup-input.txt');
  const types = defaultTerminalTypes().map(type => type.id === 'grok' ? { ...type, command: process.execPath,
    args: ['-e', program, setupFile, 'Choose a sign-in method'] } : type.id === 'antigravity' ? { ...type, command: process.execPath,
    args: ['-e', program, setupFile, 'Select login method:'] } : type);
  await call('/api/terminal-types', { revision: 0, types: [...types, consoleType] });
  const input = { requestId: 'launch-agent', workspaceId: 'w', workspaceName: 'Fixture', name: agent.name, profile: 'shell', typeId: 'fixture', specialAgentId: agent.id };
  await assert.rejects(call('/api/terminals', { ...input, typeId: 'shell' }), /AI console/);
  await assert.rejects(call('/api/terminals', { ...input, specialAgentId: 'missing' }), /no longer exists/);
  await assert.rejects(call('/api/terminals', { ...input, typeId: 'grok', autoApproval: 'always' }), /Auto-approval/);
  for (const profile of ['antigravity', 'grok']) {
    const setup = await call<TerminalRecord>('/api/terminals', { ...input, requestId: profile + '-setup', typeId: profile });
    assert.equal(setup.profile, profile);
    for (let i = 0; i < 50; i++) {
      const sessions = await call<SessionList>('/api/sessions?workspaceId=w');
      if (sessions.terminals.find(item => item.id === setup.id)?.activity?.state === 'attention') break;
      await delay(100);
    }
    assert.equal((await call<SessionList>('/api/sessions?workspaceId=w')).terminals[0]?.activity?.state, 'attention');
    await delay(1300);
    assert.equal(existsSync(setupFile), false, 'no startup prompt or Enter into login');
    await call(`/api/terminals/${setup.id}/kill?workspaceId=w`, { runtimeId: setup.runtimeId, confirmTerminalId: setup.id });
  }
  const terminal = await call<TerminalRecord>('/api/terminals', input);
  assert.deepEqual(terminal.specialAgent, { id: agent.id, name: agent.name, icon: agent.icon });
  assert.equal(terminal.state, 'running', terminal.error);
  for (let i = 0; i < 80; i++) {
    if (existsSync(received) && readFileSync(received, 'utf8').endsWith('\r')) break;
    await delay(100);
  }
  assert.equal(readFileSync(received, 'utf8'), `\x1b[200~${agent.prompt}\x1b[201~\r`);
  // Editing/removing the preset cannot alter a running terminal or cause a retried creation to resend input.
  await tool('special_agent_update', { revision: 1, agentId, ...fields, name: 'Renamed', prompt: 'Changed' });
  assert.equal((await call<SpecialAgentList>('/api/special-agents')).agents[0]!.name, 'Renamed');
  await call('/api/special-agents', { revision: 2, agents: [] });
  const retried = await call<TerminalRecord>('/api/terminals', input);
  assert.equal(retried.id, terminal.id);
  assert.deepEqual(retried.specialAgent, terminal.specialAgent);
  await assert.rejects(call('/api/terminals', { ...input, requestId: 'new-launch' }), /no longer exists/);
  await assert.rejects(call('/api/terminals', { ...input, specialAgentId: 'other' }), /reused/);
  await delay(1000);
  assert.equal(readFileSync(received, 'utf8'), `\x1b[200~${agent.prompt}\x1b[201~\r`);
  assert.equal((await call<SessionList>('/api/sessions?workspaceId=w')).terminals.length, 1);
  // The dashboard composer uses the existing input lease and sends a reviewed prompt exactly once.
  const path = `/api/terminals/${terminal.id}`;
  const control = (client: string, action: string, data?: string, capturePrompt?: boolean) => call<{ promptWarning?: string }>(`${path}/${action}?workspaceId=w`,
    { runtimeId: terminal.runtimeId, client, commandId: crypto.randomUUID(), data, capturePrompt });
  const channel = (client: string) => ({
    read: () => call<TerminalUpdate>(`${path}/read?workspaceId=w&client=${client}&after=-1`),
    write: (data: string, capturePrompt: boolean) => control(client, 'write', data, capturePrompt),
    release: () => control(client, 'release'),
  });
  const viewer = channel('fixture-viewer');
  assert.equal((await viewer.read()).control, true);
  await assert.rejects(deliverPrompt(channel('fixture-composer'), terminal.runtimeId, 'Do not send'),
    error => error instanceof PromptDeliveryError && !error.uncertain);
  assert.equal(readFileSync(received, 'utf8'), `\x1b[200~${agent.prompt}\x1b[201~\r`);
  await viewer.release();
  await deliverPrompt(channel('fixture-composer'), terminal.runtimeId, 'Reviewed voice draft.\nCompare valuation.');
  const expected = `\x1b[200~${agent.prompt}\x1b[201~\r\x1b[200~Reviewed voice draft.\nCompare valuation.\x1b[201~\r`;
  for (let i = 0; i < 30 && readFileSync(received, 'utf8') !== expected; i++) await delay(100);
  assert.equal(readFileSync(received, 'utf8'), expected);
  assert.equal((await viewer.read()).control, true, 'composer released its input lease');
  await viewer.release();
  const liveUpdates: TerminalUpdate[] = [];
  const sharedChannel = { ...channel('fixture-inline'),
    read: async () => { const update = await call<TerminalUpdate>(`${path}/read?workspaceId=w&client=fixture-inline&after=-1`); liveUpdates.push(update); return update; },
    approval: async () => undefined, bracketedPaste: () => true,
  };
  const dictation = new TerminalDictationActions(sharedChannel, terminal.runtimeId);
  try {
    assert.equal((await sharedChannel.read()).control, true);
    await dictation.insert('Live follow-up');
    for (let i = 0; i < 30 && !liveUpdates.some(update => (update.snapshot ?? update.output ?? '').includes('LIVE_RESPONSE_READY')); i++) {
      await delay(100); await sharedChannel.read();
    }
    assert.ok(liveUpdates.some(update => (update.snapshot ?? update.output ?? '').includes('LIVE_RESPONSE_READY')), 'response reaches the normal terminal connection');
    assert.equal((await viewer.read()).control, false, 'dictation shares the terminal input lease');
    assert.equal(readFileSync(received, 'utf8'), expected + '\x1b[200~Live follow-up \x1b[201~', 'speech inserts without submitting');
    await dictation.enter();
    const finalInput = expected + '\x1b[200~Live follow-up \x1b[201~\r';
    for (let i = 0; i < 30 && readFileSync(received, 'utf8') !== finalInput; i++) await delay(100);
    assert.equal(readFileSync(received, 'utf8'), finalInput, 'manual Enter is separate from the prompt');
  } finally { await sharedChannel.release(); }
  assert.equal((await viewer.read()).control, true, 'normal terminal view releases its lease');
  await viewer.release();
});
