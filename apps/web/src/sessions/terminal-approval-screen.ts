import { Terminal } from '@xterm/xterm';
import type { TerminalProfile, TerminalUpdate } from '../../../../packages/sessions/index.ts';
import { terminalApproval } from '../../../../packages/sessions/index.ts';
import { suppressViewQueryReplies } from './terminal-queries.ts';

/** Inspect only the current screen; concealed cells never qualify as an approval. */
export function screenApproval(screen: Terminal, profile: TerminalProfile) {
  const buffer = screen.buffer.active, lines: string[] = [];
  for (let row = 0; row < screen.rows; row++) {
    const line = buffer.getLine(buffer.baseY + row);
    for (let col = 0; col < screen.cols; col++) if (line?.getCell(col)?.isInvisible()) return undefined;
    lines.push(line?.translateToString(true) ?? '');
  }
  return terminalApproval(profile, lines.join('\n'));
}
export async function snapshotApproval(update: TerminalUpdate, profile: TerminalProfile) {
  return inspectSnapshot(update, screen => screenApproval(screen, profile));
}
export async function inspectSnapshot<T>(update: TerminalUpdate, inspect: (screen: Terminal) => T) {
  if (typeof update.snapshot !== 'string') return undefined;
  const screen = new Terminal({ cols: update.cols, rows: update.rows, scrollback: 0, allowProposedApi: true, disableStdin: true });
  const disposeQueries = suppressViewQueryReplies(screen.parser);
  try { await new Promise<void>(resolve => screen.write(update.snapshot!, resolve)); return inspect(screen); }
  finally { disposeQueries(); screen.dispose(); }
}
