import type { TerminalProfile } from "../../packages/sessions/index.ts";
import { grokComposer, grokNeedsInput, antigravityMenu, antigravitySetup } from "../../packages/sessions/index.ts";

export interface PromptLine { text: string; wrapped: boolean; hidden?: boolean }
export interface VisiblePrompt { text: string; truncated: boolean }
/** `clipped` means the CLI scrolled the start of a long prompt out of its input box. */
export interface CapturedPrompt extends VisiblePrompt { clipped?: boolean }

const claudeScrolled = /^─{3,} ↑ [1-9]\d* more ─+$/, agyScrolled = /^> ↑ [1-9]\d* more lines?$/;
/** AI CLIs break long prompts at the edge of the screen themselves. Undo that, but keep the person's own line breaks. */
function unwrap(rows: readonly string[], columns: number | undefined) {
  let text = rows[0]!.trimEnd(), previous = text;
  for (const row of rows.slice(1)) {
    const next = row.trimEnd(), word = /^\S*/.exec(next)![0];
    let gap = '\n';
    if (columns && word && previous.trim()) {
      // Rows exclude the two-column margin. The next word would not have fitted, so this break is not the person's.
      const width = columns - 2, last = /\S*$/.exec(previous)![0];
      if (previous.length >= width - 1 && last.length + word.length > width - 2) gap = '';
      else if (previous.length + 1 + word.length >= width) gap = ' ';
    }
    text += gap + next; previous = next;
  }
  return text;
}
const plain = (text: string) => text.replace(/\s/g, '');
const placeholder = /\[Pasted (?:text|content)\b[^\]\n]*\]/gi;
/** Restore what a CLI hides of a long prompt from text this host pasted into the same input box.
 * The visible part must match, so pastes that were edited or discarded are never recorded. */
export function withPastes({ clipped, ...prompt }: CapturedPrompt, pastes: readonly string[]): VisiblePrompt {
  const hidden = prompt.text.match(placeholder) ?? [];
  if (hidden.length && hidden.length === pastes.length) {
    let index = 0;
    const text = prompt.text.replace(placeholder, () => pastes[index++]!).trim();
    return { text: text.slice(0, 16000), truncated: !!clipped || text.length > 16000 };
  }
  if (!clipped) return prompt;
  const pasted = pastes.join('').trim(), tail = plain(prompt.text);
  if (tail.length >= 12 && plain(pasted).endsWith(tail)) return { text: pasted.slice(0, 16000), truncated: true };
  return { text: '…' + prompt.text, truncated: true };
}
/** Recognize visible input, never reconstruct secret/non-echoing keystrokes. */
export function visiblePrompt(profile: TerminalProfile, lines: readonly PromptLine[], cursorRow: number, cursorColumn?: number, columns?: number): CapturedPrompt | null {
  if (!Number.isInteger(cursorRow) || cursorRow < 0 || cursorRow >= lines.length) return null;
  if (profile === "grok") {
    const rows = lines.map(line => line.text);
    if (grokNeedsInput(rows.join("\n"))) return null;
    const box = grokComposer(rows, cursorRow);
    if (!box?.text || lines.slice(box.start, box.bottom).some(line => line.hidden)) return null;
    return { text: box.text.slice(0, 16000), truncated: box.clipped || box.text.length > 16000 };
  }
  if (profile === "antigravity") {
    const screen = lines.map(line => line.text).join("\n");
    if (antigravitySetup(screen) || antigravityMenu(screen)) return null;
  }
  const marker = profile === "shell" ? /^(?:[^$#❯›\n]*?[$#❯›]) / : /^\s*[›❯>][ \u00a0]/; // Claude Code pads its marker with a no-break space.
  const continuation = (line: PromptLine) => line.wrapped || (profile === "shell" ? /^> /.test(line.text) : /^ {2}/.test(line.text) && !/^\s*\? for shortcuts\b/.test(line.text));
  const rule = (row: number) => profile === "claude" && /^─{3}/.test(lines[row]?.text ?? "");
  let start = cursorRow, blank = false, clipped = false;
  while (!marker.test(lines[start]!.text)) {
    if (profile === "claude" && claudeScrolled.test(lines[start]!.text.trim()) && start < cursorRow) { start++; clipped = true; break; }
    if (profile !== "shell" && !lines[start]!.text.trim()) blank = true;
    else if (!continuation(lines[start]!)) return null;
    if (--start < 0) return null;
  }
  // Blank rows belong to a prompt only inside Claude Code's ruled input box.
  if (blank && !clipped && !rule(start - 1)) return null;
  if (profile === "antigravity" && agyScrolled.test(lines[start]!.text.trim()) && start < cursorRow) { start++; clipped = true; }
  const prefix = clipped ? "  " : lines[start]!.text.match(marker)?.[0];
  if (!prefix || lines[start]!.wrapped) return null;
  // Empty composers can display suggestions after the cursor. Do not save those as user input.
  if (profile !== "shell" && start === cursorRow && cursorColumn !== undefined && cursorColumn <= prefix.length) return null;
  let end = cursorRow;
  // Include the rest of a composer when the cursor is editing an earlier line.
  const inside = (row: number) => row < lines.length && continuation(lines[row]!) && !marker.test(lines[row]!.text);
  for (;;) {
    let next = end + 1;
    if (rule(start - 1)) while (next < lines.length && !lines[next]!.text.trim()) next++;
    if (!lines[next]?.text.trim() || !inside(next)) break;
    end = next;
  }
  const selected = lines.slice(start, end + 1);
  if (selected.some(line => line.hidden)) return null;
  const rows = [selected[0]!.text.slice(prefix.length)];
  for (const line of selected.slice(1)) {
    if (line.wrapped) rows[rows.length - 1] += line.text;
    else rows.push(profile === "shell" ? line.text.slice(2) : line.text.slice(Math.min(prefix.length, line.text.length)));
  }
  // Codex marks a scrolled prompt with an arrow on the right edge of its first row.
  if (profile === "codex" && /\S.* ↑$/.test(rows[0]!.trimEnd()) && rows.length > 1) { rows[0] = rows[0]!.trimEnd().slice(0, -1); clipped = true; }
  const text = (profile === "shell" ? rows.join("\n") : unwrap(rows, columns)).trimEnd();
  if (!text.trim()) return null;
  const limit = 16000;
  return { text: text.slice(0, limit), truncated: text.length > limit || clipped || /\[Pasted (?:text|content)\b/i.test(text), ...(clipped ? { clipped } : {}) };
}
