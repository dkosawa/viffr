import test from 'node:test';
import assert from 'node:assert/strict';
import { LongPress } from '../apps/web/src/ui/long-press.ts';
import { deliverPrompt, promptPaste, PromptDeliveryError } from '../apps/web/src/sessions/prompt-delivery.ts';
import type { TerminalUpdate } from '../packages/sessions/index.ts';

test('long press opens once; normal clicks, dragging, scrolling, and disposal do not open a composer', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let opened = 0; const hold = new LongPress(() => opened++);
  hold.start(1, 10, 10); t.mock.timers.tick(599); hold.end(1); t.mock.timers.tick(1000);
  assert.equal(opened, 0); assert.equal(hold.consumeClick(), false);
  hold.start(2, 10, 10); t.mock.timers.tick(600); t.mock.timers.tick(1000); hold.end(2);
  assert.equal(opened, 1); assert.equal(hold.consumeClick(), true); assert.equal(hold.consumeClick(), false);
  hold.start(3, 10, 10); hold.move(3, 10, 21); t.mock.timers.tick(600);
  assert.equal(opened, 1); assert.equal(hold.consumeClick(), true);
  hold.start(4, 10, 10); hold.cancel(); t.mock.timers.tick(600); assert.equal(opened, 1);
});
const ready: TerminalUpdate = { version: 1, runtimeId: 'r', sequence: 0, rows: 24, cols: 80, state: 'running', control: true };
test('sending brackets multiline input, submits separately, captures the prompt, and releases control', async () => {
  const actions: unknown[] = [];
  const result = await deliverPrompt({ read: async () => { actions.push('read'); return ready; },
    write: async (data, capture) => { actions.push([data, capture]); return { promptWarning: capture ? 'Fixture has no prompt screen' : undefined }; },
    release: async () => { actions.push('release'); },
  }, 'r', 'Research ABC\r\nCompare risks', async () => { actions.push('pause'); });
  assert.deepEqual(actions, ['read', ['\x1b[200~Research ABC\nCompare risks\x1b[201~', false], 'pause', 'read', ['\r', true], 'release']);
  assert.match(result.promptWarning!, /Fixture/);
});
test('invalid drafts never acquire control, and stale or occupied sessions receive no input', async () => {
  for (const text of ['', '  ', 'a'.repeat(8001), '\x1b[31m', 'hello\x00', '\x03']) assert.throws(() => promptPaste(text));
  for (const update of [{ ...ready, control: false }, { ...ready, runtimeId: 'other' }, { ...ready, state: 'exited' as const }]) {
    let writes = 0, releases = 0;
    await assert.rejects(deliverPrompt({ read: async () => update, write: async () => { writes++; return {}; }, release: async () => { releases++; } }, 'r', 'hello'),
      error => error instanceof PromptDeliveryError && !error.uncertain);
    assert.equal(writes, 0); assert.equal(releases, 1);
  }
});
test('uncertain delivery never retries or sends Enter after a failed paste or lost lease', async () => {
  for (const failure of ['paste', 'lease', 'submit']) {
    let reads = 0, writes = 0, releases = 0;
    await assert.rejects(deliverPrompt({
      read: async () => ({ ...ready, control: !(failure === 'lease' && ++reads > 1) }),
      write: async () => { writes++; if (failure === 'paste' || failure === 'submit' && writes === 2) throw new Error('Connection lost'); return {}; },
      release: async () => { releases++; throw new Error('Offline'); },
    }, 'r', 'hello', async () => {}), error => error instanceof PromptDeliveryError && error.uncertain && /check before sending again/.test(error.message));
    assert.equal(writes, failure === 'submit' ? 2 : 1); assert.equal(releases, 1);
  }
});
