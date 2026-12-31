import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { agentCommand, defaultChoice, typeModel } from '../apps/host/debates/agents.ts';
import { parseAnswer, transcript } from '../apps/host/debates/format.ts';
import type { Debate } from '../apps/host/debates/format.ts';
import { DebateService } from '../apps/host/debates/service.ts';
import type { DebateHost } from '../apps/host/debates/service.ts';
import { clientLabel } from '../apps/host/debates/mcp-tools.ts';
import { createViffrMcpServer } from '../apps/host/mcp/server.ts';
import { HostRequestError } from '../apps/host/mcp/transport.ts';
import type { HostCall } from '../apps/host/mcp/transport.ts';
import { agentScope, runAgent, AgentTimeout } from '../apps/host/platform/agent-run.ts';
import type { AgentRun } from '../apps/host/platform/index.ts';
import { ViffService } from '../apps/host/viffs/service.ts';
import { WorkspaceDirectories } from '../apps/host/workspace-directories.ts';
import { defaultTerminalTypes } from '../packages/sessions/index.ts';

type Run = (input: AgentRun, call: number) => Promise<string> | string;
function fixture(t: TestContext, run: Run) {
  const root = mkdtempSync(join(tmpdir(), 'viffr-debates-')), folder = join(root, 'workspace'); mkdirSync(folder);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const calls: AgentRun[] = []; let queue: Promise<unknown> = Promise.resolve();
  const host: DebateHost = {
    dataRoot: root, folder: () => folder,
    types: () => defaultTerminalTypes().map(type => type.id === 'grok' ? { ...type, available: false, reason: 'grok is not installed' } : { ...type, available: true, resolvedCommand: `/bin/${type.id}` }),
    specialAgents: () => [{ id: 'skeptic', name: 'Skeptic', description: 'Doubts everything', icon: { kind: 'text', text: 'S' }, prompt: 'Question every claim.' }],
    mutate: work => { const next = queue.then(work); queue = next.catch(() => {}); return next; },
    run: async input => { calls.push(input); return run(input, calls.length); },
  };
  return { root, folder, host, calls, service: new DebateService(host), viffs: new ViffService(folder) };
}
const start = { workspaceId: 'w', operationId: 'op-1', client: 'Claude Code', title: 'Postgres or SQLite?', topic: 'Should we use Postgres or SQLite?', context: 'One small server.' };
const say = (text: string) => `SUMMARY: ${text}\nARGUMENT:\nBecause **${text}**.`;
async function until(service: DebateService, id: string, done: (view: Awaited<ReturnType<DebateService['wait']>>) => boolean) {
  let view = await service.wait(id, undefined, 0, 0);
  for (let i = 0; i < 200 && !done(view); i++) { await new Promise(resolve => setTimeout(resolve, 5)); view = await service.wait(id, undefined, 0, 0); }
  assert.ok(done(view), JSON.stringify(view)); return view;
}

test('the calling session and another agent alternate for the chosen rounds, and everything lands in one named viff', async t => {
  const f = fixture(t, (_input, call) => say(`codex point ${call}`));
  const begun = await f.service.start({ ...start, rounds: 2, participants: [{ agent: 'yourself' }, { agent: 'codex' }] });
  assert.equal(begun.viff, 'Debate - Postgres or SQLite.viff');
  for (const round of [1, 2]) {
    const mine = await until(f.service, begun.debateId, view => view.status === 'your-turn');
    assert.equal(mine.yourTurn?.round, round); assert.match(mine.yourTurn!.task, round === 1 ? /opening round/ : /final round/);
    const reply = { debateId: begun.debateId, turn: mine.yourTurn!.turn, summary: `my point ${round}`, argument: `Full argument ${round}` };
    await f.service.reply(reply); await f.service.reply(reply);
    await assert.rejects(f.service.reply({ ...reply, argument: 'Something else' }), /isn’t your turn/);
  }
  const view = await until(f.service, begun.debateId, item => item.status === 'awaiting-result');
  assert.deepEqual(view.newTurns.map(turn => [turn.round, turn.speaker, turn.summary]), [[1, 'Claude Code (this session)', 'my point 1'], [1, 'Codex', 'codex point 1'],
    [2, 'Claude Code (this session)', 'my point 2'], [2, 'Codex', 'codex point 2']]);
  assert.match(f.calls[1]!.input!, /Full argument 2/); assert.match(f.calls[0]!.input!, /One small server/); assert.equal(f.calls[0]!.cwd, f.folder);
  const result = { debateId: begun.debateId, summary: 'SQLite is enough for now', result: 'Move when writes conflict.' };
  assert.equal((await f.service.finish(result)).status, 'complete'); await f.service.finish(result);
  const entries = (await f.viffs.read(begun.viff)).entries;
  assert.equal(entries.length, 6);
  assert.deepEqual(new Set(entries.map(item => item.meta?.author.name)), new Set(['Claude Code (this session)', 'Codex']));
  const last = await f.viffs.entry(begun.viff, entries.find(item => item.name.startsWith('Final result'))!.name);
  for (const text of ['SQLite is enough', 'Move when writes conflict', 'codex point 1', 'my point 2']) assert.ok(last.description!.text.includes(text), text);
  assert.deepEqual(readdirSync(join(f.root, 'debates')).filter(name => name.endsWith('.prompt')), []);
});

