import test from 'node:test';
import assert from 'node:assert/strict';
import headless from '@xterm/headless';
import { terminalCardText, terminalCopyText } from '../apps/web/src/sessions/terminal-copy-text.ts';

test('copying joins soft wraps while preserving paragraphs, Unicode and blank lines', async () => {
  const terminal = new headless.Terminal({ cols: 12, rows: 4, allowProposedApi: true });
  try {
    await new Promise<void>(resolve => terminal.write('Research Apple and Microsoft\r\n\r\n界🙂 e\u0301', resolve));
    assert.equal(terminalCopyText(terminal.buffer.active).text, 'Research Apple and Microsoft\n\n界🙂 e\u0301');
  } finally { terminal.dispose(); }
});

test('copying excludes concealed and erased text and only captures the active buffer', async () => {
  const terminal = new headless.Terminal({ cols: 60, rows: 4, allowProposedApi: true });
  try {
    await new Promise<void>(resolve => terminal.write('old shell history\x1b[?1049hsecret\r\x1b[2KVisible \x1b[8mhidden\x1b[0m end', resolve));
    const snapshot = terminalCopyText(terminal.buffer.active);
    assert.equal(snapshot.text, 'Visible        end');
    assert.equal(terminalCardText(terminal.buffer.active, terminal.rows), snapshot.text);
    assert.doesNotMatch(snapshot.text, /hidden|secret|history/);
    await new Promise<void>(resolve => terminal.write('\r\x1b[2KNew output', resolve));
    assert.equal(snapshot.text, 'Visible        end', 'selection snapshot is stable as the terminal updates');
  } finally { terminal.dispose(); }
});

test('copying includes retained scrollback and locates the viewed row within the text', async () => {
  const terminal = new headless.Terminal({ cols: 20, rows: 3, scrollback: 20, allowProposedApi: true });
  try {
    await new Promise<void>(resolve => terminal.write(Array.from({ length: 10 }, (_, n) => `Line ${n}`).join('\r\n'), resolve));
    terminal.scrollLines(-3);
    assert.equal(terminalCardText(terminal.buffer.active, terminal.rows), 'Line 4\nLine 5\nLine 6');
    const snapshot = terminalCopyText(terminal.buffer.active);
    assert.ok(snapshot.text.startsWith('Line 0\n'));
    assert.ok(snapshot.text.slice(snapshot.viewportOffset).startsWith(`Line ${terminal.buffer.active.viewportY}`));
  } finally { terminal.dispose(); }
});
