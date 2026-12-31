import test from 'node:test';
import assert from 'node:assert/strict';
import headless from '@xterm/headless';
import { backfill, preserveReply, remember } from '../apps/web/src/sessions/chat-history.ts';
import { chatInput, chatScreen, earlierTurns, readTurn, submittedPrompt } from '../apps/web/src/sessions/terminal-chat.ts';
import type { TerminalProfile } from '../packages/sessions/index.ts';

function parse(text: string, profile: TerminalProfile = 'codex') {
  const rows = text.split('\n');
  return readTurn(profile, rows, rows.findLastIndex(row => /^[›❯>]/.test(row)), 2);
}

test('chat shows a settled Codex reply, omitting tools, status lines and prompt suggestions', () => {
  const text = '› Previous question\n• Older answer\n› Fix the tests\n  and check the build\n\n• I will investigate.\n    ▸ Ran 2 tools\n\n• All the tests\n  passed.\n\n  - 32 unit tests\n  - 4 browser tests\n\n› Ask Codex to do anything\n  model · path';
  assert.deepEqual(parse(text), { state: 'ready', prompt: 'Fix the tests and check the build', reply: 'All the tests passed.\n\n- 32 unit tests\n- 4 browser tests' });
  assert.equal(parse('› Check\n• Ran npm test\n  └ 10 passed\n›').reply, undefined);
  assert.equal(parse('› Check\n• I am checking\n• Working (40s • esc to interrupt)\n›').state, 'working');
  assert.equal(parse('› Check\n• Partial reply\n  esc to interrupt\n›').reply, undefined);
  assert.equal(parse('› Check\n• All good.\n› my own draft').state, 'input');
  assert.equal(parse('› Check\n• Initial answer.\n› Next question\n• Still streaming').state, 'unknown');
  assert.equal(parse('› Check\n• All good.\n›', 'shell').state, 'unknown');
});

test('narrow Codex status and queue hints keep planning text out of replies', () => {
  for (const line of ['Planning chat-draft state', 'Working…', 'Thinking...', 'Updating the form (1m 03s • esc…', 'Planning a change\n  └ Press Ctrl to steer.']) {
    const turn = parse('› Add undo\n\n• ' + line + '\n\n› Ask Codex to do anything');
    assert.equal(turn.state, 'working', line);
    assert.equal(turn.reply, undefined);
  }
  assert.equal(parse('› Add undo\n• Some progress\n› My next message\n  tab to queue message').state, 'working');
  assert.equal(parse('› Question\n• Planning is complete.\n›').reply, 'Planning is complete.');
  assert.equal(parse('› Add undo\n• Planning a change\n• Added undo.\n›').reply, 'Added undo.');
});

test('Claude ratings and Antigravity tool summaries are distinct from replies', () => {
  assert.deepEqual(parse('❯ Review it\n● Bash(check)\n  ⎿  OK\n● Looks good.\n✻ Baked for 5s · done\n● How is Claude doing this session?\n  1: Bad 2: Fine\n──────────\n❯ \n──────────', 'claude'),
    { state: 'ready', prompt: 'Review it', reply: 'Looks good.' });
  assert.deepEqual(parse('> Make a game\n\n● Called 3 tools\n▸ Thought for 2s, 3 tools\n\n  Ready to play!\n\n────────────\n>\n────────────', 'antigravity'),
    { state: 'ready', prompt: 'Make a game', reply: 'Ready to play!' });
  assert.equal(parse('> Build\nThinking (esc to cancel)\n>', 'antigravity').state, 'working');
  assert.equal(parse('  Antigravity CLI\n  account details\n────────────\n>\n────────────\n? for shortcuts', 'antigravity').reply, undefined);
  assert.deepEqual(parse('> Hello\n\n  Yes, I am here.\n\n────────────\n>\n────────────\n? for shortcuts', 'antigravity'),
    { state: 'ready', prompt: 'Hello', reply: 'Yes, I am here.' });
});