test('starting is safe to retry, and bad choices fail before anything is created', async t => {
  const f = fixture(t, () => say('x')), participants = [{ agent: 'yourself' }, { agent: 'codex' }];
  const first = await f.service.start({ ...start, participants });
  assert.equal((await f.service.start({ ...start, participants })).debateId, first.debateId);
  await assert.rejects(f.service.start({ ...start, topic: 'Other', participants }), /different debate/);
  assert.equal((await f.service.start({ ...start, operationId: 'op-2', participants })).viff, 'Debate - Postgres or SQLite (2).viff');
  for (const [change, message] of [
    [{ participants: [{ agent: 'codex' }] }, /2–5/], [{ participants: [{ agent: 'yourself' }, { agent: 'yourself' }] }, /once/],
    [{ participants: [{ agent: 'codex' }, { agent: 'grok' }] }, /not installed/], [{ participants: [{ agent: 'codex' }, { agent: 'shell' }] }, /can’t take part/],
    [{ participants: [{ agent: 'codex' }, { agent: 'missing' }] }, /No agent/], [{ participants: [{ agent: 'codex' }, { agent: 'claude', model: '--dangerous' }] }, /model/],
    [{ participants, rounds: 11 }, /rounds/], [{ participants, rounds: 1.5 }, /rounds/], [{ participants, topic: ' ' }, /topic/],
  ] as const) await assert.rejects(f.service.start({ ...start, operationId: 'op-3', ...change }), message);
  assert.equal((await f.viffs.list()).length, 2);
  const listed = f.service.agents();
  assert.deepEqual(listed.agents.map(item => [item.agent, item.available]), [['yourself', true], ['codex', true], ['claude', true], ['antigravity', true], ['grok', false]]);
});

test('an agent that keeps failing is retried once, recorded and dropped without losing the debate', async t => {
  const f = fixture(t, input => { if (input.command.endsWith('codex')) throw new Error('Not signed in'); return say('fine'); });
  const three = await f.service.start({ ...start, rounds: 2, participants: [{ agent: 'claude' }, { agent: 'codex' }, { agent: 'claude', specialAgentId: 'skeptic', stance: 'Neither' }] });
  const view = await until(f.service, three.debateId, item => item.status === 'awaiting-result');
  assert.equal(f.calls.filter(call => call.command.endsWith('codex')).length, 2);
  assert.deepEqual(view.newTurns.map(turn => turn.speaker), ['Claude Code', 'Codex', 'Skeptic (Claude Code)', 'Claude Code', 'Skeptic (Claude Code)']);
  assert.match(view.participants[1]!.dropped!, /Not signed in/);
  assert.match(f.calls.at(-1)!.input!, /Question every claim/); assert.match(f.calls.at(-1)!.input!, /Neither/);
  const pair = await f.service.start({ ...start, operationId: 'op-2', participants: [{ agent: 'codex' }, { agent: 'claude' }] });
  const failed = await until(f.service, pair.debateId, item => item.status === 'failed');
  assert.match(failed.note!, /Not signed in/);
});

