import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { supportsAutoApproval, autoApprovalActive, autoApprovalChoices } from '../../../../packages/sessions/index.ts';
import type { AutoApprovalChoice, TerminalRecord } from '../../../../packages/sessions/index.ts';
import { ContextMenu } from '../ui/ContextMenu.tsx';
import type { ContextMenuItem } from '../ui/ContextMenu.tsx';
import { terminalWindowId } from './terminal-windows.ts';
import type { Sessions } from './terminal-services.tsx';
import { sessionApi } from './api.ts';
import './terminal-approval.css';
import { TimeRemaining } from '../ui/TimeRemaining.tsx';

const labels: Record<AutoApprovalChoice, string> = { off: 'Off', always: 'Always', '30m': 'Next 30 minutes', '1h': 'Next 1 hour', '6h': 'Next 6 hours', '24h': 'Next 24 hours' };
export function autoApprovalLabel(terminal: TerminalRecord) {
  const setting = terminal.autoApproval;
  if (!autoApprovalActive(setting, Date.now())) return setting?.mode === 'until' ? 'Auto-approve expired' : 'Auto-approve off';
  return setting?.mode === 'always' ? 'Auto-approve always' : 'Auto-approve timer running';
}
export function TerminalApprovalActions({ resourceId, services, terminal: record, onChanged, button = false, disabled = false, children, additionalItems = [] }: {
  resourceId?: string; services?: Sessions; terminal?: TerminalRecord; onChanged?: () => void;
  button?: boolean; disabled?: boolean; children?: ReactNode; additionalItems?: ContextMenuItem[];
}) {
  const terminal = record ?? services?.terminals.find(item => terminalWindowId(item.id) === resourceId);
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [extension, setExtension] = useState(30);
  const pending = useRef(false);
  const unavailable = disabled || !!services?.error;
  if (!terminal || !supportsAutoApproval(terminal.profile) && !additionalItems.length) return children;
  async function choose(choice: AutoApprovalChoice | 'extend', minutes?: number) {
    if (pending.current || !terminal || unavailable) return;
    pending.current = true; setBusy(true); setError('');
    try { await sessionApi.autoApproval(terminal, choice, minutes); await (onChanged ? onChanged() : services?.refresh()); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); setPoint(point); }
    finally { pending.current = false; setBusy(false); }
  }
  return <div className="terminal-approval-actions" onContextMenu={event => {
    if (!event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault(); event.stopPropagation();
    (event.currentTarget.querySelector<HTMLButtonElement>('button[aria-haspopup=menu]') ?? event.currentTarget.querySelector('button'))?.focus(); setPoint({ x: event.clientX, y: event.clientY });
  }} onKeyDown={event => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    event.preventDefault(); event.stopPropagation();
    const bounds = (event.target as HTMLElement).getBoundingClientRect(); setPoint({ x: bounds.left, y: bounds.bottom });
  }}>{children}
    {button && supportsAutoApproval(terminal.profile) && <button type="button" className="terminal-auto-approval" aria-haspopup="menu" aria-expanded={!!point}
      disabled={busy || unavailable} title="Automatically accept recognized one-time Yes approvals" onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        const bounds = event.currentTarget.getBoundingClientRect(); setPoint({ x: bounds.left, y: bounds.bottom });
      }}>{busy ? 'Saving…' : terminal.autoApproval?.mode === 'until'
        ? <TimeRemaining until={terminal.autoApproval.until} label="Auto-approve"/> : autoApprovalLabel(terminal)}</button>}
    {point && <ContextMenu point={point} label={`${additionalItems.length ? 'Terminal actions' : 'Auto-approval'} for ${terminal.name}`} onClose={() => setPoint(null)} items={[
      ...additionalItems.filter(item => !item.danger),
      ...(!supportsAutoApproval(terminal.profile) ? [] : [
      { label: autoApprovalLabel(terminal), disabled: true, title: autoApprovalLabel(terminal), run: () => {} },
      ...(terminal.activity?.request ? [{ label: terminal.activity.request.canApprove ? 'Approval requested · Yes selected' : 'Manual answer needed', title: terminal.activity.request.question, disabled: true, run: () => {} }] : []),
      ...autoApprovalChoices.map((choice, index) => ({ label: `Auto-approve: ${labels[choice]}`, separator: index === 0,
        disabled: busy || unavailable, title: choice === 'off' ? 'Stop automatic approval' : 'Press Enter only on recognized one-time Yes approval choices', run: () => void choose(choice) })),
      ]),
      ...additionalItems.filter(item => item.danger),
    ]} footer={supportsAutoApproval(terminal.profile) && (terminal.autoApproval?.mode === 'until' || error) && <div className="approval-timer">
      {terminal.autoApproval?.mode === 'until' && <div role="group" aria-label="Extend auto-approval timer"><TimeRemaining until={terminal.autoApproval.until} label="Auto-approve"/>
      <label><span>Add {extension < 60 ? `${extension} min` : `${Math.floor(extension / 60)}h${extension % 60 ? ' 30m' : ''}`}</span>
        <input type="range" aria-label="Time to add" min={30} max={1440} step={30} value={extension}
          aria-valuetext={`${extension} minutes`} disabled={busy || unavailable} onChange={event => setExtension(Number(event.target.value))}/></label>
      <div className="approval-timer-buttons"><button type="button" disabled={busy || unavailable} onClick={() => void choose('extend', 30)}>+30 min</button>
        <button type="button" disabled={busy || unavailable} onClick={() => void choose('extend', extension)}>{busy ? 'Saving…' : 'Add time'}</button></div></div>}
      {error && <p role="alert">{error}</p>}
    </div>}/>}
  </div>;
}
