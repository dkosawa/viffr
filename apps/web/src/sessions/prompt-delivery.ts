import type { TerminalUpdate } from '../../../../packages/sessions/index.ts';

export const MAX_COMPOSED_PROMPT = 8000;
export function promptPaste(text: string, bracketed = true): string {
  if (!text.trim()) throw new Error('Enter a prompt before sending.');
  if (text.length > MAX_COMPOSED_PROMPT) throw new Error(`Keep the prompt under ${MAX_COMPOSED_PROMPT + 1} characters.`);
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text)) throw new Error('Remove terminal control characters from the prompt.');
  const normalized = text.replace(/\r\n?/g, '\n');
  return bracketed ? `\x1b[200~${normalized}\x1b[201~` : normalized.replace(/\n/g, '\r');
}
export class PromptDeliveryError extends Error {
  readonly uncertain: boolean;
  constructor(message: string, uncertain: boolean) { super(message); this.uncertain = uncertain; }
}
/** The paste was acknowledged and the screen check deliberately withheld Enter. */
export class PromptReviewError extends Error {}
export interface PromptChannel {
  read(): Promise<TerminalUpdate>;
  write(data: string, capturePrompt: boolean): Promise<{ promptWarning?: string }>;
  release(): Promise<unknown>;
}
/** No input before Send. Never retry a write with an uncertain acknowledgment. */
export async function deliverPrompt(channel: PromptChannel, runtimeId: string, text: string,
  pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 150)), bracketed = true) {
  const paste = promptPaste(text, bracketed);
  try { return await submitPaste(channel, runtimeId, paste, pause); }
  finally { await channel.release().catch(() => {}); }
}

/** Borrow a panel's existing input lease. Both reads also check the current CLI screen. */
export async function submitPaste(channel: Pick<PromptChannel, 'read' | 'write'>, runtimeId: string, paste: string,
  pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 150))) {
  let attempted = false;
  const check = (update: TerminalUpdate) => {
    if (update.runtimeId !== runtimeId) throw new Error('The terminal changed. Reopen it before sending.');
    if (update.state !== 'running') throw new Error('This terminal has exited.');
    if (!update.control) throw new Error('Another terminal view has input control. Minimize or close that view, wait a few seconds, then try again.');
  };
  try {
    check(await channel.read());
    attempted = true;
    await channel.write(paste, false);
    await pause();
    check(await channel.read());
    return await channel.write('\r', true);
  } catch (error) {
    if (error instanceof PromptReviewError) throw error;
    const reason = error instanceof Error ? error.message : 'Could not reach the terminal.';
    throw new PromptDeliveryError(attempted
      ? `Some or all of the prompt may have reached the terminal. Open it and check before sending again. ${reason}` : reason, attempted);
  }
}
