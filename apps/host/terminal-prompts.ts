import headless from "@xterm/headless";
import { join } from "node:path";
import { promptCursor, resourceId } from "../../packages/sessions/index.ts";
import type { TerminalProfile, TerminalPrompt, TerminalUpdate } from "../../packages/sessions/index.ts";
import { readJson, writeJson } from "./storage.ts";
import { visiblePrompt, withPastes } from "./prompt-text.ts";
import type { CapturedPrompt, PromptLine, VisiblePrompt } from "./prompt-text.ts";

export async function promptFromSnapshot(profile: TerminalProfile, snapshot: TerminalUpdate): Promise<CapturedPrompt | null> {
  if (snapshot.version !== 1 || typeof snapshot.snapshot !== "string" || snapshot.snapshot.length > 8 * 1024 * 1024
      || !Number.isInteger(snapshot.cols) || snapshot.cols < 2 || snapshot.cols > 400
      || !Number.isInteger(snapshot.rows) || snapshot.rows < 2 || snapshot.rows > 200) return null;
  const screen = new headless.Terminal({ cols: snapshot.cols, rows: snapshot.rows, scrollback: 2000, allowProposedApi: true });
  try {
    // No onData handler: parsing a snapshot must not send terminal replies.
    await new Promise<void>(resolve => screen.write(snapshot.snapshot!, resolve));
    const buffer = screen.buffer.active;
    const lines: PromptLine[] = Array.from({ length: screen.rows }, (_, row) => {
      const line = buffer.getLine(buffer.baseY + row);
      let hidden = false;
      for (let col = 0; col < screen.cols; col++) if (line?.getCell(col)?.isInvisible()) hidden = true;
      const nextWrapped = buffer.getLine(buffer.baseY + row + 1)?.isWrapped;
      return { text: line?.translateToString(!nextWrapped) ?? "", wrapped: line?.isWrapped ?? false, hidden };
    });
    const cursor = promptCursor(profile, buffer);
    return visiblePrompt(profile, lines, cursor.row, cursor.column, screen.cols);
  } finally { screen.dispose(); }
}

interface SavedPrompt { version: 1; runtimeId: string; lastCommandId: string; prompt: TerminalPrompt | null }
interface WriteRequest {
  runtimeId: string; commandId: string; profile: TerminalProfile; data: string; capture: boolean;
  snapshot: () => Promise<TerminalUpdate>; send: () => Promise<unknown>;
}
export interface PromptWriteResult { promptWarning?: string; promptChecked?: boolean }

/** Host-side recording works with existing keepers and survives browser/host reconnects. */
export class TerminalPrompts {
  private readonly root: string;
  private readonly queues = new Map<string, Promise<unknown>>();
  /** Text pasted since the last Enter, in memory only. Used solely to complete a prompt the CLI shows part of. */
  private readonly pastes = new Map<string, string[]>();
  private readonly submitted: (runtimeId: string, text: string, now: number) => void;
  constructor(root: string, submitted: TerminalPrompts["submitted"] = () => {}) { this.root = root; this.submitted = submitted; }
  private path(runtimeId: string) { return join(this.root, "runtimes", resourceId(runtimeId), "last-prompt.json"); }
  private load(runtimeId: string): SavedPrompt | null {
    const saved = readJson<SavedPrompt>(this.path(runtimeId));
    if (!saved) return null;
    if (saved.version !== 1 || saved.runtimeId !== runtimeId || typeof saved.lastCommandId !== "string"
        || (saved.prompt !== null && (!saved.prompt || typeof saved.prompt.text !== "string" || saved.prompt.text.length > 16000
          || !Number.isFinite(Date.parse(saved.prompt.submittedAt)) || typeof saved.prompt.truncated !== "boolean" || saved.prompt.source !== "visible-input"))) {
      throw new Error("Saved prompt could not be read; existing data was preserved");
    }
    return saved;
  }
  read(runtimeId: string): TerminalPrompt | null { return this.load(runtimeId)?.prompt ?? null; }
  write(input: WriteRequest): Promise<PromptWriteResult> {
    resourceId(input.runtimeId); resourceId(input.commandId);
    return this.exclusive(input.runtimeId, () => this.submit(input));
  }
  /** Approval checks share the input queue so human input cannot interleave with a checked Enter. */
  exclusive<T>(runtimeId: string, run: () => Promise<T>): Promise<T> {
    const prior = this.queues.get(runtimeId) ?? Promise.resolve();
    const operation = prior.catch(() => {}).then(run);
    this.queues.set(runtimeId, operation);
    void operation.finally(() => { if (this.queues.get(runtimeId) === operation) this.queues.delete(runtimeId); }).catch(() => {});
    return operation;
  }
  private remember(runtimeId: string, data: string) {
    // Enter, Ctrl+C and Ctrl+U end or empty the draft.
    if (/^[\r\n\x03\x15]$/.test(data)) { this.pastes.delete(runtimeId); return; }
    const pasted = [...data.matchAll(/\x1b\[200~([\s\S]*?)\x1b\[201~/g)].map(match => match[1]!);
    if (!pasted.length) return;
    const next = [...this.pastes.get(runtimeId) ?? [], ...pasted];
    this.pastes.delete(runtimeId);
    if (next.length <= 50 && next.reduce((size, text) => size + text.length, 0) <= 64_000) this.pastes.set(runtimeId, next);
    if (this.pastes.size > 64) this.pastes.delete(this.pastes.keys().next().value!);
  }
  private async submit(input: WriteRequest): Promise<PromptWriteResult> {
    const enter = input.data === "\r" || (input.profile === "shell" && input.data === "\n");
    if (!input.capture || !enter) { await input.send(); this.remember(input.runtimeId, input.data); return {}; }
    const pastes = this.pastes.get(input.runtimeId) ?? [];
    this.pastes.delete(input.runtimeId);
    let previous: SavedPrompt | null = null, candidate: VisiblePrompt | null = null;
    let warning: string | undefined;
    let repeated = false;
    const submittedAt = new Date().toISOString();
    try {
      previous = this.load(input.runtimeId);
      repeated = previous?.lastCommandId === input.commandId;
      if (!repeated) {
        const snapshot = await input.snapshot();
        if (snapshot.runtimeId !== input.runtimeId || !snapshot.control || snapshot.state !== "running") throw new Error("Input ownership changed");
        const captured = await promptFromSnapshot(input.profile, snapshot);
        candidate = captured && withPastes(captured, pastes);
      }
    } catch { warning = "Input was sent, but the last prompt could not be captured."; }
    // Never save a candidate when the keeper rejects the write. Never retry the keystroke here.
    await input.send();
    if (candidate && input.profile !== "shell") this.submitted(input.runtimeId, candidate.text, Date.parse(submittedAt));
    if (!warning && !repeated) {
      try {
        writeJson(this.path(input.runtimeId), { version: 1, runtimeId: input.runtimeId, lastCommandId: input.commandId,
          prompt: candidate ? { ...candidate, submittedAt, source: "visible-input" } : previous?.prompt ?? null });
      } catch { warning = "Input was sent, but the last prompt could not be saved."; }
    }
    return { promptChecked: true, ...(warning ? { promptWarning: warning } : {}) };
  }
}
