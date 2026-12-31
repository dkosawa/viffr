import { setTimeout as delay } from "node:timers/promises";

export interface StartupRead { state: "running" | "exited"; sequence: number; control: boolean }
/** One client's view of a new terminal; every read renews that client's input lease. */
export interface StartupChannel {
  read(after: number): Promise<StartupRead>;
  ready?(): Promise<boolean>;
  write(data: string): Promise<unknown>;
  release(): Promise<unknown>;
}
export interface StartupTiming { bracketedPaste?: boolean; quietMs?: number; timeoutMs?: number; pollMs?: number; submitDelayMs?: number; now?: () => number; sleep?: (ms: number) => Promise<unknown> }
export type StartupResult = "sent" | "exited" | "busy";

/** Terminals take Enter as carriage return; a shell then runs each line, and an AI CLI submits at each line break. */
export const startupKeys = (text: string) => text.replace(/\r\n?|\n/g, "\r");

/**
 * Types a terminal type's startup prompt once the program looks ready: it has drawn something and then
 * stayed quiet briefly. After the timeout it types anyway. It holds input control meanwhile, so a view
 * opened at the same time watches until the prompt is sent. Enter goes separately so full-screen CLIs
 * don't take the text and Enter as one paste.
 */
export async function sendStartupInput(channel: StartupChannel, text: string, submit: boolean, timing: StartupTiming = {}): Promise<StartupResult> {
  const { quietMs = 800, timeoutMs = 20_000, pollMs = 100, submitDelayMs = 150, now = Date.now, sleep = delay } = timing;
  const deadline = now() + timeoutMs;
  let after = -1, changedAt = now(), drawn = false, control = false;
  try {
    for (;;) {
      const result = await channel.read(after);
      if (result.state === "exited") return "exited";
      control = result.control;
      if (result.sequence !== after) { if (after !== -1 || result.sequence > 0) drawn = true; after = result.sequence; changedAt = now(); }
      if (control && drawn && now() - changedAt >= quietMs) break;
      if (now() >= deadline) break;
      await sleep(pollMs);
    }
    if (!control || (channel.ready && !await channel.ready())) return "busy";
    if (text) await channel.write(timing.bracketedPaste ? `\x1b[200~${text.replace(/\r\n?/g, "\n")}\x1b[201~` : startupKeys(text));
    if (submit) { await sleep(submitDelayMs); await channel.write("\r"); }
    return "sent";
  } finally { await channel.release().catch(() => {}); }
}
