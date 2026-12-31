import type { IBuffer } from '@xterm/xterm';
import { grokComposer, type TerminalActivity, type TerminalProfile } from '../../../../packages/sessions/index.ts';
import { chatScreen } from './terminal-chat.ts';
import { visibleRow } from './terminal-copy-text.ts';

export const modelCommand = '/model';
const typed = /^(\s*(?:│ )?[›❯>][\s ])\/model\s*(?:│\s*)?$/;

function screenRows(buffer: IBuffer, height: number) {
  return Array.from({ length: height }, (_, i) => {
    const line = buffer.getLine(buffer.baseY + i);
    return line ? visibleRow(line).trimEnd() : '';
  });
}

/** Cells between the start of the composer and its caret when it holds exactly
 * `/model`. Read the caret's own row: completion menus repeat the command. */
export function typedModelCommand(buffer: IBuffer): number | undefined {
  const line = buffer.getLine(buffer.baseY + buffer.cursorY);
  const prefix = line && typed.exec(visibleRow(line))?.[1];
  if (prefix === undefined) return;
  const length = buffer.cursorX - prefix.length;
  // Grok keeps a space after the command when its menu is dismissed.
  return length === modelCommand.length || length === modelCommand.length + 1 ? length : undefined;
}

const heading: Partial<Record<TerminalProfile, RegExp>> = {
  codex: /^\s*Select (?:Model|Reasoning)\b/,
  claude: /^\s*Select model\s*$/,
  antigravity: /^\s*Switch Model\s*$/,
};

/** A visible model, effort or context step in the CLI's own picker. */
export function modelPickerOpen(buffer: IBuffer, height: number, profile: TerminalProfile): boolean {
  const rows = screenRows(buffer, height);
  // Grok picks inside its composer, with the remaining steps as a hint.
  if (profile === 'grok') return /^\/model\s+\S/.test(grokComposer(rows)?.text ?? '');
  return !!heading[profile] && rows.some(row => heading[profile]!.test(row));
}

/** Claude saves Enter as the default for new sessions and offers S for this one. */
export function sessionOnlyChoice(buffer: IBuffer, height: number, profile: TerminalProfile): boolean {
  return profile === 'claude' && modelPickerOpen(buffer, height, profile) &&
    /\bs to use this session only\b/.test(screenRows(buffer, height).join(' ').replace(/\s+/g, ' '));
}

/** A busy CLI may still accept a follow-up prompt. Never put /model into it. */
export function modelPrompt(buffer: IBuffer, height: number, profile: TerminalProfile, activity?: TerminalActivity['state']) {
  // A picker can itself say “esc to cancel”, which Chat treats as work.
  if (modelPickerOpen(buffer, height, profile)) return 'listed';
  if (activity === 'attention') return 'review';
  const turn = chatScreen(buffer, profile);
  return activity === 'working' && turn.state !== 'review' ? 'working' : turn.state;
}
