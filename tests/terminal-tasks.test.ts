import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TerminalTasks } from '../apps/host/terminal-tasks.ts';
import { visiblePrompt } from '../apps/host/prompt-text.ts';
import { terminalActivity } from '../packages/sessions/index.ts';
import type { TerminalActivity } from '../packages/sessions/index.ts';
import { MAX_TASK_TITLE, promptKind, taskDuration, taskTitle } from '../packages/session-tasks/index.ts';

const activity = (state: TerminalActivity['state']): TerminalActivity => ({ state, source: 'screen', observedAt: 0 });
function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'terminal-tasks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'runtimes', 'r'), { recursive: true });
  return { root, tasks: new TerminalTasks(root) };
}

test('a title drops small talk, keeps file names whole and stays on one line', () => {
  assert.equal(taskTitle('Okay, can you please fix the login\n  bug in server.ts? It fails on Safari.'), 'Fix the login bug in server.ts?');
  assert.equal(taskTitle('Fix it. The header overlaps the terminal.'), 'Fix it. The header overlaps the terminal');
  assert.equal(taskTitle('okay'), 'Okay');
  const long = taskTitle('Rework the settings page '.repeat(20));
  assert.ok(long.length <= MAX_TASK_TITLE && long.endsWith('…'));
});
test('short replies and bare slash commands are not new tasks', () => {
  for (const text of ['yes', 'Proceed.', 'Yes, go ahead please', 'Sounds good!', '1', '2. Allow for this session']) assert.equal(promptKind(text), 'reply', text);
  for (const text of ['commit and push', 'Yes, but rename it first', '/review the last commit', 'なおして']) assert.equal(promptKind(text), 'task', text);
  assert.equal(promptKind('/model'), 'command'); assert.equal(promptKind('/clear'), 'clear');
});
test('a task moves through working, needs you and finished, and survives a host restart', t => {
  const { root, tasks } = fixture(t);
  assert.equal(tasks.observe('r', activity('working'), 0), undefined);
  tasks.submitted('r', 'Fix the login bug on Safari', 1000);
  assert.equal(tasks.observe('r', activity('working'), 2000)?.state, 'working');
  assert.equal(tasks.observe('r', activity('attention'), 3000)?.state, 'attention');
  assert.equal(tasks.observe('r', activity('output'), 4000)?.state, 'working');
  tasks.observe('r', activity('working'), 5000);
  assert.equal(tasks.observe('r', activity('quiet'), 61_000)?.state, 'working', 'one idle reading is not enough');
  const done = tasks.observe('r', activity('quiet'), 63_500);
  assert.equal(done?.state, 'finished'); assert.equal(done?.finishedAt, 61_000);
  assert.equal(tasks.unfinished('r'), false);
  assert.deepEqual(new TerminalTasks(root).observe('r', activity('quiet'), 90_000), done);
});
test('an idle console that keeps repainting still finishes, and early silence is not mistaken for the end', t => {
  const { tasks } = fixture(t);
  tasks.submitted('r', 'Explain the startup sequence', 0);
  assert.equal(tasks.observe('r', activity('quiet'), 4000)?.state, 'working');
  assert.equal(tasks.observe('r', activity('quiet'), 9000)?.state, 'working');
  tasks.observe('r', activity('working'), 10_000);
  for (let now = 11_000; now < 31_000; now += 1000) assert.equal(tasks.observe('r', activity('output'), now)?.state, 'working');
  assert.equal(tasks.observe('r', activity('output'), 31_000)?.state, 'finished');
});
test('replies keep the title but restart the clock, and /clear removes the header', t => {
  const { tasks } = fixture(t);
  tasks.submitted('r', 'yes', 0);
  assert.equal(tasks.observe('r', activity('quiet'), 0), undefined);
  tasks.submitted('r', 'Plan the release notes', 1000);
  const first = tasks.observe('r', activity('working'), 1000)!;
  tasks.submitted('r', '/model', 2000);
  assert.equal(tasks.observe('r', activity('working'), 2000)?.id, first.id);
  tasks.submitted('r', 'Proceed', 5000);
  const next = tasks.observe('r', activity('working'), 5000)!;
  assert.equal(next.title, first.title); assert.equal(next.startedAt, 5000); assert.notEqual(next.id, first.id);
  tasks.submitted('r', '/clear', 6000);
  assert.equal(tasks.observe('r', activity('working'), 6000), undefined);
});
test('later background work is timed anew, a brief pause is not', t => {
  const { tasks } = fixture(t);
  tasks.submitted('r', 'Run the whole test suite', 0);
  tasks.observe('r', activity('working'), 0); tasks.observe('r', activity('quiet'), 1000); tasks.observe('r', activity('quiet'), 4000);
  assert.equal(tasks.observe('r', activity('working'), 9000)?.startedAt, 0);
  tasks.observe('r', activity('quiet'), 10_000); tasks.observe('r', activity('quiet'), 13_000);
  const again = tasks.observe('r', activity('working'), 500_000);
  assert.equal(again?.startedAt, 500_000); assert.equal(again?.finishedAt, undefined);
});
test('a damaged or missing task file never blocks input or the session list', t => {
  const { root, tasks } = fixture(t);
  writeFileSync(join(root, 'runtimes', 'r', 'task.json'), 'broken');
  assert.equal(tasks.observe('r', activity('working'), 0), undefined);
  tasks.submitted('gone', 'Tidy the settings page', 0);
  assert.equal(tasks.observe('gone', activity('working'), 0)?.title, 'Tidy the settings page');
});
test('Claude Code prompts are captured behind its no-break space', () => {
  const line = (text: string) => ({ text, wrapped: false });
  const rows = [line('────────'), line('❯\u00a0Add a header that'), line('  shows progress'), line('────────')];
  assert.equal(visiblePrompt('claude', rows, 2, 16)?.text, 'Add a header that\nshows progress');
  assert.equal(visiblePrompt('claude', [line('❯\u00a0Try "fix lint"')], 0, 2), null);
});
test('tool questions need the user, while prose about permission does not', () => {
  const codex = '  Allow the viffr MCP server to run tool "viff_entry_create"?\n\n  › 1. Allow      Run the tool and continue\n    2. Cancel     Cancel this tool call\n  enter to submit | esc to cancel\n';
  const asked = terminalActivity('codex', 'running', 9000, codex, 0);
  assert.equal(asked.state, 'attention'); assert.equal(asked.request, undefined);
  const claude = (screen: string) => terminalActivity('claude', 'running', 9000, screen, 0).state;
  assert.equal(claude('Which one?\n❯ 1. Header\n  2. Card\nEnter to select · ↑/↓ to navigate · Esc\nto cancel'), 'attention');
  assert.equal(claude('● Yes, it asks for permission first.\n❯\u00a0\n  auto mode on · esc to interrupt'), 'working');
});
test('durations stay short', () => {
  assert.deepEqual([-5, 42_000, 300_000, 3_600_000, 4_320_000].map(taskDuration), ['0s', '42s', '5m', '1h', '1h 12m']);
});
