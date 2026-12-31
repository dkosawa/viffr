import test from 'node:test';
import assert from 'node:assert/strict';
import headless from '@xterm/headless';
import { chatScreen, readTurn, submittedPrompt } from '../apps/web/src/sessions/terminal-chat.ts';
import { TerminalDictationActions } from '../apps/web/src/sessions/terminal-dictation-actions.ts';
import type { ChatTurn } from '../apps/web/src/sessions/terminal-chat.ts';
import type { TerminalApproval, TerminalUpdate } from '../packages/sessions/index.ts';

const ready: TerminalUpdate = { version: 1, runtimeId: 'r', sequence: 1, cols: 80, rows: 24, state: 'running', control: true };
const approval: TerminalApproval = { kind: 'approval', question: 'Would you like to run this command?', detail: 'Read filings', canApprove: true };
function fixture() {
  const data = { update: ready, request: undefined as TerminalApproval | undefined, writes: [] as [string, boolean][], failWrite: false, bracketed: true };
  const actions = new TerminalDictationActions({
    read: async () => data.update,
    write: async (text, capture) => { data.writes.push([text, capture]); if (data.failWrite) throw new Error('Ack lost'); return {}; },
    approval: async () => data.request, bracketedPaste: () => data.bracketed,
  }, 'r');
  return { data, actions };
}
test('direct dictation follows paste mode and never sends terminal line breaks or Enter', async () => {
  for (const bracketed of [true, false]) {
    const {data,actions} = fixture(); data.bracketed = bracketed;
    await actions.insert('line one\nline two\tthree');
    assert.deepEqual(data.writes, [[bracketed ? '\x1b[200~line one line two three \x1b[201~' : 'line one line two three ', false]]);
  }
});
test('manual Enter sends no draft and does not need an approval', async () => {
  const {data,actions} = fixture(); await actions.enter(); assert.deepEqual(data.writes, [['\r', true]]);
});
test('Approve rechecks the current one-time choice and suppresses repeated approval of the same screen', async () => {
  for (const request of [undefined, { ...approval, canApprove: false }, { ...approval, detail: 'Different command' }, { ...approval, kind: 'question' as const }]) {
    const {data,actions} = fixture(); data.request = request;
    await assert.rejects(actions.enter(approval), /approval changed/); assert.deepEqual(data.writes, []);
  }
  const {data,actions} = fixture(); data.request = approval;
  await actions.enter(approval); assert.deepEqual(data.writes, [['\r', false]]);
  assert.equal(actions.observe(approval), undefined);
  await assert.rejects(actions.enter(approval), /approval changed/); assert.equal(data.writes.length, 1);
  actions.observe(undefined); assert.deepEqual(actions.observe(approval), approval);
});
test('dictation Enter refuses competing control, exited sessions, or changed identity', async () => {
  for (const update of [{ ...ready, control: false }, { ...ready, state: 'exited' as const }, { ...ready, runtimeId: 'other' }]) {
    const {data,actions} = fixture(); data.update = update;
    await assert.rejects(actions.enter()); assert.deepEqual(data.writes, []);
  }
});
test('uncertain acknowledgements are never retried and overlapping actions are rejected', async () => {
  const {data,actions} = fixture(); data.failWrite = true;
  await assert.rejects(actions.enter(), /may have reached/); data.failWrite = false;
  await assert.rejects(actions.enter(), /reopen/); assert.equal(data.writes.length, 1);
  const next = fixture(); const sending = next.actions.insert('A prompt');
  await assert.rejects(next.actions.enter(), /still being sent/); await sending;
  assert.equal(next.data.writes.length, 1);
});

test('chat checks for an empty prompt before pasting and for newly arrived approvals before Enter', async () => {
  const {data, actions} = fixture();
  await assert.rejects(actions.sendChat('Hello', async () => ({ state: 'input' })), /current prompt/);
  assert.deepEqual(data.writes, []);
  await assert.rejects(actions.sendChat('Hello', async () => ({ state: data.writes.length ? 'review' : 'ready' })), /Enter was not sent/);
  assert.deepEqual(data.writes, [['\x1b[200~Hello\x1b[201~', false]]);
  await assert.rejects(actions.sendChat('Hello', async () => ({ state: 'review' })), /current prompt/);
  await actions.enter();
  assert.deepEqual(data.writes, [['\x1b[200~Hello\x1b[201~', false], ['\r', true]]);
});

