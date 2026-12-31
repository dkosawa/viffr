import test from 'node:test';
import assert from 'node:assert/strict';
import { terminalApproval, autoApprovalActive, autoApprovalSetting, extendAutoApproval, terminalActivity } from '../packages/sessions/index.ts';
import { configureAutoApproval } from '../apps/host/terminal-approvals.ts';
import type { Catalog } from '../apps/host/storage.ts';

const codex = 'Would you like to run the following command?\n  node build.js\n› 1. Yes, proceed (y)\n  2. Yes, and do not ask again (p)\n  3. No, and tell Codex what to do differently (esc)';
const claude = 'Do you want to proceed?\n❯ 1. Yes\n  2. Yes, and do not ask again\n  3. No';
test('Grok never treats a different CLI confirmation as authority to press Enter', () => {
  assert.equal(terminalApproval('grok', claude), undefined);
  assert.equal(terminalApproval('grok', codex), undefined);
});
test('a narrow command heading, permission option and confirmation hint can all wrap', () => {
  const screen = ['Would you like to run the', 'following command?', '', '  $ node check.mjs', '',
    '› 1. Yes, proceed (y)', "  2. Yes, and don't ask again", '     for commands that start',
    '     with `node check.mjs` (p)', '↓', '  Press enter to confirm or', '  esc to cancel'].join('\n');
  assert.equal(terminalApproval('codex', screen)?.canApprove, true);
  assert.equal(terminalApproval('codex', screen.replace('  2.', '› 2.'))?.canApprove, false);
  assert.ok(!terminalApproval('codex', screen.replace('  esc to cancel', '  disabled'))?.canApprove);
});
test('wrapped grants and menus followed by an empty composer are never one-time approvals', () => {
  for (const [profile, menu, marker] of [['codex', codex, '›'], ['claude', claude, '❯']] as const) {
    for (const qualifier of ['and do not ask again', 'for this session', 'always allow access']) {
      assert.ok(!terminalApproval(profile, menu.replace(/1\. Yes.*/, '1. Yes\n     ' + qualifier))?.canApprove);
    }
    assert.equal(terminalApproval(profile, menu + '\n' + marker + ' '), undefined);
    assert.equal(terminalApproval(profile, menu.replace('  2.', '  1.'))?.canApprove, false);
    assert.equal(terminalApproval(profile, menu.replace('  3.', marker + ' 3.'))?.canApprove, false);
    assert.equal(terminalApproval(profile, menu.replace(/1\. Yes.*/, '1. Yes, just\n     this once'))?.canApprove, true);
  }
});
test('Codex two-choice command menus work with short and tall previews and only a selected one-time Yes', () => {
  const heading = 'Would you like to run the following command?';
  const footer = 'Press enter to confirm or esc to cancel';
  for (const count of [1, 50]) {
    const screen = [heading, '  $ node', ...Array(count).fill('  // preview'), '  [… 60 lines] ^a view all',
      '› 1. Yes, proceed (y)', '  2. No, and tell Codex what to do differently (esc)', footer].join('\n');
    assert.equal(terminalApproval('codex', screen)?.canApprove, true);
    assert.equal(terminalApproval('codex', screen.replace('› 1.', '  1.').replace('  2.', '› 2.'))?.canApprove, false);
    assert.equal(terminalApproval('codex', screen.replace('Yes, proceed (y)', 'Yes, and do not ask again (p)'))?.canApprove, false);
    assert.equal(terminalApproval('codex', screen.replace(heading, '')), undefined);
    assert.equal(terminalApproval('codex', screen + '\n› New prompt'), undefined);
    if (count > 40) {
      assert.equal(terminalApproval('codex', screen.replace(footer, 'Working…')), undefined);
      assert.equal(terminalApproval('claude', screen), undefined);
      const three = screen.replace('  2. No', '  2. Yes, and do not ask again (p)\n  3. No');
      assert.equal(terminalApproval('codex', three)?.canApprove, true);
      assert.equal(terminalApproval('codex', three.replace('› 1.', '  1.').replace('  2.', '› 2.'))?.canApprove, false);
      const embedded = screen.replace('› 1.', '  1.').replace('// preview', '› 1. Yes, proceed (y)');
      assert.equal(terminalApproval('codex', embedded)?.canApprove, false);
      assert.equal(terminalApproval('codex', embedded.replace('  1. Yes, proceed (y)\n  2.', '  2.')), undefined);
    }
  }
});
test('a clipped Codex menu needs the selected one-time answer and a matching command preview', () => {
  const heading = 'Would you like to run the following command?';
  const footer = 'Press enter to confirm or esc to cancel';
  const screen = [heading, '', '  Environment: local', '', '  Reason: Run checks?', '',
    '  $ cd source && (npm run check >', '  logs/check.log 2>&1;', '  result=$?; tail -20 logs/check.log;', '  exit $result)', '',
    '› 1. Yes, proceed (y)', "  2. Yes, and don't ask again for commands that",
    '     start with `cd source && (npm run check > l', '     ogs/check.log 2>&1; result=$?; tail',
    '↓', '  ' + footer].join('\n');
  const request = terminalApproval('codex', screen);
  assert.equal(request?.canApprove, true);
  assert.match(request!.question, /npm run check/);
  assert.doesNotMatch(request!.question, /don't ask again/);
  assert.equal(terminalActivity('codex', 'running', 1, screen.split('\n').slice(-12).join('\n')).state, 'attention');
  for (const other of [
    screen.replace('› 1.', '  1.'), screen.replace('› 1.', '  1.').replace('  2.', '› 2.'),
    screen.replace('  2.', '› 2.'), screen.replace('Yes, proceed (y)', 'Yes, always'),
    screen.replace(heading, 'Which command?'), screen.replace('$ cd', '$ echo'),
    screen.replace("don't ask again", 'allow permanently'), screen.replace('↓', ''),
    screen.replace(footer, 'Working…'), screen + '\n› New prompt',
    screen.replace('  exit $result)', '› 1. Yes, proceed (y)'), screen.replace('↓', '› 3. No\n↓'),
  ]) assert.ok(!terminalApproval('codex', other)?.canApprove, other);
  for (const profile of ['claude', 'shell', 'antigravity'] as const) assert.ok(!terminalApproval(profile, screen)?.canApprove);
});
test('Codex and Claude approval menus expose the question and only selected one-time yes can receive Enter', () => {
  for (const [profile, screen] of [['codex', codex], ['claude', claude]] as const) {
    assert.equal(terminalApproval(profile, screen)?.canApprove, true);
    assert.equal(terminalActivity(profile, 'running', 1, screen).request?.kind, 'approval');
    assert.equal(terminalApproval(profile, screen.replace(/[›❯] 1/, '  1'))?.canApprove, false);
    assert.equal(terminalApproval(profile, screen.replace(/[›❯] 1/, '  1').replace('  3.', '❯ 3.'))?.canApprove, false);
    assert.equal(terminalApproval(profile, screen.replace(/[›❯] 1/, '  1').replace('  2.', '❯ 2.'))?.canApprove, false);
    assert.equal(terminalApproval(profile, screen.replace(/  3\..*/, ''))?.canApprove, false);
  }
});
test('Antigravity file creation recognizes the diff footer and only the selected one-time answer', () => {
  const menu = [
    '  8  +  }', 'Reason: outside workspace', '', 'Allow creation of this file?',
    '> 1. Yes, allow creation', '  2. Yes, and always allow non-workspace access', '  3. No, deny creation',
    '', '  ↑/↓ Navigate · f full diff', 'esc to cancel                          Gemini 4 Hydrogen · high',
  ].join('\n');
  const request = (text: string) => terminalApproval('antigravity', text);
  const activity = terminalActivity('antigravity', 'running', 9000, menu, 0);
  assert.equal(activity.state, 'attention');
  assert.equal(activity.request?.canApprove, true);
  assert.equal(request(menu.replace('non-workspace access', 'non-workspace\n     access'))?.canApprove, true);
  assert.equal(request(menu.replace(/  2\..*\n  3\./, '  2.'))?.canApprove, true);
  for (const text of [
    menu.replace('> 1.', '  1.'), menu.replace('> 1.', '  1.').replace('  2.', '> 2.'),
    menu.replace('  3.', '> 3.'), menu.replace('allow creation', 'always allow creation'),
    menu.replace('allow creation', 'allow creation\n    for this conversation'),
    menu.replace('allow creation', 'allow access'), menu.replace('No, deny creation', 'Yes, allow creation'),
    menu.replace('Allow creation of this file?', 'Allow administrator elevation?'),
    menu.replace('↑/↓ Navigate', 'Help'), menu.replace('esc to cancel', 'Finished'), menu + '\n> New prompt',
  ]) assert.ok(!request(text)?.canApprove, text);
});
test('Antigravity pairs the active question with its own one-time answer', () => {
  for (const [question, yes, no] of [
    ['Accept this file edit?', 'accept this change', 'reject this change'],
    ['Allow access to this file?', 'allow access', 'deny access'],
    ['Allow access to this URL?', 'allow access', 'deny access'],
    ['Allow calling this tool?', 'allow tool call', 'deny tool call'],
    ['Run this command?', 'approve', 'cancel'],
  ]) {
    const menu = [question, '> 1. Yes, ' + yes, '  2. No, ' + no, '  ↑/↓ Navigate', 'esc to cancel'].join('\n');
    assert.equal(terminalApproval('antigravity', menu)?.canApprove, true, question);
    assert.ok(!terminalApproval('antigravity', menu.replace('Yes, ', 'Yes, always '))?.canApprove);
  }
});
test('Antigravity only qualifies an active one-time command confirmation', () => {
  const menu = 'Run this command?\nnode build.js\n> 1. Yes, approve\n  2. No, deny permission\n↑/↓ Navigate · enter Select';
  const request = (screen: string) => terminalApproval('antigravity', screen);
  assert.equal(request(menu)?.canApprove, true);
  assert.equal(request(menu)?.detail, 'node build.js');
  for (const text of ['Yes, I trust this folder', 'Yes, elevate', 'Yes, always allow', 'Yes, allow access']) {
    assert.equal(request(menu.replace('Yes, approve', text))?.canApprove, false);
  }
  assert.equal(request(menu.replace('> 1.', '  1.').replace('  2.', '> 2.'))?.canApprove, false);
  assert.equal(request(menu.replace('Run this command?', 'Trust this folder?')), undefined);
  assert.equal(request(menu + '\n> Next prompt'), undefined);
  assert.equal(request(claude), undefined);
});
test('tall command previews keep activity bounded and never reach past intervening Antigravity prompts', () => {
  const command = 'node check.mjs\n' + '  --report=results/narrow-phone-fixture.json\n'.repeat(51);
  const menu = 'Run this command?\n' + command + '> 1. Yes, approve\n  2. No, deny permission\n↑/↓ Navigate · enter Select';
  assert.equal(terminalApproval('antigravity', menu)?.detail?.length, 2000);
  const redirected = menu.replace('node check.mjs', '  node check.mjs').replace('> 1.', '  > reports.txt\n> 1.');
  assert.equal(terminalApproval('antigravity', redirected)?.canApprove, true);
  assert.ok(!terminalApproval('antigravity', redirected.replace('  > reports.txt', '> reports.txt'))?.canApprove);
  for (const line of ['Trust this folder?', 'Select login method:', '> New prompt', '↑/↓ Navigate', 'Another question?']) {
    assert.ok(!terminalApproval('antigravity', menu.replace('node check.mjs', line))?.canApprove);
  }
  const activity = terminalActivity('claude', 'running', 1, 'Bash command\n' + command + claude);
  assert.equal(activity.request?.canApprove, true);
  assert.doesNotMatch(JSON.stringify(activity), /check.mjs|fixture.json/);
});
test('ordinary questions are displayed but never auto-answered; transcript and shell content are excluded', () => {
  const question = terminalApproval('claude', 'Which approach should I use?\n❯ 1. Yes\n  2. No');
  assert.equal(question?.kind, 'question'); assert.equal(question?.canApprove, false);
  assert.equal(terminalApproval('shell', codex), undefined);
  assert.equal(terminalApproval('codex', 'The approval says Yes, proceed. Press enter to continue.'), undefined);
  assert.equal(terminalApproval('claude', claude + '\n❯ Write some code'), undefined);
  assert.equal(terminalApproval('codex', codex + '\n'.repeat(50) + 'new screen'), undefined);
});
test('all duration presets expire at an absolute deadline and off never activates', () => {
  for (const [choice, duration] of [['30m', 1800000], ['1h', 3600000], ['6h', 21600000], ['24h', 86400000]] as const) {
    const setting = autoApprovalSetting(choice, 100);
    assert.deepEqual(setting, { mode: 'until', until: 100 + duration });
    assert.equal(autoApprovalActive(setting, 99 + duration), true);
    assert.equal(autoApprovalActive(setting, 100 + duration), false);
  }
  assert.equal(autoApprovalActive(autoApprovalSetting('off', 0), 0), false);
  assert.equal(autoApprovalActive(autoApprovalSetting('always', 0), Number.MAX_SAFE_INTEGER), true);
  for (const choice of ['forever', -1, null, { mode: 'always' }]) assert.throws(() => autoApprovalSetting(choice, 0));
});
test('extensions add to remaining time and reject stale requests or invalid slider values', () => {
  const setting = { mode: 'until' as const, until: 5000 };
  assert.deepEqual(extendAutoApproval(setting, 30, 5000, 1000), { mode: 'until', until: 1805000 });
  assert.deepEqual(extendAutoApproval(setting, 60, 5000, 6000), { mode: 'until', until: 3606000 });
  assert.throws(() => extendAutoApproval({ mode: 'until', until: 1805000 }, 30, 5000, 1000), /changed elsewhere/);
  assert.throws(() => extendAutoApproval({ mode: 'always' }, 30, 5000, 1000), /changed elsewhere/);
  for (const value of [0, -30, 15, 31, 1441, Infinity, '30', null]) assert.throws(() => extendAutoApproval(setting, value, 5000, 1000));
});
test('configuration persists only for the exact terminal/runtime/workspace and preserves existing settings on failure', () => {
  const catalog: Catalog = { version: 1, sessions: [], requests: {}, terminals: [{ id: 't', workspaceId: 'w', runtimeId: 'r', sessionId: 's', profile: 'claude', name: 'Claude', state: 'running', createdAt: '' }] };
  let saved: Catalog | undefined;
  configureAutoApproval('t', 'w', 'r', '30m', catalog, next => { saved = next; }, 100);
  assert.deepEqual(saved?.terminals[0]?.autoApproval, { mode: 'until', until: 1800100 });
  assert.equal(catalog.terminals[0]?.autoApproval, undefined);
  const noSave = () => assert.fail('must not save');
  for (const [id, workspace, runtime] of [['other', 'w', 'r'], ['t', 'other', 'r'], ['t', 'w', 'other']]) {
    assert.throws(() => configureAutoApproval(id!, workspace!, runtime!, 'always', catalog, noSave), /identity/);
  }
  assert.throws(() => configureAutoApproval('t', 'w', 'r', 'always', { ...catalog, terminals: [{ ...catalog.terminals[0]!, profile: 'shell' }] }, noSave), /Codex, Claude Code and Antigravity/);
  assert.throws(() => configureAutoApproval('t', 'w', 'r', 'always', { ...catalog, workspaceDeletions: [{ workspaceId: 'w', phase: 'stopping' }] }, noSave), /deletion/);
  assert.throws(() => configureAutoApproval('t', 'w', 'r', 'always', catalog, () => { throw new Error('disk full'); }), /disk full/);
  assert.equal(catalog.terminals[0]?.autoApproval, undefined);
});
test('Codex asks once before sending input to an existing terminal', () => {
  const screen = ['  Would you like to send input to terminal 3089?', '', '  Environment: local', '',
    '  Reason: Send input to an existing terminal.', '', '  Input:', '  "{\\"credential\\":{}}\\n"', '', '',
    '› 1. Yes, proceed (y)', '  2. No, and tell Codex what to do differently (esc)', '', '  Press enter to confirm or esc to cancel'].join('\n');
  assert.equal(terminalApproval('codex', screen)?.canApprove, true);
  assert.equal(terminalApproval('codex', screen.replace('› 1.', '  1.').replace('  2.', '› 2.'))?.canApprove, false);
  const tall = screen.replace('  Input:', '  Input:\n' + Array(50).fill('  line').join('\n'));
  assert.equal(terminalApproval('codex', tall)?.canApprove, true);
  const narrow = screen.replace('send input to terminal 3089?', 'send input to\n  terminal 3089?');
  assert.equal(terminalApproval('codex', narrow)?.canApprove, true);
});