test('stopping ends the running agent, and a restart takes an interrupted turn again', async t => {
  const hang: Run = input => new Promise((_resolve, reject) => input.signal.addEventListener('abort', () => reject(new Error('Stopped.')), { once: true }));
  let answer = false;
  const f = fixture(t, input => answer ? say('back') : hang(input, 0)), participants = [{ agent: 'codex' }, { agent: 'claude' }];
  const stopped = await f.service.start({ ...start, participants });
  await until(f.service, stopped.debateId, () => f.calls.length === 1);
  assert.equal((await f.service.stop({ debateId: stopped.debateId })).status, 'stopped');
  const open = await f.service.start({ ...start, operationId: 'op-2', rounds: 1, participants });
  await until(f.service, open.debateId, () => f.calls.length === 2);
  await f.service.close();
  answer = true;
  const restarted = new DebateService(f.host); restarted.resume();
  const view = await until(restarted, open.debateId, item => item.status === 'awaiting-result');
  assert.equal(view.newTurns.length, 2); assert.ok(view.newTurns.every(turn => !turn.failed));
  assert.equal((await restarted.wait(stopped.debateId, undefined, 0, 0)).status, 'stopped');
  await assert.rejects(restarted.wait(open.debateId, 'another-workspace', 0, 0), /No such debate/);
});

test('a turn that took the host down twice is not tried a third time', async t => {
  const f = fixture(t, () => say('fine'));
  const begun = await f.service.start({ ...start, participants: [{ agent: 'yourself' }, { agent: 'codex' }] });
  await until(f.service, begun.debateId, view => view.status === 'your-turn');
  const path = join(f.root, 'debates', `${begun.debateId}.json`), saved = JSON.parse(readFileSync(path, 'utf8')) as Debate;
  writeFileSync(path, JSON.stringify({ ...saved, status: 'running', slot: 1, attempts: 2 }));
  const restarted = new DebateService(f.host); restarted.resume();
  await until(restarted, begun.debateId, view => view.status === 'failed'); assert.equal(f.calls.length, 0);
});

test('answers are split into summary and argument, and kept whole when an agent ignores the form', () => {
  assert.deepEqual(parseAnswer('I’ll check the file first.\n\n**SUMMARY:** Short point\n\n**ARGUMENT:**\n\nLong *text*\nSummary: not this'), { summary: 'Short point', argument: 'Long *text*\nSummary: not this' });
  assert.deepEqual(parseAnswer('Just an opinion. And more.'), { summary: 'Just an opinion.', argument: 'Just an opinion. And more.' });
  assert.throws(() => parseAnswer(' \n'), /empty/);
  const turns = [1, 2, 3].map(round => ({ turn: round, round, speaker: 'A', summary: `s${round}`, argument: `full${round}`, at: '' }));
  const text = transcript({ turns } as unknown as Debate, 3);
  assert.ok(text.includes('Summary: s1') && !text.includes('full1') && text.includes('full2') && text.includes('full3'));
});

test('every CLI is launched without write access, connected apps or MCP servers, and only a model carries over', t => {
  const has = (args: string[], ...values: string[]) => values.every((value, i) => args[args.indexOf(values[0]!) + i] === value);
  const claude = agentCommand('claude', 'p', 'f', { model: 'opus' }), codex = agentCommand('codex', 'p', 'f', { effort: 'high' }), grok = agentCommand('grok', 'p', 'f', {}), agy = agentCommand('antigravity', 'p', 'f', {});
  assert.ok(claude.args.includes('--restricted') && claude.args.includes('--strict-mcp-config') && has(claude.args, '--tools', 'Read,Grep,Glob,WebSearch') && has(claude.args, '--model', 'opus'));
  assert.ok(codex.args.includes('--ignore-user-config') && has(codex.args, '--sandbox', 'read-only') && has(codex.args, '--disable', 'apps') && codex.args.includes('model_reasoning_effort="high"'));
  assert.ok(has(grok.args, '--sandbox', 'read-only') && has(grok.args, '--deny', 'MCPTool') && grok.input === undefined && has(grok.args, '--prompt-file', 'f'));
  const deny = JSON.parse(agy.args[agy.args.indexOf('--settings') + 1]!).permissions.deny;
  for (const rule of ['write_file(*)', 'command(*)', 'mcp(*)']) assert.ok(deny.includes(rule));
  assert.equal(agy.answer('{"event":"init"}\nnoise\n{"event":"result","result":{"status":"SUCCESS","response":"hi"}}\n'), 'hi');
  assert.throws(() => agy.answer('{"event":"result","result":{"status":"ERROR","error":"quota"}}'), /quota/);
  assert.throws(() => agentCommand('shell', 'p', 'f', {}), /can’t debate/);
  assert.equal(typeModel(['--dangerously-skip-permissions', '--model', 'sonnet']), 'sonnet'); assert.equal(typeModel(['--model=opus']), 'opus'); assert.equal(typeModel(['--model', '--yolo']), undefined);
  const home = mkdtempSync(join(tmpdir(), 'viffr-debate-home-')); t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, '.codex')); writeFileSync(join(home, '.codex', 'config.toml'), 'model = "gpt-x"\nmodel_reasoning_effort = "high"\n[profiles.other]\nmodel = "wrong"\n');
  assert.deepEqual(defaultChoice('codex', {}, home), { model: 'gpt-x', effort: 'high' }); assert.deepEqual(defaultChoice('claude', {}, home), {});
});