test('Codex puts the caret on a blank continuation when the draft fills the phone width exactly', async () => {
  const sentence = 'Okay, just commit everything and push, please.';
  for (const cols of [38, 49, 80]) {
    const { data, actions } = fixture();
    const screen = new headless.Terminal({ cols, rows: 40, allowProposedApi: true });
    const line = cols === 49 ? sentence : 'x'.repeat(cols - 3);
    const lines = cols === 49 ? [line] : [...Array(16).fill('Previous line'), line];
    const text = lines.join(' ');
    const paint = async (draft: string) => {
      await new Promise<void>(resolve => screen.write('\x1b[2J\x1b[15;1H› ' + draft +
        '\x1b7\r\n\r\n  model · project\r\n  83% context left\x1b8', resolve));
      return chatScreen(screen.buffer.active, 'codex');
    };
    try {
      const wrapped = lines.join('\r\n  ') + '\r\n\x1b[2C';
      await actions.sendChat(text, async () => paint(data.writes.length ? wrapped : ''));
      assert.deepEqual(data.writes, [['\x1b[200~' + text + '\x1b[201~', false], ['\r', true]]);
      assert.equal(submittedPrompt(screen.buffer.active, 'codex'), text);
      const changed = fixture();
      await assert.rejects(changed.actions.sendChat(text, async () =>
        paint(changed.data.writes.length ? wrapped.replace(line, 'y'.repeat(line.length)) : '')), /Enter was not sent/);
      assert.equal(changed.data.writes.length, 1);
      assert.equal((await paint('short text\r\n\x1b[2C')).state, 'unknown');
      assert.equal((await paint(line + '\r\n\x1b[1C')).state, 'unknown');
      assert.equal((await paint(wrapped + '\r\nPress enter to confirm or esc to cancel')).state, 'review');
    } finally { screen.dispose(); }
  }
});

test('a missed screen check keeps manual Enter available, but lost write acknowledgements still stop input', async () => {
  const { actions, data } = fixture();
  await assert.rejects(actions.sendChat('Hello', async () => ({ state: data.writes.length ? 'unknown' : 'ready' })), /Enter was not sent/);
  assert.equal(data.writes.length, 1);
  await actions.enter();
  assert.deepEqual(data.writes, [['\x1b[200~Hello\x1b[201~', false], ['\r', true]]);
  for (const lost of ['paste', 'enter']) {
    const f = fixture();
    await assert.rejects(f.actions.sendChat('Hello', async () => {
      f.data.failWrite = lost === 'paste' || !!f.data.writes.length;
      return {state: f.data.writes.length ? 'input' : 'ready'};
    }), /may have reached/);
    await assert.rejects(f.actions.enter(), /reopen/);
    assert.equal(f.data.writes.length, lost === 'paste' ? 1 : 2);
  }
});

test('a phone Codex draft wrapping over 12 rows above a five-row footer is submitted exactly once', async () => {
  const { data, actions } = fixture();
  const screen = new headless.Terminal({ cols: 49, rows: 40, allowProposedApi: true });
  const lines = Array.from({ length: 12 }, (_, i) => 'Compare the results for sample ' + (i + 1) + '.');
  const text = lines.join(' ');
  const footer = '\r\n\r\n  model · ~/project-\r\n  folder/workspaces/\r\n  example · Check access\r\n  ⚠ 1 warning · f2 to view';
  try {
    const inspect = async () => {
      const draft = data.writes.length ? lines.join('\r\n  ') : '';
      await new Promise<void>(resolve => screen.write('\x1b[2J\x1b[24;1H› ' + draft + '\x1b7' + footer + '\x1b8', resolve));
      return chatScreen(screen.buffer.active, 'codex');
    };
    await actions.sendChat(text, inspect);
    assert.deepEqual(data.writes, [['\x1b[200~' + text + '\x1b[201~', false], ['\r', true]]);
    assert.equal(submittedPrompt(screen.buffer.active, 'codex'), text);
    await assert.rejects(actions.sendChat(text, inspect), /current prompt/);
    assert.equal(data.writes.length, 2);
  } finally { screen.dispose(); }
});

