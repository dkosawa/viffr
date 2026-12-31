import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { hostTransport } from '../../apps/host/mcp/transport.ts';
import { defaultTerminalTypes } from '../../packages/sessions/index.ts';
import type { ViffRecord } from '../../packages/viffs/index.ts';

// Stand-in CLIs only: no installed AI tools, sign-ins or live terminals.
test('a session starts a debate through MCP from its workspace folder and records it across a host restart', {
  timeout: 60_000, skip: process.platform === 'win32' ? 'The stand-in CLIs are #! scripts; portable debate tests run separately.' : false,
}, async t => {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>(resolve => probe.close(() => resolve()));
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'viffr-debate-host-'))), source = fileURLToPath(new URL('../..', import.meta.url)), call = hostTransport(root, port);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), WORKSPACE_DATA_DIR: root, WORKSPACE_HOST_PORT: String(port), WORKSPACE_MCP_ACCESS: 'full', WORKSPACE_MCP_WORKSPACE_ID: '', WORKSPACE_MANAGED_SERVICE: '' };
  let logs = '', host: ReturnType<typeof launch> | undefined;
  function launch() {
    const child = spawn(process.execPath, [join(source, 'apps/host/server.ts')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', data => { logs += data; }); child.stderr.on('data', data => { logs += data; }); return child;
  }
  async function begin() {
    host = launch();
    for (let i = 0; i < 100; i++) { if (host.exitCode !== null) throw new Error(logs); try { await call('/api/host'); return; } catch { await delay(100); } }
    throw new Error(logs);
  }
  async function end() {
    if (!host || host.exitCode !== null || host.signalCode !== null) return;
    const child = host, exited = new Promise<void>(resolve => child.once('exit', () => resolve())); child.kill('SIGTERM');
    await Promise.race([exited, delay(8000)]);
    if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited; }
  }
  const client = new Client({ name: 'claude-code', version: '1' });
  t.after(async () => { await client.close().catch(() => {}); await end(); rmSync(root, { recursive: true, force: true }); });
  await begin();
  await call('/api/workspace-state/create', { id: 'w', name: 'Fixture', description: '' });
  const script = (name: string, answer: string) => {
    const path = join(root, name), log = join(root, `${name}.log`), hold = join(root, `${name}.hold`);
    writeFileSync(path, `#!${process.execPath}
const fs = require('node:fs'), prompt = fs.readFileSync(0, 'utf8');
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, args: process.argv.slice(2), cwd: process.cwd(), prompt }) + '\\n');
if (fs.existsSync(${JSON.stringify(hold)})) setInterval(() => {}, 1000);
else console.log(${JSON.stringify(answer)});
`, { mode: 0o755 });
    return { path, hold, runs: () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { pid: number; args: string[]; cwd: string; prompt: string }) : [] };
  };
  const codex = script('fake-codex', 'SUMMARY: Codex disagrees\nARGUMENT:\nHere is why.'), claude = script('fake-claude', 'SUMMARY: Fresh view\nARGUMENT:\nBoth miss the cost.');
  await call('/api/terminal-types', { revision: 0, types: defaultTerminalTypes().filter(type => ['shell', 'codex', 'claude'].includes(type.id))
    .map(type => type.id === 'codex' ? { ...type, command: codex.path, args: ['--model', 'test-model', '--yolo'] } : type.id === 'claude' ? { ...type, command: claude.path } : type) });
  // The first debate sets up the workspace's folder, where the MCP bridge then runs as an agent's would.
  await call('/api/debates/start', { workspaceId: 'w', operationId: 'warmup', client: 'Test', title: 'Warm up', topic: 'Anything', rounds: 1, participants: [{ agent: 'yourself' }, { agent: 'codex' }] });
  const folder = (await call<{ rootPath: string }>('/api/sessions?workspaceId=w')).rootPath;
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(source, 'apps/host/mcp/stdio.ts')], env, cwd: folder, stderr: 'pipe' }));
  type View = { debateId: string; viffLink?: string; workspaceId: string; status: string; viff: string; turnsDone: number; yourTurn?: { turn: number }; newTurns: { speaker: string; summary: string }[] };
  async function tool<T = View>(name: string, args: Record<string, unknown>): Promise<T> {
    const result = await client.callTool({ name, arguments: args }), text = (result.content as { text: string }[])[0]!.text;
    assert.ok(!result.isError, text); return JSON.parse(text) as T;
  }
  const listed = await tool<{ agents: { agent: string; available: boolean }[] }>('debate_agents_list', {});
  assert.deepEqual(listed.agents, [{ agent: 'yourself', name: 'The session you are in, with its own context', available: true }, { agent: 'codex', name: 'Codex', available: true }, { agent: 'claude', name: 'Claude Code', available: true }]);
  writeFileSync(claude.hold, '');
  let view = await tool('debate_start', { operationId: 'debate-1', title: 'Rewrite in Rust', topic: 'Should we rewrite it in Rust?', context: 'I said no.', rounds: 1, participants: [{ agent: 'yourself' }, { agent: 'codex' }, { agent: 'claude' }] });
  assert.equal(view.workspaceId, 'w');
  view = await tool('debate_wait', { debateId: view.debateId });
  assert.equal(view.status, 'your-turn');
  view = await tool('debate_reply', { debateId: view.debateId, turn: view.yourTurn!.turn, summary: 'It works today', argument: 'A rewrite adds risk.' });
  for (let i = 0; i < 100 && !claude.runs().length; i++) await delay(100);
  assert.equal(claude.runs().length, 1, logs);
  assert.match(claude.runs()[0]!.prompt, /A rewrite adds risk[\s\S]*Here is why/);
  assert.equal(realpathSync(codex.runs()[0]!.cwd), realpathSync(folder));
  assert.ok(codex.runs()[0]!.args.includes('test-model') && !codex.runs()[0]!.args.includes('--yolo'));
  await end();
  assert.throws(() => process.kill(claude.runs()[0]!.pid, 0), /ESRCH/, 'stopping the host must end its running agent');
  rmSync(claude.hold); await begin();
  for (let i = 0; i < 10 && view.status !== 'awaiting-result'; i++) view = await tool('debate_wait', { debateId: view.debateId, seen: 3, waitMs: 2000 });
  assert.equal(view.status, 'awaiting-result', logs); assert.equal(claude.runs().length, 2);
  view = await tool('debate_finish', { debateId: view.debateId, summary: 'Keep it as it is', result: '## Verdict\n\nNo rewrite.' });
  assert.equal(view.status, 'complete'); assert.equal(view.viff, 'Debate - Rewrite in Rust.viff');
  assert.equal(view.viffLink, '[Debate - Rewrite in Rust.viff](./Debate%20-%20Rewrite%20in%20Rust.viff)');
  const sessions = await call<{ debates: { id: string; status: string; summary?: string }[] }>('/api/sessions?workspaceId=w');
  const update = sessions.debates.find(item => item.id === view.debateId);
  assert.equal(update?.status, 'complete');
  assert.equal(update?.summary, 'Keep it as it is');
  const record = await call<ViffRecord>(`/api/viffs/read?workspaceId=w&path=${encodeURIComponent(view.viff)}`);
  assert.deepEqual(record.entries.map(entry => entry.meta?.summary).reverse(), ['Debate: Should we rewrite it in Rust?', 'Round 1 - Claude Code (this session): It works today', 'Round 1 - Codex: Codex disagrees', 'Round 1 - Claude Code: Fresh view', 'Final result: Keep it as it is']);
});