test('agent runs pass the prompt on stdin, report failures, time out and stop', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'viffr-agent-run-')); t.after(() => rmSync(cwd, { recursive: true, force: true }));
  // No scope here: this covers the process handling every OS shares.
  const run = (code: string, options: Partial<AgentRun> = {}) => runAgent({ command: process.execPath, args: ['-e', code], cwd, signal: new AbortController().signal, timeoutMs: 20_000, ...options }, () => undefined);
  assert.equal(await run('process.stdin.pipe(process.stdout)', { input: 'héllo "quoted" $HOME' }), 'héllo "quoted" $HOME');
  await assert.rejects(run('console.error("Please sign in"); process.exit(3)'), /Please sign in/);
  await assert.rejects(run('setInterval(() => {}, 1000)', { timeoutMs: 200 }), AgentTimeout);
  const controller = new AbortController(), running = run('setInterval(() => {}, 1000)', { signal: controller.signal });
  setTimeout(() => controller.abort(), 100); await assert.rejects(running, /Stopped/);
  assert.deepEqual(agentScope('darwin', '/usr/bin/systemd-run', { command: 'x', args: ['a'] }, 1000), { command: 'x', args: ['a'] });
  const scoped = agentScope('linux', '/usr/bin/systemd-run', { command: 'x', args: ['--a b'] }, 1000);
  assert.equal(scoped.command, '/usr/bin/systemd-run'); assert.deepEqual(scoped.args.slice(-3), ['--', 'x', '--a b']); assert.ok(scoped.args.some(arg => arg.startsWith('MemoryMax='))); assert.ok(scoped.args.includes('RuntimeMaxSec=61'));
});

