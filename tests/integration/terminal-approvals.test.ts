import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TerminalApprovals } from '../../apps/host/terminal-approvals.ts';
import type { TerminalRecord, TerminalUpdate } from '../../packages/sessions/index.ts';

const prompt = 'Would you like to run the following command?\r\n  node build.js\r\n› 1. Yes, proceed (y)\r\n  2. No, and tell Codex what to do differently (esc)';
function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'viffr-approvals-'));
  mkdirSync(join(root, 'runtimes', 'r'), { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let now = 0, writes = 0;
  const record: TerminalRecord = { id: 't', workspaceId: 'w', runtimeId: 'r', sessionId: 's', profile: 'codex', name: 'Codex', state: 'running', createdAt: '', autoApproval: { mode: 'always' } };
  const snapshot: TerminalUpdate = { version: 1, runtimeId: 'r', sequence: 1, cols: 100, rows: 24, state: 'running', control: true, snapshot: prompt };
  const store = new TerminalApprovals(root, () => now);
  const channel = { read: async () => ({ ...snapshot }), enter: async () => { writes++; } };
  return { root, record, snapshot, channel, store, writes: () => writes, tick: () => { now += 1100; }, now: () => now,
    check: () => store.check(() => record, channel) };
}
test('a stable live approval sends one Enter, survives restart without repeating, and rearms after the menu disappears', async t => {
  const f = fixture(t);
  await f.check(); assert.equal(f.writes(), 0);
  f.tick(); await f.check(); assert.equal(f.writes(), 1);
  f.tick(); await f.check(); assert.equal(f.writes(), 1);
  const restored = new TerminalApprovals(f.root, f.now);
  await restored.check(() => f.record, f.channel); f.tick(); await restored.check(() => f.record, f.channel);
  assert.equal(f.writes(), 1);
  f.snapshot.snapshot = 'Working…'; f.tick(); await f.check(); f.tick(); await f.check();
  f.snapshot.snapshot = prompt; f.tick(); await f.check(); f.tick(); await f.check();
  assert.equal(f.writes(), 2);
});
test('reflow never repeats Enter and long commands that differ beyond the display summary stay distinct', async t => {
  const f = fixture(t);
  const preview = Array(16).fill('  ' + 'sample '.repeat(10)).join('\r\n');
  const menu = prompt.replace('node build.js', '$ node run.mjs\r\n' + preview + '\r\n  first.json');
  f.snapshot.snapshot = menu;
  await f.check(); f.tick(); await f.check(); assert.equal(f.writes(), 1);
  f.snapshot.snapshot = menu.replace('node run.mjs', 'node\r\n  run.mjs');
  f.tick(); await f.check(); f.tick(); await f.check(); assert.equal(f.writes(), 1);
  f.snapshot.snapshot = menu.replace('first.json', 'second.json');
  f.tick(); await f.check(); f.tick(); await f.check(); assert.equal(f.writes(), 2);
});
test('the prior host approval fingerprint still prevents an ambiguous retry after an upgrade', async t => {
  const f = fixture(t);
  const fingerprint = createHash('sha256').update('\nWould you like to run the following command?\nnode build.js').digest('hex');
  writeFileSync(join(f.root, 'runtimes', 'r', 'approval-attempt.json'), JSON.stringify({ version: 1, runtimeId: 'r', fingerprint }));
  await f.check(); f.tick(); await f.check(); assert.equal(f.writes(), 0);
  const g = fixture(t);
  g.record.profile = 'claude';
  g.snapshot.rows = 60;
  g.snapshot.snapshot = 'Bash command\r\nnode test.mjs\r\n' + '  --sample\r\n'.repeat(45)
    + 'Do you want to proceed?\r\n❯ 1. Yes\r\n  2. No';
  const previous = createHash('sha256').update('\nDo you want to proceed?').digest('hex');
  writeFileSync(join(g.root, 'runtimes', 'r', 'approval-attempt.json'), JSON.stringify({ version: 1, runtimeId: 'r', fingerprint: previous }));
  await g.check(); g.tick(); await g.check(); assert.equal(g.writes(), 0);
});
test('a tall Codex command preview with two choices sends Enter once only while the question is visible', async t => {
  const f = fixture(t);
  f.snapshot.cols = 232;
  f.snapshot.snapshot = ['', 'Would you like to run the following command?', '', 'Environment: local', '',
    'Reason: Run a browser check?', '', '$ node', ...Array(47).fill('  // browser check'),
    '[… 60 lines] ^a view all', '› 1. Yes, proceed (y)', '  2. No, and tell Codex what to do differently (esc)',
    'Press enter to confirm or esc to cancel'].join('\r\n');
  f.snapshot.rows = 40;
  await f.check(); f.tick(); await f.check(); assert.equal(f.writes(), 0);
  f.snapshot.rows = 59;
  f.tick(); await f.check(); assert.equal(f.writes(), 0);
  f.tick(); await f.check(); assert.equal(f.writes(), 1);
  f.tick(); await f.check(); assert.equal(f.writes(), 1);
});
test('a full phone Codex menu with a wrapped permanent command and a separate (esc) line sends Enter once', async t => {
  const f = fixture(t);
  const command = ['node run.mjs', ...Array.from({ length: 14 }, (_, i) => '--report=results/' + i + '.json')];
  const lines = ['  Would you like to run the following command?', '', '  Environment: local', '',
    '  Reason: Run the browser checks?', '', '  $ ' + command[0], ...command.slice(1).map(line => '  ' + line), '',
    '› 1. Yes, proceed (y)', "  2. Yes, and don't ask again for commands that",
    '     start with `' + command[0], ...command.slice(1).map(line => '     ' + line),
    '     ` (p)', '  3. No, and tell Codex what to do differently', '     (esc)', '',
    '  Press enter to confirm or esc to cancel'];
  f.snapshot.cols = 49;
  f.snapshot.rows = lines.length;
  const screen = lines.join('\r\n');
  for (const invalid of [
    screen.replace('› 1.', '  1.').replace('  2.', '› 2.'),
    screen.replace('› 1.', '  1.').replace('  3.', '› 3.'),
    screen.replace('     (esc)', '     Other choice'),
    screen.replace('start with `node', 'start with `other'),
    screen.replace('  2.', '     always\r\n  2.'),
  ]) {
    f.snapshot.snapshot = invalid;
    f.tick(); await f.check(); f.tick(); await f.check();
    assert.equal(f.writes(), 0);
  }
  f.store.humanInput('r');
  f.snapshot.snapshot = screen;
  f.tick(); await f.check(); assert.equal(f.writes(), 0);
  f.tick(); await f.check(); assert.equal(f.writes(), 1);
  f.tick(); await f.check(); assert.equal(f.writes(), 1);
});
test('a narrow Codex screen with a clipped permanent option sends one Enter only for a visible one-time Yes', async t => {
  const f = fixture(t);
  const lines = ['', '  Would you like to run the following command?', '', '  Environment: local', '',
    '  Reason: May I run final checks in sequence,', '  including the first dashboard test group with',
    '  the lower memory cap and a local', '  transcription health check?', '',
    '  $ cd source && (npm run check >', '  logs/check.log 2>&1;', '  result=$?; tail -20',
    '  logs/check.log; exit $result) &&',
    ...Array(16).fill('  node tests/browser/check.mjs &&'), '  node status.mjs', '', '',
    '› 1. Yes, proceed (y)', "  2. Yes, and don't ask again for commands that",
    '     start with `cd source && (npm run check > l', '     ogs/check.log 2>&1; result=$?; tail -20',
    '     logs/check.log; exit $result) && node', '     tests/browser/check.mjs && node tests/bro',
    '     wser/check.mjs && node tests/browser/',
    '↓', '  Press enter to confirm or esc to cancel', ''];
  f.snapshot.cols = 49;
  f.snapshot.rows = lines.length;
  const screen = lines.join('\r\n');
  f.snapshot.snapshot = screen.replace('› 1.', '  1.').replace('  2.', '› 2.');
  await f.check(); f.tick(); await f.check(); assert.equal(f.writes(), 0);
  f.store.humanInput('r');
  f.snapshot.snapshot = screen; f.snapshot.sequence++;
  f.tick(); await f.check(); assert.equal(f.writes(), 0);
  f.tick(); await f.check(); assert.equal(f.writes(), 1);
  f.tick(); await f.check(); assert.equal(f.writes(), 1);
});
test('expired/disabled policy, wrong runtime, lost control, hidden text and negative selection never send input', async t => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => { f.record.autoApproval = undefined; },
    (f: ReturnType<typeof fixture>) => { f.record.autoApproval = { mode: 'until', until: 1100 }; },
    (f: ReturnType<typeof fixture>) => { f.snapshot.control = false; },
    (f: ReturnType<typeof fixture>) => { f.snapshot.runtimeId = 'other'; },
    (f: ReturnType<typeof fixture>) => { f.snapshot.snapshot = '\x1b[8m' + prompt; },
    (f: ReturnType<typeof fixture>) => { f.snapshot.snapshot = prompt.replace('› 1.', '  1.').replace('  2.', '› 2.'); },
  ]) {
    const f = fixture(t); await f.check(); change(f); f.tick(); await f.check(); assert.equal(f.writes(), 0);
  }
});
test('Antigravity sends Enter once per distinct file preview and leaves persistent permissions alone', async t => {
  const f = fixture(t); f.record.profile = 'antigravity';
  const screen = (path: string) => [
    'Create file', path + '  +1', '  1  +  {}', 'Reason: outside workspace', '',
    'Allow creation of this file?', '> 1. Yes, allow creation', '  2. Yes, and always allow non-workspace access',
    '  3. No, deny creation', '', '  ↑/↓ Navigate · f full diff', 'esc to cancel                  Gemini 4 Hydrogen · high',
  ].join('\r\n');
  f.snapshot.snapshot = screen('first.json').replace('> 1.', '  1.').replace('  2.', '> 2.');
  await f.check(); f.tick(); await f.check(); assert.equal(f.writes(), 0);
  f.snapshot.snapshot = screen('first.json'); f.snapshot.sequence++;
  f.store.humanInput('r');
  f.tick(); await f.check(); f.tick(); await f.check(); assert.equal(f.writes(), 1);
  f.tick(); await f.check(); assert.equal(f.writes(), 1);
  f.snapshot.snapshot = screen('second.json'); f.snapshot.sequence++;
  f.tick(); await f.check(); assert.equal(f.writes(), 1);
  f.tick(); await f.check(); assert.equal(f.writes(), 2);
  f.tick(); await f.check(); assert.equal(f.writes(), 2);
});
test('successive Claude commands with the same generic question remain distinct requests', async t => {
  const f = fixture(t); f.record.profile = 'claude';
  const menu = '\r\nDo you want to proceed?\r\n❯ 1. Yes\r\n  2. No';
  f.snapshot.snapshot = 'Bash command\r\nnode first.js' + menu;
  await f.check(); f.tick(); await f.check(); assert.equal(f.writes(), 1);
  f.snapshot.snapshot = 'Bash command\r\nnode second.js' + menu; f.snapshot.sequence++;
  f.tick(); await f.check(); f.tick(); await f.check(); assert.equal(f.writes(), 2);
});
test('Claude and Antigravity distinguish tall phone previews, including changes below the activity limit', async t => {
  for (const profile of ['claude', 'antigravity'] as const) {
    const f = fixture(t);
    f.record.profile = profile;
    f.snapshot.cols = 49;
    f.snapshot.rows = 64;
    const command = ['node check.mjs', ...Array(51).fill('  --report=results/narrow-phone-fixture.json'), '  --target=first'];
    const menu = (profile === 'claude'
      ? ['Bash command', ...command, 'Do you want to proceed?', '❯ 1. Yes', '  2. No']
      : ['Run this command?', ...command, '> 1. Yes, approve', '  2. No, deny permission', '↑/↓ Navigate · enter Select']
    ).join('\r\n');
    f.snapshot.snapshot = menu;
    await f.check(); f.tick(); await f.check(); assert.equal(f.writes(), 1, profile);
    f.snapshot.snapshot = menu.replace('--target=first', '--target=second'); f.snapshot.sequence++;
    f.tick(); await f.check(); assert.equal(f.writes(), 1, profile);
    f.tick(); await f.check(); assert.equal(f.writes(), 2, profile);
    f.snapshot.snapshot = f.snapshot.snapshot.replace('node check.mjs', 'node\r\n  check.mjs');
    f.tick(); await f.check(); f.tick(); await f.check(); assert.equal(f.writes(), 2, profile);
  }
});
test('each agent waits for a stable one-time selection and approves only once', async t => {
  for (const [profile, marker, menu] of [
    ['codex', '›', prompt],
    ['claude', '❯', 'Do you want to proceed?\r\n❯ 1. Yes\r\n  2. Yes, always\r\n  3. No'],
    ['antigravity', '>', 'Run this command?\r\nnode check.mjs\r\n> 1. Yes, approve\r\n  2. No\r\n↑/↓ Navigate · enter Select'],
  ] as const) {
    const f = fixture(t);
    f.record.profile = profile;
    f.snapshot.snapshot = menu.replace(marker + ' 1.', '  1.').replace('  2.', marker + ' 2.');
    await f.check(); f.tick(); await f.check();
    assert.equal(f.writes(), 0, profile);
    f.snapshot.snapshot = menu; f.snapshot.sequence++;
    f.tick(); await f.check(); assert.equal(f.writes(), 0, profile);
    f.tick(); await f.check(); assert.equal(f.writes(), 1, profile);
    f.tick(); await f.check(); assert.equal(f.writes(), 1, profile);
  }
});
test('human input, changed output, and policy changes during the final read cancel automatic Enter', async t => {
  for (const action of ['human', 'sequence', 'off', 'delete'] as const) {
    const f = fixture(t); await f.check(); f.tick(); let reads = 0, exists = true;
    await f.store.check(() => exists ? f.record : undefined, { ...f.channel, read: async () => {
      if (++reads === 2) {
        if (action === 'human') f.store.humanInput('r');
        if (action === 'sequence') f.snapshot.sequence++;
        if (action === 'off') f.record.autoApproval = undefined;
        if (action === 'delete') exists = false;
      }
      return { ...f.snapshot };
    } });
    assert.equal(f.writes(), 0, action);
  }
});
test('ambiguous send failure is recorded before Enter and never retried; corrupt storage fails closed', async t => {
  const f = fixture(t); await f.check(); f.tick(); let attempts = 0;
  const channel = { ...f.channel, enter: async () => { attempts++; throw new Error('response lost'); } };
  await f.store.check(() => f.record, channel); f.tick(); await f.store.check(() => f.record, channel);
  assert.equal(attempts, 1); assert.match(f.store.error('r')!, /response lost/);
  const g = fixture(t); await g.check(); g.tick(); writeFileSync(join(g.root, 'runtimes', 'r', 'approval-attempt.json'), 'broken');
  await g.check(); assert.equal(g.writes(), 0); assert.match(g.store.error('r')!, /paused/);
});
