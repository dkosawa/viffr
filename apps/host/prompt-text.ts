import type { TerminalProfile } from "../../packages/sessions/index.ts";
import { grokComposer, grokNeedsInput, antigravityMenu, antigravitySetup } from "../../packages/sessions/index.ts";

export interface PromptLine { text: string; wrapped: boolean; hidden?: boolean }
export interface VisiblePrompt { text: string; truncated: boolean }
/** Recognize visible input, never reconstruct secret/non-echoing keystrokes. */
export function visiblePrompt(profile: TerminalProfile, lines: readonly PromptLine[], cursorRow: number, cursorColumn?: number): VisiblePrompt | null {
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
  let start = cursorRow;
  while (start > 0 && !marker.test(lines[start]!.text)) {
    if (!continuation(lines[start]!)) return null;
    start--;
  }
  const prefix = lines[start]!.text.match(marker)?.[0];
  if (!prefix || lines[start]!.wrapped) return null;
  // Empty composers can display suggestions after the cursor. Do not save those as user input.
  if (profile !== "shell" && start === cursorRow && cursorColumn !== undefined && cursorColumn <= prefix.length) return null;
  let end = cursorRow;
  // Include the rest of a composer when the cursor is editing an earlier line.
  while (end + 1 < lines.length && lines[end + 1]!.text.trim() && continuation(lines[end + 1]!) && !marker.test(lines[end + 1]!.text)) end++;
  const selected = lines.slice(start, end + 1);
  if (selected.some(line => line.hidden)) return null;
  let text = selected[0]!.text.slice(prefix.length);
  for (const line of selected.slice(1)) {
    const value = line.wrapped ? line.text : profile === "shell" ? line.text.slice(2) : line.text.slice(Math.min(prefix.length, line.text.length));
    text += (line.wrapped ? "" : "\n") + value;
  }
  text = text.trimEnd();
  if (!text.trim()) return null;
  const limit = 16000;
  return { text: text.slice(0, limit), truncated: text.length > limit || /\[Pasted (?:text|content)\b/i.test(text) };
}
