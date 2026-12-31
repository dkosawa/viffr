import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultTerminalTypes, formatArguments, parseArguments, parseCreate, parseTerminalTypes, terminalGraphs } from '../packages/sessions/index.ts';
import type { TerminalType } from '../packages/sessions/index.ts';
import { createHostPlatform } from '../apps/host/platform/index.ts';
import { launchType, terminalTypeViews } from '../apps/host/profiles.ts';
import { TerminalTypeStore } from '../apps/host/terminal-types.ts';
import { sendStartupInput, startupKeys } from '../apps/host/terminal-startup.ts';
import type { StartupRead } from '../apps/host/terminal-startup.ts';

const type = (change: Partial<TerminalType> = {}): TerminalType => ({ ...defaultTerminalTypes()[0]!, ...change });
test('the built-in types keep the original profile IDs so older terminals keep their icons and launch rules', () => {
  assert.deepEqual(defaultTerminalTypes().map(item => [item.id, item.command, item.profile]), [
    ['shell', '', 'shell'], ['codex', 'codex', 'codex'], ['claude', 'claude', 'claude'], ['antigravity', 'agy', 'antigravity'], ['grok', 'grok', 'grok'],
  ]);
  assert.equal(parseCreate({ requestId: 'r1', workspaceId: 'w1', profile: 'antigravity' }).profile, 'antigravity');
  assert.deepEqual(parseTerminalTypes(defaultTerminalTypes()), defaultTerminalTypes());
});
test('terminal types reject duplicate IDs, multi-line commands, bad icons and oversized startup prompts', () => {
  assert.throws(() => parseTerminalTypes([type(), type()]), /Two terminal types/);
  assert.throws(() => parseTerminalTypes([]), /between 1 and/);
  assert.throws(() => parseTerminalTypes([type({ command: 'zsh\nrm -rf /' })]), /one line/);
  assert.throws(() => parseTerminalTypes([type({ args: ['ok', 'bad\0'] })]), /invalid arguments/);
  assert.throws(() => parseTerminalTypes([type({ icon: { kind: 'image', src: 'https://example.com/x.png' } })]), /icon/);
  assert.throws(() => parseTerminalTypes([type({ icon: { kind: 'text', text: 'four' } })]), /icon/);
  assert.throws(() => parseTerminalTypes([type({ startupInput: 'x'.repeat(8001) })]), /startup prompt/);
  assert.deepEqual(parseTerminalTypes([type({ icon: { kind: 'text', text: ' 🐍 ' } })])[0]!.icon, { kind: 'text', text: '🐍' });
  assert.equal(parseTerminalTypes([type({ icon: { kind: 'image', src: 'data:image/svg+xml;base64,PHN2Zy8+' } })])[0]!.icon.kind, 'image');
  assert.equal(parseCreate({ requestId: 'r1', workspaceId: 'w1', name: 'Zsh', profile: 'shell', typeId: 'zsh' }).typeId, 'zsh');
  assert.throws(() => parseCreate({ requestId: 'r1', workspaceId: 'w1', name: 'Zsh', profile: 'shell', typeId: '../x' }), /type ID/);
});
test('arguments split on spaces and quotes without expansions, and format back losslessly', () => {
  assert.deepEqual(parseArguments(`--model gpt-5  "two words" 'it''s' a\\ b "q\\"q" $HOME *`), ['--model', 'gpt-5', 'two words', 'its', 'a b', 'q"q', '$HOME', '*']);
  assert.deepEqual(parseArguments('   '), []);
  assert.deepEqual(parseArguments(`''`), ['']);
  assert.throws(() => parseArguments('"open'), /quote/);
  for (const args of [['a b', "it's", '--x', ''], ['$HOME', '*', 'semi;colon']]) assert.deepEqual(parseArguments(formatArguments(args)), args);
});
test('a type launches its program from PATH or ~/.local/bin, and an empty command is the default shell', () => {
  const platform = createHostPlatform('linux', { env: { PATH: '/usr/bin', SHELL: '/bin/bash' }, home: '/home/test',
    executableExists: path => ['/bin/bash', '/usr/bin/zsh', '/home/test/.local/bin/aider', '/opt/tool/run'].includes(path) });
  assert.deepEqual(launchType(type(), platform), { command: '/bin/bash', args: ['-i'] });
  assert.deepEqual(launchType(type({ args: ['-l'] }), platform), { command: '/bin/bash', args: ['-l'] });
  assert.deepEqual(launchType(type({ command: 'zsh', args: ['-l'] }), platform), { command: '/usr/bin/zsh', args: ['-l'] });
  assert.deepEqual(launchType(type({ command: 'aider' }), platform), { command: '/home/test/.local/bin/aider', args: [] });
  assert.deepEqual(launchType(type({ command: '/opt/tool/run' }), platform), { command: '/opt/tool/run', args: [] });
  assert.equal(launchType(type({ command: 'bin/run' }), platform), undefined);
  const [missing] = terminalTypeViews([type({ command: 'fish' })], platform);
  assert.equal(missing!.available, false); assert.match(missing!.reason!, /fish is not installed/);
  const windows = createHostPlatform('win32', { env: {}, home: 'C:\\Users\\test', executableExists: () => true });
  assert.ok(terminalTypeViews(defaultTerminalTypes(), windows).every(item => !item.available && item.reason === windows.capabilities.terminalRuntime.reason));
});
test('the host store starts with defaults, rejects stale saves, restores defaults and preserves an unreadable file', t => {
  const root = mkdtempSync(join(tmpdir(), 'terminal-types-')); t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TerminalTypeStore(root);
  assert.deepEqual(store.list(), { version: 1, revision: 0, types: defaultTerminalTypes() });
  const zsh = type({ id: 'zsh', name: 'Zsh', command: 'zsh', startupInput: 'echo ready' });
  assert.equal(store.save({ revision: 0, types: [...defaultTerminalTypes(), zsh] }).revision, 1);
  assert.equal(new TerminalTypeStore(root).find('zsh')?.startupInput, 'echo ready');
  assert.throws(() => store.save({ revision: 0, types: [zsh] }), error => (error as { status: number }).status === 409);
  assert.deepEqual(store.save({ revision: 1, reset: true }).types, defaultTerminalTypes());
  writeFileSync(join(root, 'terminal-types.json'), '{"version":1,"revision":3,"types":[]}');
  assert.throws(() => store.list(), /preserved/);
});
function fakeTerminal(reads: Partial<StartupRead>[]) {
  let clock = 0, index = 0;
  const writes: string[] = [], log: string[] = [];
  return { writes, log, timing: { now: () => clock, sleep: async (ms: number) => { clock += ms; }, quietMs: 300, timeoutMs: 2000, pollMs: 100 },
    channel: {
      read: async () => { const read = reads[Math.min(index++, reads.length - 1)]!; log.push('read'); return { state: 'running' as const, sequence: 0, control: true, ...read }; },
      write: async (data: string) => { writes.push(data); log.push('write'); },
      release: async () => { log.push('release'); },
    } };
}
test('a startup prompt waits for the program to draw and go quiet, then types it and presses Enter separately', async () => {
  const terminal = fakeTerminal([{ sequence: 0 }, { sequence: 2 }, { sequence: 5 }, { sequence: 5 }, { sequence: 5 }, { sequence: 5 }, { sequence: 5 }]);
  assert.equal(await sendStartupInput(terminal.channel, 'line one\nline two', true, terminal.timing), 'sent');
  assert.deepEqual(terminal.writes, ['line one\rline two', '\r']);
  assert.ok(terminal.log.filter(item => item === 'read').length >= 5, 'it waits for output to stop');
  assert.equal(terminal.log.at(-1), 'release');
  assert.equal(startupKeys('a\r\nb\nc'), 'a\rb\rc');
});
test('a startup prompt is typed after the timeout, never into an exited program or without input control', async () => {
  const chatty = fakeTerminal(Array.from({ length: 40 }, (_, index) => ({ sequence: index + 1 })));
  assert.equal(await sendStartupInput(chatty.channel, 'go', false, chatty.timing), 'sent');
  assert.deepEqual(chatty.writes, ['go']);
  const exited = fakeTerminal([{ sequence: 1 }, { state: 'exited', sequence: 2 }]);
  assert.equal(await sendStartupInput(exited.channel, 'go', true, exited.timing), 'exited');
  assert.deepEqual(exited.writes, []); assert.equal(exited.log.at(-1), 'release');
  const busy = fakeTerminal([{ sequence: 1, control: false }]);
  assert.equal(await sendStartupInput(busy.channel, 'go', true, busy.timing), 'busy');
  assert.deepEqual(busy.writes, []);
});
test('a type chooses its dashboard graphs; types saved without a choice show CPU only', () => {
  assert.deepEqual(terminalGraphs(defaultTerminalTypes()[0]), { cpu: true, memory: false, tokens: false });
  const chosen = parseTerminalTypes([type({ graphs: { cpu: false, memory: true, tokens: true } })])[0]!;
  assert.deepEqual(terminalGraphs(chosen), { cpu: false, memory: true, tokens: true });
  assert.equal('graphs' in parseTerminalTypes([type()])[0]!, false);
  assert.throws(() => parseTerminalTypes([type({ graphs: { cpu: true } as never })]), /graph/);
  assert.throws(() => parseTerminalTypes([type({ graphs: { cpu: true, memory: 'no', tokens: false } as never })]), /graph/);
});