test('a pinned Codex question is separate from the visible end of a long reply', () => {
  const pinned = '                                         ‹\n› Show the weekly…\n';
  const clipped = parse(pinned + '  The daily summary is\n  ready.\n\n› Ask Codex to do anything');
  assert.deepEqual(clipped, { state: 'ready', prompt: 'Show the weekly…', reply: 'The daily summary is ready.', clipped: true });
  for (const output of ['  └ 12 files', '  Ran npm test', '    ▸ Ran 2 tools', '  Some text\n• Working (1m • esc to interrupt)']) {
    assert.equal(parse(pinned + output + '\n›').reply, undefined);
  }
  const full = parse('› Show the weekly chart\n• Chart added.\n  The daily summary is ready.\n›');
  assert.deepEqual(preserveReply(full, clipped), full);
  assert.deepEqual(preserveReply(full, parse('› Show the weekly chart\n›')), full);
  assert.equal(preserveReply(full, { ...clipped, prompt: 'A different question' }).reply, clipped.reply);
  assert.deepEqual(remember([clipped], full), [full]);
  assert.deepEqual(backfill([full], [clipped]), [full]);
  assert.equal(preserveReply(full, { state: 'review' }).state, 'review');
});

for (const [profile, marker] of [['codex', '› '], ['claude', '❯\u00a0'], ['antigravity', '> ']] as const) {
  test(profile + ' long input requires its own prompt, recent caret and uninterrupted draft lines', () => {
    const rows = [marker + 'First line', ...Array(18).fill('  another line'), '', '  model · path'];
    const input = (lines: string[], cursor: number) => chatInput(readTurn(profile, lines, cursor, 14));
    assert.equal(input(rows, 18), 'input');
    assert.equal(input(rows, 0), undefined);
    assert.equal(input(rows, 20), undefined);
    for (const row of ['', '• Output', '  └ Tool result', 'unrelated output']) {
      assert.equal(input(rows.with(5, row), 18), undefined);
    }
    assert.equal(input(rows.with(0, marker.trim()), 18), undefined);
    assert.equal(input(rows.with(0, profile === 'codex' ? '> Other' : '› Other'), 18), undefined);
    assert.equal(input([...rows, '  Press enter to confirm or esc to cancel'], 18), undefined);
  });
}

test('menus and approval choices require the full terminal', () => {
  for (const profile of ['codex', 'claude', 'antigravity'] as const) {
    assert.equal(parse('Do you want to proceed?\n› 1. Yes\n  2. No', profile).state, 'review');
  }
  assert.equal(parse('Trust this folder?\n> Yes', 'antigravity').state, 'review');
});

test('chat reads scrollback above a short viewport and omits concealed cells', async () => {
  const screen = new headless.Terminal({ cols: 40, rows: 4, allowProposedApi: true });
  try {
    await new Promise<void>(resolve => screen.write('› Check\r\n\r\n• Text\x1b[8msecret\x1b[28m\r\n\r\n  Done.\r\n› ', resolve));
    const buffer = screen.buffer.active;
    assert.deepEqual(chatScreen(buffer, 'codex'), { state: 'ready', prompt: 'Check', reply: 'Text\n\nDone.' });
  } finally { screen.dispose(); }
});

test('a busy Codex can accept steering only at an empty visible composer', () => {
  assert.equal(chatInput(parse('› First\n• Working (2s • esc to interrupt)\n› Ask Codex to do anything')), 'ready');
  assert.equal(chatInput(parse('› First\n• Working (2s • esc to interrupt)\n› Follow up\n  tab to queue message')), 'input');
  assert.equal(chatInput(parse('› First\n• Working (2s • esc to interrupt)')), undefined);
  assert.equal(chatInput(parse('Do you want to proceed?\n› 1. Yes\n  2. No')), undefined);
});

test('the terminal provides older complete exchanges and the visible input at submission', async () => {
  const screen = new headless.Terminal({ cols: 45, rows: 5, allowProposedApi: true });
  try {
    const write = (s: string) => new Promise<void>(resolve => screen.write(s.replaceAll('\n', '\r\n'), resolve));
    await write('› First\n• Ran tools\n• Done.\n› Second\n• Great.\n› Third\n• Working (1s • esc to interrupt)\n› My dictated prompt\n  another line');
    const buffer = screen.buffer.active;
    assert.deepEqual(earlierTurns(buffer, 'codex').map(t => [t.prompt, t.reply]), [['First', 'Done.'], ['Second', 'Great.']]);
    assert.equal(submittedPrompt(buffer, 'codex'), 'My dictated prompt another line');
    assert.equal(submittedPrompt(buffer, 'shell'), undefined);
    await write('\n› \x1b[8msecret\x1b[28m');
    assert.equal(submittedPrompt(buffer, 'codex'), undefined);
    await write('\n› 1. Yes, proceed');
    assert.equal(submittedPrompt(buffer, 'codex'), undefined);
  } finally { screen.dispose(); }
});

