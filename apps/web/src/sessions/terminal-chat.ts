import type { IBuffer, IBufferLine } from '@xterm/xterm';
import { grokComposer, grokNeedsInput, grokWorking, promptCursor, terminalActivity } from '../../../../packages/sessions/index.ts';
import type { TerminalProfile } from '../../../../packages/sessions/index.ts';
import { visibleRow } from './terminal-copy-text.ts';

export interface ChatTurn {
  state: 'ready' | 'working' | 'review' | 'input' | 'unknown';
  prompt?: string;
  reply?: string;
  clipped?: boolean;
  /** Visible text to verify before Enter when the draft is clipped or ends on a wrap. */
  draftTail?: string;
  composer?: 'ready' | 'input';
}

export function chatInput(turn?: ChatTurn) {
  return turn?.state === 'ready' || turn?.state === 'input' ? turn.state
    : turn?.state === 'working' ? turn.composer : undefined;
}

const separator = /^[─━═]{5,}/;
const tool = /^(?:Ran |Explored\b|Edited |Added \d+ files?\b|Called |Searching\b|Searched (?:for|the web)|Read \d+ files?\b|(?:Bash|Read|Edit|Write|Update|Grep|Glob|WebFetch|Task|Agent)\(|Working \(|Thinking…)/i;
const decoration = /^(?:[✻✽✶✳✢✷✦✧✹✴✺·] .*\b(?:for \d|done |tokens)|● How is Claude doing|• Model changed to |\s*▸ |\s*└ |\s*⎿|\s*\? for shortcuts|\s*⏵⏵)/;
const isPrompt = /^[›❯>](?:\s|$)/;
const promptMarker = { codex: '›', claude: '❯', antigravity: '>', grok: '❯' };
const draftLine = (line: string) => /^  \s*\S/.test(line) && !decoration.test(line);

// Scroll indicators aren't part of the user's text. Claude puts one in
// the top rule, Antigravity after its prompt and Codex on the right edge.
function clippedComposer(profile: TerminalProfile, rows: string[], prompt: number, cursor: number, column: number) {
  if (cursor < rows.length - 15) return;
  let start = prompt;
  let last = cursor;
  if (profile === 'codex') {
    if (!/^› .+↑$/.test(rows[prompt] ?? '')) return;
    // At the wrap boundary the caret can sit on an empty continuation.
    if (!rows[cursor]?.trim() && column >= 2) last--;
  } else {
    if (profile === 'claude') {
      start = rows.findLastIndex(row => /^─{3,} ↑ [1-9]\d* more ─+$/.test(row));
      if (start < prompt) return;
    } else if (!/^> ↑ [1-9]\d* more lines?$/.test(rows[prompt] ?? '')) return;
    if (column <= 2 || !/^─{5,}$/.test(rows[cursor + 1] ?? '')) return;
  }
  if (start < 0 || last < start + 2 || last >= rows.length) return;
  const lines = rows.slice(start + 1, last + 1);
  if (lines.every(draftLine)) return lines.map(line => line.trim()).join(' ');
}

// On narrow screens Codex changes "Working" to its current task, then
// truncates the timer or the entire interrupt hint to fit the last line.
function codexBusy(rows: string[], end: number) {
  if (end >= 0 && rows.slice(end + 1).some(line => /\btab to queue\b/i.test(line))) return true;
  const beforePrompt = end < 0 ? rows.slice(-8) : rows.slice(Math.max(0, end - 8), end);
  const last = beforePrompt.findLast(line => line.trim() && !/^\s*└/.test(line));
  if (!last || !/^[•◦] /.test(last)) return false;
  return /\(\d+[hms](?:\s+\d+[ms])?\s*[•·]|\besc to (?:int|can)/i.test(last)
    || /^(?:[•◦] )(?:Working|Planning|Thinking|Reasoning|Analyzing|Exploring|Considering|Reviewing|Preparing|Investigating|Checking)\b/i.test(last)
      && !/[.!?]$/.test(last.trimEnd().replace(/\.\.\.$/, '…'));
}

export function terminalViewKey(workspaceId: string, terminalId: string) {
  return 'viffr.terminalView.' + JSON.stringify([workspaceId, terminalId]);
}

/** Claude suggests a next message in faint text after the caret. Nothing has been typed.
 * The caret may be drawn over the first letter, so that one can be reversed instead. */
function suggestion(line: IBufferLine, column: number) {
  let faint = false;
  for (let i = column; i < line.length; i++) {
    const cell = line.getCell(i);
    if (!cell?.getChars().trim()) continue;
    if (cell.isDim()) faint = true;
    else if (i !== column || !cell.isInverse()) return false;
  }
  return faint;
}

// Read the live end, independent of the user's scroll position. Use only visible
// cells, including for the bounded scrollback above a phone-sized viewport.
function chatRows(buffer: IBuffer, limit: number, profile: TerminalProfile) {
  const rows: string[] = [];
  const { row, column } = promptCursor(profile, buffer);
  let cursor = -1;
  for (let i = Math.max(0, buffer.length - limit); i < buffer.length; i++) {
    const line = buffer.getLine(i);
    if (!line) continue;
    let value = visibleRow(line);
    if (profile === 'claude' && column === 2 && i === buffer.baseY + row && /^❯\s/.test(value) && suggestion(line, column)) value = '❯';
    if (line.isWrapped && rows.length) rows[rows.length - 1] += value;
    else rows.push(value);
    if (i === buffer.baseY + row) cursor = rows.length - 1;
  }
  return { rows: rows.map(row => row.trimEnd()), cursor, column };
}

export function chatScreen(buffer: IBuffer, profile: TerminalProfile): ChatTurn {
  const { rows, cursor, column } = chatRows(buffer, 350, profile);
  const turn = readTurn(profile, rows, cursor, column);
  // A blank continuation alone cannot prove the text belongs to our paste.
  if (column !== buffer.cursorX && !turn.draftTail && chatInput(turn) === 'input') {
    const start = rows.findLastIndex(row => isPrompt.test(row));
    turn.draftTail = rows.slice(start, cursor + 1).join('\n').slice(1).trim();
  }
  return turn;
}

// Capture the visible composer at Enter, never raw keystrokes or menu selections.
export function submittedPrompt(buffer: IBuffer, profile: TerminalProfile) {
  const { rows, cursor, column } = chatRows(buffer, 350, profile);
  const turn = readTurn(profile, rows, cursor, column);
  if (turn.draftTail || chatInput(turn) !== 'input') return;
  if (profile === 'grok') return grokComposer(rows, cursor)?.text || undefined;
  const start = rows.findLastIndex(row => isPrompt.test(row));
  if (cursor < start || (cursor === start && column <= 2)) return;
  const lines = [rows[start]!.slice(1).trim()];
  for (const line of rows.slice(start + 1, cursor + 1)) {
    if (!/^  /.test(line) || decoration.test(line)) return;
    lines.push(line.trim());
  }
  return lines.join(' ').trim() || undefined;
}

// Older exchanges need a following prompt as a boundary. Leave the live
// exchange (including any unfinished response) to the settling timer.
export function earlierTurns(buffer: IBuffer, profile: TerminalProfile): ChatTurn[] {
  const { rows } = chatRows(buffer, 2000, profile);
  if (profile === 'grok') {
    const boundaries = rows.flatMap((row, i) => /^\s*❯ /.test(row) ? [i] : []).slice(-81);
    return boundaries.slice(1).flatMap((end, i) => {
      const turn = grokExchange(rows.slice(boundaries[i], end));
      return turn.prompt && turn.reply ? [turn] : [];
    });
  }
  const prompts = rows.flatMap((row, i) => isPrompt.test(row) ? [i] : []).slice(-82);
  const turns: ChatTurn[] = [];
  for (let i = 0; i + 2 < prompts.length; i++) {
    const start = prompts[i]!;
    const block = rows.slice(rows[start - 1]?.trim() === '‹' ? start - 1 : start, prompts[i + 1]);
    block.push('›');
    const turn = readTurn(profile, block, block.length - 1, 2);
    if (turn.state === 'ready' && turn.prompt && turn.reply) turns.push(turn);
  }
  return turns;
}

// Grok renders past questions outside the box. Tool summaries and the
// elapsed-time line are separate from the unmarked Markdown response.
function grokExchange(rows: string[]): ChatTurn {
  const start = rows.findLastIndex(row => /^\s*❯ /.test(row));
  if (start < 0) return { state: 'ready' };
  const indent = rows[start]!.indexOf('❯');
  const withoutTime = (row: string) => row.trimEnd().replace(/\s+\d{1,2}:\d\d\s*[AP]M$/i, '').trimEnd();
  const question = [withoutTime(rows[start]!.slice(indent + 2))];
  let first = start + 1;
  while (rows[first]?.startsWith(' '.repeat(indent + 2)) && rows[first]?.trim()) {
    question.push(rows[first++]!.trim());
  }
  const prompt = question.join(' ');
  const block = rows.slice(first);
  const last = block.findLastIndex(row => /^\s*◆ /.test(row));
  const parts: string[] = [];
  for (const row of block.slice(last + 1)) {
    if (/^\s*(?:Worked for \d|[╭╰]─|Shift\+Tab:|Tight on space\?)/i.test(row)) break;
    parts.push(withoutTime(row.startsWith(' '.repeat(indent)) ? row.slice(indent) : row));
  }
  return { state: 'ready', prompt, reply: parts.join('\n').trim() || undefined };
}

function grokTurn(rows: string[], cursor: number): ChatTurn {
  if (grokNeedsInput(rows.slice(-30).join('\n'))) return { state: 'review' };
  const box = grokComposer(rows, cursor);
  const body = box ? rows.slice(0, box.start - 1) : rows;
  const working = grokWorking(body.slice(-8).join('\n')) || !!box && grokWorking(rows.slice(box.bottom + 1).join('\n'));
  // The first paste itself starts the session. Keep the occupied composer
  // visible to the second screen check before Viffr sends Enter.
  if (box?.text) {
    const turn: ChatTurn = working ? { state: 'working', composer: 'input' } : { state: 'input' };
    if (box.clipped) turn.draftTail = box.text;
    return turn;
  }
  if (working) return { state: 'working' };
  if (!box) return { state: 'unknown' };
  return grokExchange(body);
}

// These CLIs expose a painted screen, not a provider completion event. Wait
// for a prompt after the reply and ignore tool blocks, footers and feedback.
export function readTurn(profile: TerminalProfile, rows: string[], cursor: number, column: number): ChatTurn {
  if (profile === 'shell') return { state: 'unknown' };
  rows = rows.slice(0, rows.findLastIndex(row => !!row.trim()) + 1);
  if (profile === 'grok') return grokTurn(rows, cursor);
  const tail = rows.slice(-30).join('\n');
  const activity = terminalActivity(profile, 'running', 0, tail);
  if (activity.state === 'attention' || /(?:enter to confirm|↑\/↓ Navigate|^[›❯>]\s*\d+[.)] )/im.test(tail.split('\n').slice(-8).join('\n'))) return { state: 'review' };
  const end = rows.findLastIndex(row => isPrompt.test(row));
  const working = activity.state === 'working' || /esc\s+(?:to\s+)?(?:interrupt|cancel)\b/im.test(rows.slice(-12).join('\n'))
    || (profile === 'codex' && codexBusy(rows, end));
  const draftTail = clippedComposer(profile, rows, end, cursor, column);
  if (draftTail) return working ? { state: 'working', composer: 'input', draftTail } : { state: 'input', draftTail };
  // A phone-sized composer can wrap past the 15-row footer window.
  // Count from its caret only for a continuous, occupied draft. An old prompt
  // above unrelated output must never qualify as an empty input for Chat.
  const recent = rows.length - 15;
  if (end < 0) return { state: working ? 'working' : 'unknown' };
  if (end < recent) {
    // Claude uses a nonbreaking space after its chevron.
    const wrappedDraft = rows[end]![0] === promptMarker[profile] && !!rows[end]!.slice(1).trim() &&
      cursor >= recent && cursor < rows.length && column > 2 &&
      rows.slice(end + 1, cursor + 1).every(draftLine);
    if (!wrappedDraft) return { state: working ? 'working' : 'unknown' };
  }
  if (rows.slice(end + 1).some(row => /^(?:•|●|▸) /.test(row))) return { state: working ? 'working' : 'unknown' };
  // Switching models is not a question. Keep the exchange before it.
  const switched = (row: string) => /^[›❯>]\s*\/model(?:\s|$)/.test(row);
  let body = rows.slice(0, end);
  let start = body.findLastIndex(row => isPrompt.test(row));
  while (start >= 0 && switched(body[start]!)) {
    body = body.slice(0, start);
    start = body.findLastIndex(row => isPrompt.test(row));
  }
  // On a short Codex screen the single-line pinned question sits directly
  // above the remaining answer, even when its opening bullet scrolled away.
  const pinned = profile === 'codex' && body[start - 1]?.trim() === '‹';
  let prompt: string | undefined;
  if (start >= 0) {
    const question = [body[start]!.slice(1).trim()];
    for (const row of body.slice(start + 1)) {
      if (pinned || !/^  \S/.test(row) || decoration.test(row)) break;
      question.push(row.trim());
    }
    prompt = question.join(' ').trim() || undefined;
  }
  const input = rows[end]!.slice(1).trim();
  // Placeholder text sits to the right of the caret on an empty prompt.
  const placeholder = cursor === end && column <= 2 && /^(?:Ask Codex|Explain this codebase|Write tests for|Find and fix|Implement |Improve documentation|Summarize recent|Try "|Type |Ask anything|Send a message)/i.test(input);
  const occupied = !!input && !placeholder;
  if (occupied && cursor !== end && (cursor < end || !rows.slice(end + 1, cursor + 1).every(line => /^  /.test(line))))
    return { state: working ? 'working' : 'unknown' };
  const state = occupied ? 'input' : 'ready';
  if (working) return { state: 'working', prompt, composer: state };
  const block = body.slice(start + 1);
  const marker = profile === 'antigravity' ? /^(?:▸ Thought\b|● |○ Thought\b)/ : /^(?:•|●) /;
  const last = block.findLastIndex(row => marker.test(row) && (profile === 'antigravity' || !decoration.test(row)));
  const clipped = pinned && last < 0;
  if (clipped) {
    // Don't turn tool output or a partial status repaint into an answer.
    if (!block.some(row => /^  \S/.test(row)) ||
        block.some(row => row.trim() && (!row.startsWith('  ') || decoration.test(row) || tool.test(row.trimStart()))))
      return { state, prompt };
  } else if (last < 0 && (profile !== 'antigravity' || start < 0)) return { state, prompt };
  const lead = block[last] ?? '';
  const skip = profile === 'antigravity' && /^(?:▸|○|● (?:Called|Ran|Read|Searched|Viewed) )/.test(lead);
  const reply = block.slice(Math.max(0, last + Number(skip)));
  if (!skip && last >= 0) reply[0] = lead.slice(2);
  if (tool.test(reply[0] ?? '')) return { state, prompt };
  const parts: string[] = [];
  for (const line of reply) {
    if (decoration.test(line) || separator.test(line) || /^(?:✻|✽|✶|✳|✢|✷|✦|✧|✹|✴|✺) /.test(line)) break;
    const text = line.replace(/^  /, '');
    // TUIs often hard-wrap and indent prose even when xterm has no wrap bit.
    const prev = parts.at(-1);
    if (prev && text && !/^\s|^(?:[-*•] |\d+[.)] |[│┌└├─]|#)/.test(text) && !/^\s|[.:!?]$/.test(prev)) {
      parts[parts.length - 1] = prev + ' ' + text;
    } else parts.push(text);
  }
  return { state, prompt, reply: parts.join('\n').trim() || undefined, ...(clipped && { clipped: true }) };
}