for (const [profile, banner] of [['codex', '› A clipped first line ↑'], ['claude', '─── ↑ 2 more ─────────'], ['antigravity', '> ↑ 9 more lines']] as const) {
  test(profile + ' verifies the visible end of a scrolled draft before Enter', async () => {
    const body = Array.from({length: 15}, (_, i) => '  Compare report ' + i);
    const rows = [banner, ...body, ...(profile === 'codex' ? [''] : ['────────────────────']), '  status'];
    const text = 'First page\n' + body.join(' ').trim();
    const inspect = (lines: string[]) => profile === 'codex'
      ? readTurn(profile, lines, body.length + 1, 2) : readTurn(profile, lines, body.length, 19);
    assert.equal(inspect(rows).state, 'input');
    assert.ok(inspect(rows).draftTail?.startsWith('Compare report 0'));
    const good = fixture();
    await good.actions.sendChat(text, async () => good.data.writes.length ? inspect(rows) : {state:'ready'});
    assert.deepEqual(good.data.writes, [['\x1b[200~' + text + '\x1b[201~', false], ['\r', true]]);
    for (const changed of [rows.with(13, '  different text'), [...rows, '  Press enter to confirm or esc to cancel']]) {
      const { actions, data } = fixture();
      await assert.rejects(actions.sendChat(text, async () => data.writes.length ? inspect(changed) : {state:'ready'}), /Enter was not sent/);
      assert.equal(data.writes.length, 1);
    }
  });
}

test('chat submits one prompt on an existing lease with no embedded keystrokes', async () => {
  const { data, actions } = fixture();
  data.bracketed = false;
  await actions.sendChat('one\ntwo\tthree', async () => ({ state: 'ready' }));
  assert.deepEqual(data.writes, [['one two three', false], ['\r', true]]);
});

test('chat can send a follow-up while Codex is working without overwriting an occupied prompt', async () => {
  const { data, actions } = fixture();
  await assert.rejects(actions.sendChat('Wait', async () => ({ state: 'working' })), /current prompt/);
  await assert.rejects(actions.sendChat('Wait', async () => ({ state: 'working', composer: 'input' })), /current prompt/);
  await actions.sendChat('Wait', async () => ({ state: 'working', composer: data.writes.length ? 'input' : 'ready' }));
  assert.deepEqual(data.writes, [['\x1b[200~Wait\x1b[201~', false], ['\r', true]]);
});

test('press Enter after inserting only submits text still in a recognized prompt, and never fails delivered text', async () => {
  const now = async () => {};
  const go = async (turn: ChatTurn | undefined, attach = false) => {
    const { data, actions } = fixture();
    const inspect = async () => data.writes.length ? turn : { state: 'ready' } as const;
    return { result: await actions.insertAndEnter('ship it', inspect, attach, now), writes: data.writes.map(([text]) => text) };
  };
  for (const turn of [{ state: 'input' }, { state: 'input', draftTail: 'please ship it' }, { state: 'working', composer: 'input' }] as ChatTurn[]) {
    const { result, writes } = await go(turn);
    assert.equal(writes.at(-1), '\r'); assert.equal(writes.length, 2); assert.equal(result.promptWarning, undefined);
  }
  // An approval menu, an unreadable screen or someone else's text.
  for (const turn of [{ state: 'review' }, { state: 'unknown' }, undefined, { state: 'input', draftTail: 'other text' }] as (ChatTurn | undefined)[]) {
    const { result, writes } = await go(turn, true);
    assert.equal(writes.length, 1); assert.match(result.promptWarning!, /Enter not sent/);
  }
  const lost = fixture();
  const result = await lost.actions.insertAndEnter('ship it', undefined, false, async () => { lost.data.update = { ...lost.data.update, control: false }; });
  assert.equal(lost.data.writes.length, 1); assert.match(result.promptWarning!, /Enter not sent/);
  const shell = fixture();
  await shell.actions.insertAndEnter('ls', undefined, false, now);
  assert.deepEqual(shell.data.writes.at(-1), ['\r', true]);
});
