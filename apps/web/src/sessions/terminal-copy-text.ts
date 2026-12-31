import type { IBuffer, IBufferLine } from '@xterm/xterm';

export interface TerminalCopyText { text: string; viewportOffset: number }

/** Read rendered cells only: preserve real newlines, join soft wraps, and hide concealed cells. */
export function terminalCopyText(buffer: IBuffer): TerminalCopyText {
  let text = '', viewportOffset = 0;
  for (let row = 0; row < buffer.length; row++) {
    const line = buffer.getLine(row);
    if (!line) continue;
    if (row && !line.isWrapped) text += '\n';
    if (row === buffer.viewportY) viewportOffset = text.length;
    const value = visibleRow(line);
    text += buffer.getLine(row + 1)?.isWrapped ? value : value.trimEnd();
  }
  text = text.trimEnd();
  return { text, viewportOffset: Math.min(viewportOffset, text.length) };
}

export function visibleRow(line: IBufferLine, columns = line.length) {
  let value = '';
  for (let column = 0; column < columns; column++) {
    const cell = line.getCell(column);
    if (!cell || !cell.getWidth()) continue;
    value += cell.isInvisible() ? ' '.repeat(cell.getWidth()) : cell.getChars() || ' ';
  }
  return value;
}

/** Use the last rendered viewport, even for parked terminals. Never request control or scrollback. */
export function terminalCardText(buffer: IBuffer, rows: number) {
  const lines: string[] = [];
  for (let i = 0; i < rows; i++) {
    const line = buffer.getLine(buffer.viewportY + i);
    if (line) lines.push(visibleRow(line).trimEnd());
  }
  return lines.join('\n').trimEnd();
}

export const terminalScreens = new WeakMap<HTMLElement, () => string | Promise<string>>();
