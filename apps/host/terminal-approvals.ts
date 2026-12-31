import headless from '@xterm/headless';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { supportsAutoApproval, approvalSummary, autoApprovalActive, autoApprovalSetting, extendAutoApproval, fullTerminalApproval, resourceId } from '../../packages/sessions/index.ts';
import type { TerminalRecord, TerminalUpdate } from '../../packages/sessions/index.ts';
import type { Catalog } from './storage.ts';
import { readJson, writeJson } from './json-storage.ts';

export function configureAutoApproval(terminalId: string, workspaceId: string, runtimeId: unknown, choice: unknown,
  catalog: Catalog, save: (next: Catalog) => void, now = Date.now(), extension?: { minutes: unknown; expectedUntil: unknown }) {
  resourceId(runtimeId);
  const terminal = catalog.terminals.find(item => item.id === terminalId && item.workspaceId === workspaceId && item.runtimeId === runtimeId);
  if (!terminal) throw new Error('Terminal identity does not match this workspace and runtime');
  if (!supportsAutoApproval(terminal.profile)) throw new Error('Auto-approval is available for Codex, Claude Code and Antigravity terminals');
  if (catalog.workspaceDeletions?.some(item => item.workspaceId === workspaceId) || catalog.terminalDeletions?.some(item => item.terminalId === terminalId)) throw new Error('Terminal deletion is in progress');
  const updated = { ...terminal, autoApproval: choice === 'extend'
    ? extendAutoApproval(terminal.autoApproval, extension?.minutes, extension?.expectedUntil, now) : autoApprovalSetting(choice, now) };
  save({ ...catalog, terminals: catalog.terminals.map(item => item.id === terminalId ? updated : item) });
  return updated;
}

export async function approvalScreen(snapshot: TerminalUpdate): Promise<string | undefined> {
  if (snapshot.version !== 1 || snapshot.state !== 'running' || !snapshot.control || typeof snapshot.snapshot !== 'string'
    || snapshot.snapshot.length > 8 * 1024 * 1024 || !Number.isInteger(snapshot.cols) || snapshot.cols < 2 || snapshot.cols > 400
    || !Number.isInteger(snapshot.rows) || snapshot.rows < 2 || snapshot.rows > 200) return undefined;
  const screen = new headless.Terminal({ cols: snapshot.cols, rows: snapshot.rows, scrollback: 0, allowProposedApi: true });
  try {
    await new Promise<void>(resolve => screen.write(snapshot.snapshot!, resolve));
    const buffer = screen.buffer.active;
    const lines: string[] = [];
    for (let row = 0; row < screen.rows; row++) {
      const line = buffer.getLine(buffer.baseY + row);
      for (let col = 0; col < screen.cols; col++) if (line?.getCell(col)?.isInvisible()) return undefined;
      lines.push(line?.translateToString(true) ?? '');
    }
    return lines.join('\n');
  } finally { screen.dispose(); }
}

interface Channel { read(): Promise<TerminalUpdate>; enter(): Promise<unknown> }
interface Attempt { version: 1; runtimeId: string; fingerprint: string | null }
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
/** Uses existing keeper leases; live readers lend their own channel, idle terminals use a host lease. */
export class TerminalApprovals {
  private observed = new Map<string, { fingerprint: string; eligible: boolean; since: number }>();
  private checked = new Map<string, number>();
  private inputAt = new Map<string, number>();
  private errors = new Map<string, string>();
  private root: string;
  private now: () => number;
  constructor(root: string, now = Date.now) { this.root = root; this.now = now; }
  error(runtimeId: string) { return this.errors.get(runtimeId); }
  humanInput(runtimeId: string) { this.inputAt.set(runtimeId, this.now()); this.observed.delete(runtimeId); }
  private path(runtimeId: string) { return join(this.root, 'runtimes', resourceId(runtimeId), 'approval-attempt.json'); }
  async check(current: () => TerminalRecord | undefined, channel: Channel) {
    const terminal = current();
    if (!terminal || !supportsAutoApproval(terminal.profile) || !autoApprovalActive(terminal.autoApproval, this.now())) return;
    const id = terminal.runtimeId;
    if (this.now() - (this.checked.get(id) ?? -Infinity) < 500 || this.now() - (this.inputAt.get(id) ?? -Infinity) < 1000) return;
    try {
      const snapshot = await channel.read();
      if (snapshot.runtimeId !== id) throw new Error('Runtime identity changed');
      const text = await approvalScreen(snapshot);
      if (text === undefined) return;
      this.checked.set(id, this.now());
      const request = fullTerminalApproval(terminal.profile, text);
      // Antigravity often puts the file/diff above the question. Distinguish
      // consecutive edits without exposing their contents through activity.
      const context = terminal.profile === 'antigravity' && request && !request.detail
        ? text.slice(0, text.lastIndexOf(request.question)) : request?.detail ?? request?.privateDetail ?? '';
      const observation = request ? digest(`${context}\n${request.question}`) : '';
      const previous = this.observed.get(id);
      // Require the one-time answer itself to stay selected for a full
      // interval. A persistent or negative selection has the same question.
      const eligible = request?.canApprove === true;
      if (!previous || previous.fingerprint !== observation || previous.eligible !== eligible) {
        this.observed.set(id, { fingerprint: observation, eligible, since: this.now() }); return;
      }
      if (this.now() - previous.since < 1000) return;
      const saved = readJson<Attempt>(this.path(id));
      if (saved && (saved.version !== 1 || saved.runtimeId !== id || !(saved.fingerprint === null || typeof saved.fingerprint === 'string'))) throw new Error('Saved approval attempt is invalid');
      if (!request) {
        if (saved?.fingerprint) writeJson(this.path(id), { version: 1, runtimeId: id, fingerprint: null });
        this.errors.delete(id); return;
      }
      if (!request.canApprove) return;
      // A resize can rewrap an unanswered menu. Ignore spacing for duplicate
      // suppression only. The final two reads must still match exactly.
      const fingerprint = digest(context.replace(/\s/g, '') + '\n' + request.question.replace(/\s/g, ''));
      if (saved?.fingerprint === fingerprint) return;
      if (saved?.fingerprint) {
        // Older hosts recorded the display summary. Preserve its no-retry
        // guarantee if the host restarted with the same menu on screen.
        const summary = approvalSummary(request);
        const priorDetail = summary.detail ?? (terminal.profile === 'antigravity' ? context : '');
        if (saved.fingerprint === digest(`${priorDetail}\n${summary.question}`)) return;
      }
      // Re-read immediately before Enter, under the same queue as human writes.
      const latest = await channel.read();
      if (latest.runtimeId !== id || latest.sequence !== snapshot.sequence || !latest.control) return;
      const freshText = await approvalScreen(latest);
      if (freshText !== text) return;
      const fresh = current();
      if (!fresh || fresh.runtimeId !== id || !autoApprovalActive(fresh.autoApproval, this.now())
        || this.now() - (this.inputAt.get(id) ?? -Infinity) < 1000) return;
      // Save before sending: an ambiguous transport failure or host restart must never resend Enter.
      writeJson(this.path(id), { version: 1, runtimeId: id, fingerprint });
      await channel.enter();
      this.errors.delete(id);
    } catch (error) { this.errors.set(id, `Auto-approval paused: ${error instanceof Error ? error.message : String(error)}. Review the terminal.`); }
  }
}
