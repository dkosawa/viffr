import headless from "@xterm/headless";
import { statSync } from "node:fs";
import { readJson } from "./storage.ts";

interface Checkpoint { runtimeId: string; sequence: number; cols: number; rows: number; snapshot: string }
interface Sample { sequence: number; screenTail: string; lastOutputAt?: number }
/** Read-only compatibility with keepers started before live activity fields existed. */
export class CheckpointActivity {
  private samples = new Map<string, Sample>();
  private pending = new Map<string, Promise<Sample | undefined>>();
  read(runtimeId: string, path: string, now: number): Promise<Sample | undefined> {
    const current = this.pending.get(runtimeId);
    if (current) return current;
    const operation = this.sample(runtimeId, path, now).finally(() => { this.pending.delete(runtimeId); });
    this.pending.set(runtimeId, operation);
    return operation;
  }
  private async sample(runtimeId: string, path: string, now: number): Promise<Sample | undefined> {
    try {
      if (now - statSync(path).mtimeMs > 10000) return undefined;
      const saved = readJson<Checkpoint>(path);
      if (!saved || saved.runtimeId !== runtimeId || typeof saved.snapshot !== "string" || saved.snapshot.length > 8 * 1024 * 1024
          || !Number.isInteger(saved.sequence) || !Number.isInteger(saved.cols) || !Number.isInteger(saved.rows)
          || saved.cols < 2 || saved.cols > 400 || saved.rows < 2 || saved.rows > 200) return undefined;
      const previous = this.samples.get(runtimeId);
      if (previous?.sequence === saved.sequence) return previous;
      const screen = new headless.Terminal({ cols: saved.cols, rows: saved.rows, scrollback: 2000, allowProposedApi: true });
      let screenTail: string;
      try {
        // No onData listener: restoring a snapshot must never answer terminal queries.
        await new Promise<void>(resolve => screen.write(saved.snapshot, resolve));
        const buffer = screen.buffer.active;
        screenTail = Array.from({ length: saved.rows }, (_, index) =>
          buffer.getLine(buffer.baseY + index)?.translateToString(true) ?? "").join("\n").trimEnd().split("\n").slice(-12).join("\n");
      } finally { screen.dispose(); }
      const sample = { sequence: saved.sequence, screenTail, lastOutputAt: previous ? now : undefined };
      this.samples.delete(runtimeId); this.samples.set(runtimeId, sample);
      if (this.samples.size > 256) this.samples.delete(this.samples.keys().next().value!);
      return sample;
    } catch { return undefined; }
  }
}
