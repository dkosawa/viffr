import type { TerminalApproval, TerminalUpdate } from '../../../../packages/sessions/index.ts';
import { isInputLeaseRejection } from '../../../../packages/sessions/index.ts';
import { promptPaste, PromptDeliveryError, PromptReviewError, submitPaste } from './prompt-delivery.ts';
import { chatInput, type ChatTurn } from './terminal-chat.ts';

export interface DictationChannel {
  read(): Promise<TerminalUpdate>;
  write(data: string, capturePrompt: boolean): Promise<{ promptWarning?: string }>;
  approval(update: TerminalUpdate): Promise<TerminalApproval | undefined>;
  bracketedPaste(): boolean;
}
/** Lends the existing terminal's connection to an explicit dictation action. No reader or lease of its own. */
export class TerminalDictationActions {
  private pending = false;
  private uncertain = false;
  private approved: string | undefined;
  private readonly channel: DictationChannel;
  private readonly runtimeId: string;
  constructor(channel: DictationChannel, runtimeId: string) { this.channel = channel; this.runtimeId = runtimeId; }
  observe(request: TerminalApproval | undefined) {
    const key = request ? JSON.stringify(request) : undefined;
    if (this.approved !== key) this.approved = undefined;
    return this.approved ? undefined : request;
  }
  private async run<T>(action: () => Promise<T>) {
    if (this.pending) throw new Error('Input is still being sent.');
    if (this.uncertain) throw new Error('Check the terminal and reopen this view before sending more input.');
    this.pending = true;
    try { return await action(); }
    catch (error) { if (error instanceof PromptDeliveryError && error.uncertain) this.uncertain = true; throw error; }
    finally { this.pending = false; }
  }
  sendChat(text: string, inspect: (update: TerminalUpdate) => Promise<ChatTurn | undefined>) {
    const bracketed = this.channel.bracketedPaste();
    const paste = promptPaste((bracketed ? text : text.replace(/[\r\n\t\u2028\u2029]+/g, ' ')).trim(), bracketed);
    let pasted = false;
    return this.run(() => submitPaste({
      read: async () => {
        const update = await this.channel.read();
        if (update.version !== 1 || update.runtimeId !== this.runtimeId || !update.control || update.state !== 'running')
          throw new Error('Terminal input is unavailable.');
        const turn = await inspect(update);
        const input = chatInput(turn);
        if (!pasted && input !== 'ready') throw new Error('Check the current prompt in Terminal.');
        const changed = turn?.draftTail && !text.replace(/\s/g, '').endsWith(turn.draftTail.replace(/\s/g, ''));
        if (pasted && (!input || changed))
          throw new PromptReviewError('The terminal changed after pasting. Enter was not sent. Check the prompt before continuing.');
        return update;
      },
      write: async (data, capture) => {
        const result = await this.channel.write(data, capture);
        pasted = true;
        return result;
      },
    }, this.runtimeId, paste));
  }
  insert(text: string, inspect?: (update: TerminalUpdate) => Promise<ChatTurn | undefined>) {
    // Line breaks and tabs from speech must never act as terminal keys.
    const phrase = text.replace(/[\r\n\t\u2028\u2029]+/g, ' ').trim();
    const paste = promptPaste((inspect ? ' ' : '') + phrase + ' ', this.channel.bracketedPaste());
    return this.run(async () => {
      const update = await this.channel.read();
      if (update.version !== 1 || update.runtimeId !== this.runtimeId) throw new Error('The terminal changed. Reopen this view.');
      if (!update.control) throw new Error('Another terminal view has input control.');
      if (update.state !== 'running') throw new Error('This terminal has exited.');
      if (inspect && !chatInput(await inspect(update))) throw new Error('Wait for an agent prompt before inserting files.');
      try { return await this.channel.write(paste, false); }
      catch (error) {
        if (isInputLeaseRejection(error)) throw new Error('Input moved to another screen. Dictation was not inserted.');
        throw new PromptDeliveryError(`Dictated text may have reached the terminal. Check it before trying again. ${error instanceof Error ? error.message : ''}`, true);
      }
    });
  }
  /** Insert, then press Enter only if the text still sits in a recognized prompt. With no `inspect` (a plain shell) there is no prompt to check. */
  async insertAndEnter(text: string, inspect?: (update: TerminalUpdate) => Promise<ChatTurn | undefined>, attach = false,
    pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 150))): Promise<{ promptWarning?: string; beforeEnter?: TerminalUpdate }> {
    const inserted = await this.insert(text, attach ? inspect : undefined);
    // The text arrived, so a withheld Enter is a warning. An error would invite inserting it twice.
    const withheld = { ...inserted, promptWarning: 'Enter not sent. Check the prompt.' };
    return this.run(async () => {
      let update: TerminalUpdate;
      try {
        await pause();
        update = await this.channel.read();
        if (update.version !== 1 || update.runtimeId !== this.runtimeId || !update.control || update.state !== 'running') return withheld;
        if (inspect) {
          const turn = await inspect(update), plain = (value: string) => value.replace(/\s/g, '');
          const tail = plain(turn?.draftTail ?? ''), sent = plain(text);
          if (!chatInput(turn) || !sent.endsWith(tail) && !tail.endsWith(sent)) return withheld;
        }
      } catch { return withheld; }
      try { return { ...await this.channel.write('\r', true), beforeEnter: update }; }
      catch (error) {
        if (isInputLeaseRejection(error)) return withheld;
        throw new PromptDeliveryError(`Enter may have reached the terminal. Check it before sending again. ${error instanceof Error ? error.message : ''}`, true);
      }
    });
  }
  enter(expected?: TerminalApproval) {
    return this.run(async () => {
      const update = await this.channel.read();
      if (update.version !== 1 || update.runtimeId !== this.runtimeId) throw new Error('The terminal changed. Reopen this view.');
      if (!update.control) throw new Error('Another terminal view has input control.');
      if (update.state !== 'running') throw new Error('This terminal has exited.');
      if (expected) {
        const current = this.observe(await this.channel.approval(update));
        if (!current?.canApprove || current.kind !== 'approval' || JSON.stringify(current) !== JSON.stringify(expected)) throw new Error('The approval changed. Review the current question.');
      }
      try {
        const result = await this.channel.write('\r', !expected);
        if (expected) this.approved = JSON.stringify(expected);
        return { ...result, beforeEnter: update };
      } catch (error) {
        if (isInputLeaseRejection(error)) throw new Error('Input moved to another screen. Enter was not sent.');
        throw new PromptDeliveryError(`Enter may have reached the terminal. Check it before sending again. ${error instanceof Error ? error.message : ''}`, true);
      }
    });
  }
}
