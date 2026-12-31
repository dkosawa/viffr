import headless from '@xterm/headless';
import { dimensions } from '../../../packages/sessions/index.ts';
import type { TerminalUpdate } from '../../../packages/sessions/index.ts';

/** A disposable projection: never answers queries or sends anything back to the PTY. */
export async function screenText(update: TerminalUpdate, maxLines: number) {
  dimensions(update.cols, update.rows);
  if (typeof update.snapshot !== 'string' || update.snapshot.length > 8 * 1024 * 1024) throw new Error('Invalid terminal snapshot.');
  const screen = new headless.Terminal({ cols: update.cols, rows: update.rows, scrollback: 2000, allowProposedApi: true });
  try {
    await new Promise<void>(resolve => screen.write(update.snapshot!, resolve));
    const buffer = screen.buffer.active, start = Math.max(0, buffer.length - maxLines);
    const text = Array.from({ length: buffer.length - start }, (_, i) => buffer.getLine(start + i)?.translateToString(true) ?? '').join('\n').trimEnd();
    return { text, truncated: start > 0, buffer: buffer.type };
  } finally { screen.dispose(); }
}