test('history joins pending inputs with replies, skips repaints, and bounds memory', () => {
  const first = parse('› First\n• Done.\n›');
  const second = parse('› Next one\n• Ready.\n›');
  let log = remember([], first);
  log = remember(log, { state: 'working', prompt: 'Next\none' }, true);
  log = remember(log, second);
  assert.equal(log.length, 2);
  assert.equal(log[1]?.prompt, 'Next\none');
  assert.equal(remember(log, second), log);
  assert.equal(backfill(log, [first, second]), log);
  log = remember(log, { state: 'working', prompt: 'Next one' }, true);
  assert.equal(remember(log, second).length, 3);
  for (let i = 0; i < 90; i++) log = remember(log, { state: 'ready', prompt: String(i), reply: 'OK' });
  assert.equal(log.length, 80);
  assert.equal(log.at(-1)?.prompt, '89');
});

test('Grok Build reads only the live box, omits tools and checks a scrolled draft before Enter', () => {
  const turn = (body: string[], box = ['  │ ❯                   │']) => {
    const rows = [...body, '  ╭─────────────────────╮', ...box, '  ╰──── Auto · auto-review ─╯', '  Enter:send'];
    return readTurn('grok', rows, rows.length - 3, 6);
  };
  assert.deepEqual(turn(['  ❯ Investigate', '  ◆ Read a.txt', '  Report complete.', '  Worked for 2s']),
    { state: 'ready', prompt: 'Investigate', reply: 'Report complete.' });
  assert.deepEqual(turn(['     ❯ Reply only with Viffr ready. Do not use     2:05 PM', '       tools.',
    '     ◆ Thought for 0.3s', '     Viffr ready                                   2:05 PM', '     Worked for 5.5s']),
    { state: 'ready', prompt: 'Reply only with Viffr ready. Do not use tools.', reply: 'Viffr ready' });
  assert.equal(turn(['  ⠼ Waiting for response… 1.2s']).state, 'working');
  assert.equal(turn(['  Choose a sign-in method', ' ▶ Sign in with Grok']).state, 'review');
  assert.equal(chatInput(turn(['   ⠼ Starting session… 2.8s'], ['  │ ❯ Draft             │'])), 'input');
  assert.equal(turn([], ['  │ ❯ Draft             │']).state, 'input');
  assert.deepEqual(turn([], ['  │ ❯ Check these     ▆ │', '  │   shares.         █ │']),
    { state: 'input', draftTail: 'Check these shares.' });
  assert.equal(parse('❯ login code', 'grok').state, 'unknown');
});

test("Claude's faint suggested message leaves the prompt empty, but typed text does not", async () => {
  const rule = '─'.repeat(45);
  const read = async (input: string, column = 3) => {
    const screen = new headless.Terminal({ cols: 45, rows: 14, allowProposedApi: true });
    try {
      await new Promise<void>(done => screen.write(`❯ Check\r\n\r\n● Done.\r\n\r\n${rule}\r\n❯ ${input}\r\n${rule}\r\n  ⏵⏵ auto mode on\x1b[6;${column}H`, done));
      return chatScreen(screen.buffer.active as unknown as Parameters<typeof chatScreen>[0], 'claude').state;
    } finally { screen.dispose(); }
  };
  assert.equal(await read(''), 'ready');
  assert.equal(await read('\x1b[2mcommit and push\x1b[22m'), 'ready');
  assert.equal(await read('\x1b[7mc\x1b[27;2mommit and push\x1b[22m'), 'ready');
  // The caret at the start of typed text doesn't make it a suggestion.
  assert.equal(await read('commit and push'), 'input');
  assert.equal(await read('commit and push', 18), 'input');
  assert.equal(await read('\x1b[7mc\x1b[27mommit and push'), 'input');
  assert.equal(await read('typed \x1b[2mhint\x1b[22m', 9), 'input');
});
