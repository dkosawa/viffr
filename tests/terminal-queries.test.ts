import test from 'node:test';
import assert from 'node:assert/strict';
import headless from '@xterm/headless';
import { suppressViewQueryReplies } from '../apps/web/src/sessions/terminal-queries.ts';

test('view replay cannot answer queries that belong to the persistent runtime', async () => {
  const terminal = new headless.Terminal({ allowProposedApi: true });
  const dispose = suppressViewQueryReplies(terminal.parser);
  const replies: string[] = []; terminal.onData(data => replies.push(data));
  try {
    await new Promise<void>(resolve => terminal.write('hello\x1b[5n\x1b[6n\x1b[c\x1b[>c\x1b[18t\x1b[?2026$p\x1b]10;?\x07', resolve));
    assert.deepEqual(replies, []);
    assert.equal(terminal.buffer.active.getLine(0)?.translateToString(true), 'hello');
  } finally { dispose(); terminal.dispose(); }
});
