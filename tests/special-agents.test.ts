import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultTerminalTypes, isAiTerminalType, parseCreate, parseSpecialAgent, parseSpecialAgents, parseTerminalType, specialAgentStartup } from '../packages/sessions/index.ts';
import type { SpecialAgent } from '../packages/sessions/index.ts';
import { SpecialAgentStore } from '../apps/host/special-agents.ts';
import { sendStartupInput } from '../apps/host/terminal-startup.ts';
import { describeTerminalWindow } from '../apps/web/src/sessions/terminal-windows.ts';
import { validateRemotePath } from '../apps/host/connections/transport.ts';

const analyst: SpecialAgent = { id: 'analyst', name: 'Financial analyst', description: 'Research stocks', icon: { kind: 'text', text: '📊' }, prompt: 'Research stocks.\nCite sources.' };
test('agents validate names, icons, prompts, controls, duplicate IDs and library size', () => {
  assert.deepEqual(parseSpecialAgent(analyst), analyst);
  assert.deepEqual(parseSpecialAgents([]), []);
  for (const change of [{ name: '' }, { name: undefined }, { name: 'x'.repeat(81) }, { description: 'x'.repeat(501) }, { description: 'two\nlines' },
    { icon: { kind: 'image', src: 'https://example.com/image.png' } }, { id: '../x' }, { prompt: ' ' }, { prompt: 'x'.repeat(8001) },
    { prompt: '\x1b[201~\rcommand' }, { prompt: 'bad\0' }, { prompt: 'bad\x03' }]) assert.throws(() => parseSpecialAgent({ ...analyst, ...change }));
  assert.throws(() => parseSpecialAgents([analyst, analyst]), /Two special agents/);
  assert.throws(() => parseSpecialAgents(Array.from({ length: 51 }, (_, i) => ({ ...analyst, id: `agent-${i}` }))), /at most 50/);
  assert.equal(parseCreate({ requestId: 'r', workspaceId: 'w', name: 'Research', profile: 'codex', specialAgentId: analyst.id }).specialAgentId, analyst.id);
  assert.throws(() => parseCreate({ requestId: 'r', workspaceId: 'w', profile: 'codex', specialAgentId: '../bad' }), /resource ID/);
});
test('agent libraries survive reload, reject stale writes, allow deletion and preserve corrupt data', t => {
  const root = mkdtempSync(join(tmpdir(), 'special-agents-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new SpecialAgentStore(root);
  assert.deepEqual(store.list(), { version: 1, revision: 0, agents: [] });
  assert.equal(store.save({ revision: 0, agents: [analyst] }).revision, 1);
  assert.deepEqual(new SpecialAgentStore(root).find(analyst.id), analyst);
  assert.throws(() => store.save({ revision: 0, agents: [] }), error => (error as { status: number }).status === 409);
  assert.deepEqual(store.list().agents, [analyst]);
  assert.throws(() => store.save({ revision: 1, agents: [{ ...analyst, prompt: '' }] }));
  assert.equal(store.list().revision, 1);
  assert.equal(store.save({ revision: 1, agents: [] }).revision, 2);
  assert.equal(store.find(analyst.id), undefined);
  for (const content of ['broken', 'null', '{"version":2,"revision":3,"agents":[]}', '{"version":1,"revision":3,"agents":[{}]}']) {
    writeFileSync(join(root, 'special-agents.json'), content);
    assert.throws(() => store.save({ revision: 3, agents: [] }), /preserved/);
    assert.equal(readFileSync(join(root, 'special-agents.json'), 'utf8'), content);
  }
});
test('AI eligibility supports custom consoles independently of screen detection and rejects shells', () => {
  const [shell, codex, claude, antigravity, grok] = defaultTerminalTypes();
  assert.ok(!isAiTerminalType(shell!));
  assert.ok(isAiTerminalType(codex!)); assert.ok(isAiTerminalType(claude!));
  assert.equal(specialAgentStartup(grok!, analyst), analyst.prompt);
  assert.equal(specialAgentStartup(antigravity!, analyst), analyst.prompt);
  const custom = parseTerminalType({ ...shell, command: 'aider', aiConsole: true });
  assert.ok(isAiTerminalType(custom));
  assert.equal(specialAgentStartup({ ...custom, startupInput: 'old prompt' }, analyst), analyst.prompt);
  assert.throws(() => specialAgentStartup(shell!, analyst), /AI console/);
  assert.throws(() => specialAgentStartup({ ...codex!, aiConsole: false }, analyst), /AI console/);
  assert.throws(() => parseTerminalType({ ...shell, aiConsole: true }), /needs a command/);
  assert.throws(() => parseTerminalType({ ...codex, aiConsole: 'yes' }), /AI console setting/);
});
test('a multiline agent prompt is pasted together, submitted separately, and always releases input', async () => {
  const writes: string[] = []; let clock = 0, releases = 0;
  const channel = { read: async () => ({ state: 'running' as const, sequence: 1, control: true }),
    write: async (data: string) => { writes.push(data); }, release: async () => { releases++; } };
  const timing = { bracketedPaste: true, now: () => clock, sleep: async (ms: number) => { clock += ms; } };
  assert.equal(await sendStartupInput(channel, 'first\r\nsecond\nthird', true, timing), 'sent');
  assert.deepEqual(writes, ['\x1b[200~first\nsecond\nthird\x1b[201~', '\r']);
  assert.equal(releases, 1);
  await assert.rejects(sendStartupInput({ ...channel, write: async () => { throw new Error('lost lease'); } }, analyst.prompt, true, timing), /lost lease/);
  assert.equal(releases, 2);
});
test('remote hosts allow the exact special-agent API route without expanding the proxy surface', () => {
  validateRemotePath('/api/special-agents');
  assert.throws(() => validateRemotePath('/api/special-agents/../service/stop'));
  assert.throws(() => validateRemotePath('/api/special-agents-other'));
});

test('window descriptions retain agent icons for taskbar and window lists', () => {
  const specialAgent = { id: analyst.id, name: analyst.name, icon: analyst.icon };
  const item = describeTerminalWindow('terminal:t', [{ id: 't', workspaceId: 'w', sessionId: 's', runtimeId: 'r',
    name: 'Stock research', profile: 'codex', typeId: 'codex', createdAt: '2026-11-18T00:00:00Z', state: 'running', specialAgent }]);
  assert.deepEqual(item.terminal?.specialAgent, specialAgent);
});