test('a path is matched to the workspace that holds it', t => {
  const root = mkdtempSync(join(tmpdir(), 'viffr-containing-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const directories = new WorkspaceDirectories(root), one = directories.ensure('w1', 'App'), two = directories.ensure('w2', 'App two');
  mkdirSync(join(one, 'src'));
  assert.equal(directories.containing(join(one, 'src')), 'w1'); assert.equal(directories.containing(two), 'w2');
  for (const path of [root, 'src', join(one, 'missing')]) assert.equal(directories.containing(path), undefined);
});

test('MCP debate tools respect access presets and scope, name the caller and explain an older host', async t => {
  const requests: { path: string; input?: unknown }[] = []; let missing = false;
  const call: HostCall = async <T>(path: string, input?: unknown) => { requests.push({ path, input }); if (missing) throw new HostRequestError('Unknown endpoint', 404); return {} as T; };
  const connect = async (access: 'full' | 'read-only' | 'viffs', scope?: string) => {
    const server = createViffrMcpServer(call, scope, access, '/work/app'), client = new Client({ name: 'codex-mcp-client', version: '1' });
    const [left, right] = InMemoryTransport.createLinkedPair(); await server.connect(right); await client.connect(left);
    t.after(async () => { await client.close(); await server.close(); }); return client;
  };
  const names = async (client: Client) => (await client.listTools()).tools.map(tool => tool.name).filter(name => name.startsWith('debate')).sort();
  const full = await connect('full');
  assert.equal((await names(full)).length, 7);
  assert.deepEqual(await names(await connect('read-only')), ['debate_agents_list', 'debate_wait', 'debates_list']); assert.deepEqual(await names(await connect('viffs')), []);
  const args = { operationId: 'o', title: 'T', topic: 'Topic', participants: [{ agent: 'yourself' }, { agent: 'claude' }] };
  assert.ok(!(await full.callTool({ name: 'debate_start', arguments: args })).isError);
  assert.deepEqual(requests.pop(), { path: '/api/debates/start', input: { ...args, context: '', rounds: 2, workspaceId: undefined, cwd: '/work/app', client: 'Codex', scope: undefined } });
  const scoped = await connect('full', 'w1');
  assert.equal((await scoped.callTool({ name: 'debate_start', arguments: { ...args, workspaceId: 'w2' } })).isError, true); assert.equal(requests.length, 0);
  await scoped.callTool({ name: 'debate_wait', arguments: { debateId: 'd' } }); assert.match(requests.pop()!.path, /scope=w1/);
  await scoped.callTool({ name: 'debate_stop', arguments: { debateId: 'd' } }); assert.equal((requests.pop()!.input as { scope: string }).scope, 'w1');
  missing = true;
  assert.match(JSON.stringify((await full.callTool({ name: 'debate_agents_list', arguments: {} })).content), /restart Viffr/);
  assert.equal(clientLabel('claude-code'), 'Claude Code'); assert.equal(clientLabel('Dots'), 'Dots'); assert.equal(clientLabel(), 'AI client');
});

test('independent openings stay out of prompts, progress, waits and the viff until everyone answers', async t => {
  const f = fixture(t, (_, call) => say('argument ' + call));
  const participants = [{ agent: 'codex' }, { agent: 'claude' }, { agent: 'yourself' }];
  const { debateId, viff } = await f.service.start({ ...start, participants });
  const first = await f.service.wait(debateId, 'w', 0, 5000);
  assert.equal(first.yourTurn?.turn, 3);
  assert.equal(first.turnsDone, 0);
  assert.deepEqual(first.newTurns, []);
  assert.doesNotMatch(f.calls[1]!.input!, /argument 1/);
  assert.equal(f.service.list('w').debates[0]!.turnsDone, 0);
  assert.equal(f.service.progressFor('w')[0]!.summary, undefined);
  assert.equal(f.service.progressFor('other').length, 0);
  assert.match(first.progress, /Round 1 of 2.*Independent openings/);
  assert.equal((await f.viffs.read(viff)).entries.length, 1);
  await assert.rejects(f.service.start({ ...start, participants, independentOpenings: false }), /different debate/);
  const answer = { debateId, turn: 3, summary: 'my opener', argument: 'third argument' };
  const accepted = await f.service.reply(answer);
  const revealed = await f.service.wait(debateId, 'w', accepted.turnsDone, 5000);
  assert.deepEqual(revealed.newTurns.slice(0, 3).map(turn => turn.turn), [1, 2, 3]);
  const last = await until(f.service, debateId, view => view.status === 'your-turn');
  assert.match(f.calls[2]!.input!, /argument 1[\s\S]*argument 2[\s\S]*third argument/);
  assert.match(last.yourTurn!.task, /what evidence/);
  assert.equal((await f.viffs.read(viff)).entries.length, 6);
  assert.equal((await f.service.reply({ ...answer, turn: 6 })).status, 'awaiting-result');
});

test('long polls wake with the next action after a sequential turn or the last agent', async t => {
  const f = fixture(t, () => say('ready'));
  const participants = [{ agent: 'codex' }, { agent: 'yourself' }, { agent: 'claude' }];
  const { debateId } = await f.service.start({ ...start, participants, rounds: 1 });
  const next = await f.service.wait(debateId, 'w', 0, 5000);
  assert.equal(next.status, 'your-turn');
  assert.equal(next.newTurns.length, 1);
  const sent = await f.service.reply({ debateId, turn: 2, summary: 'second', argument: 'another view' });
  const end = await f.service.wait(debateId, 'w', sent.turnsDone, 5000);
  assert.equal(end.status, 'awaiting-result');
  assert.match(f.calls[1]!.input!, /another view/);
  assert.equal(end.newTurns[0]!.turn, 3);
});

test('a follow-up snapshots only a completed debate in the same workspace and delays its verdict', async t => {
  const f = fixture(t, () => say('fresh'));
  const participants = [{ agent: 'yourself' }, { agent: 'codex' }];
  const original = await f.service.start({ ...start, title: 'Scale (2)', participants, rounds: 1 });
  const debateId = original.debateId;
  const revisit = { ...start, participants, operationId: 'follow', previousDebateId: debateId };
  await assert.rejects(f.service.start(revisit), /completed/);
  await f.service.reply({ debateId, turn: 1, summary: 'former point', argument: 'an earlier view' });
  await until(f.service, debateId, view => view.status === 'awaiting-result');
  const complete = await f.service.finish({ debateId, summary: 'keep it', result: 'Original verdict' });
  assert.equal(complete.viffLink, '[Debate - Scale (2).viff](./Debate%20-%20Scale%20%282%29.viff)');
  assert.ok(complete.next.includes(complete.viffLink));
  assert.equal(f.service.progressFor('w')[0]!.summary, 'keep it');
  await assert.rejects(f.service.start({ ...revisit, workspaceId: 'other' }), /No such debate/);
  const follow = await f.service.start(revisit);
  assert.equal(follow.previousDebate, undefined);
  const setup = (await f.viffs.read(follow.viff)).entries[0]!;
  assert.doesNotMatch((await f.viffs.entry(follow.viff, setup.name)).description!.text, /Original verdict/);
  await f.service.reply({ debateId: follow.debateId, turn: 1, summary: 'new', argument: 'my new opening' });
  const second = await f.service.wait(follow.debateId, 'w', 0, 5000);
  assert.equal(second.yourTurn?.round, 2);
  assert.doesNotMatch(f.calls[1]!.input!, /Original verdict|my new opening/);
  assert.match(second.previousDebate!.snapshot, /Original verdict[\s\S]*former point/);
  assert.equal((await f.viffs.read(follow.viff)).entries.length, 4);
  await f.service.reply({ debateId: follow.debateId, turn: 3, summary: 'new', argument: 'revised' });
  await until(f.service, follow.debateId, view => view.status === 'awaiting-result');
  assert.match(f.calls[2]!.input!, /Original verdict/);
  const sequential = await f.service.start({ ...revisit, operationId: 'sequential', independentOpenings: false });
  assert.match(sequential.previousDebate!.snapshot, /Original verdict/);
});

test('stopping after a restart publishes pending openings once, including a failed opener', async t => {
  const f = fixture(t, input => { if (input.command.endsWith('codex')) throw new Error('Unavailable'); return say('other opening'); });
  const started = await f.service.start({ ...start, participants: [{ agent: 'codex' }, { agent: 'claude' }, { agent: 'yourself' }] });
  const { debateId, viff } = started;
  await until(f.service, debateId, view => view.status === 'your-turn');
  await f.service.close();
  const resumed = new DebateService(f.host); resumed.resume();
  assert.equal((await resumed.wait(debateId, 'w', 0, 0)).turnsDone, 0);
  assert.equal((await resumed.stop({ debateId })).turnsDone, 2);
  await resumed.stop({ debateId });
  assert.equal((await f.viffs.read(viff)).entries.length, 4);
  const early = await resumed.start({ ...start, operationId: 'early', participants: [{ agent: 'codex' }, { agent: 'yourself' }] });
  const failed = await until(resumed, early.debateId, view => view.status === 'failed');
  assert.equal(failed.newTurns[0]?.failed, true);
  assert.equal((await f.viffs.read(early.viff)).entries.length, 3);
});

test('saved multi-round debates without the new options keep their sequential behavior', async t => {
  const f = fixture(t, () => say('response'));
  const participants = [{ agent: 'yourself' }, { agent: 'codex' }];
  const { debateId } = await f.service.start({ ...start, participants });
  await f.service.close();
  const path = join(f.root, 'debates', debateId + '.json');
  const saved = JSON.parse(readFileSync(path, 'utf8')) as Debate;
  delete saved.sealed;
  delete saved.independentOpenings;
  const { createHash } = await import('node:crypto');
  saved.fingerprint = createHash('sha256').update(JSON.stringify([start.topic, start.title, start.context, 2, participants])).digest('hex');
  writeFileSync(path, JSON.stringify(saved));
  const resumed = new DebateService(f.host); resumed.resume();
  const retry = await resumed.start({ ...start, participants });
  assert.equal(retry.independentOpenings, false);
  await resumed.reply({ debateId, turn: 1, summary: 'legacy', argument: 'immediately visible' });
  await until(resumed, debateId, view => view.status === 'your-turn');
  assert.match(f.calls[0]!.input!, /immediately visible/);
});
