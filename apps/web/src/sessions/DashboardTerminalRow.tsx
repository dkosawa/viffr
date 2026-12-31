import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { TerminalRecord } from '../../../../packages/sessions/index.ts';
import { terminalGraphs } from '../../../../packages/sessions/index.ts';
import { terminalTypeOf, useTerminalTypes } from './useTerminalTypes.ts';
import { ContextMenu } from '../ui/ContextMenu.tsx';
import { KillConfirmation } from './KillTerminalButton.tsx';
import { RenameTerminalDialog } from './RenameTerminalDialog.tsx';
import { TerminalRecordIcon } from './TerminalIcon.tsx';
import { TerminalGraphs } from './TerminalGraphs.tsx';
import { sessionApi } from './api.ts';

export function DashboardTerminalRow({ terminal, offline, killUnavailableReason, onOpen, onPrompt, onChanged }: {
  terminal: TerminalRecord; offline: boolean; killUnavailableReason?: string;
  onOpen: (terminal: TerminalRecord) => void; onPrompt: (terminal: TerminalRecord) => void; onChanged: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null), id = useId(), pending = useRef(false);
  const types = useTerminalTypes(terminal.workspaceId);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [confirming, setConfirming] = useState(false), [renaming, setRenaming] = useState<TerminalRecord | null>(null);
  const [busy, setBusy] = useState(false), [removed, setRemoved] = useState(false), [error, setError] = useState('');
  useEffect(() => { if (error && !busy) trigger.current?.focus(); }, [error, busy]);
  const dismissKill = useCallback((restore = true) => { setConfirming(false); if (restore) trigger.current?.focus(); }, []);
  function closeRename() { setRenaming(null); trigger.current?.focus(); }
  async function kill() {
    if (pending.current) return;
    if (offline || killUnavailableReason) {
      setConfirming(false); setError(offline ? 'The host is unavailable. Reconnect before killing this terminal.' : killUnavailableReason!); return;
    }
    pending.current = true; setConfirming(false); setBusy(true); setError('');
    try { await sessionApi.kill(terminal); setRemoved(true); onChanged(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not kill terminal'); }
    finally { pending.current = false; setBusy(false); }
  }
  if (removed) return null;
  return <div className="card-terminal-row" onContextMenu={event => {
    if (!event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault(); event.stopPropagation();
    if (busy) return;
    trigger.current?.focus(); setMenu({ x: event.clientX, y: event.clientY });
  }} onKeyDown={event => {
    if (!event.currentTarget.contains(event.target as Node) || busy) return;
    if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
      event.preventDefault(); event.stopPropagation(); trigger.current?.focus();
      const rect = trigger.current!.getBoundingClientRect(); setMenu({ x: rect.left + 16, y: rect.bottom });
    }
  }}>
    <button ref={trigger} type="button" className="card-terminal" onClick={() => onOpen(terminal)} disabled={busy}
      aria-label={`Open ${terminal.name} (${terminal.profile})`} aria-haspopup="menu" aria-expanded={!!menu}
      title={`${terminal.name} · ${terminal.profile}\nRight-click for last prompt, rename, or kill`}>
      <span className="card-terminal-name"><TerminalRecordIcon terminal={terminal}/><span className="terminal-name-text">{busy ? 'Killing…' : terminal.name}</span></span>
    </button>
    <TerminalGraphs terminal={terminal} visible={terminalGraphs(terminalTypeOf(terminal, types.index.types))} offline={offline}/>
    {error && <p className="card-session-message" role="alert">{error}</p>}
    {menu && <ContextMenu point={menu} label={`Terminal actions for ${terminal.name}`} onClose={() => setMenu(null)} items={[
      { label: 'View last prompt', run: () => onPrompt(terminal) },
      { label: 'Rename…', disabled: offline, run: () => { setError(''); setRenaming(terminal); } },
      { label: 'Kill…', separator: true, danger: true, disabled: offline || !!killUnavailableReason,
        title: offline ? 'The host is unavailable' : killUnavailableReason, run: () => { setError(''); setConfirming(true); } },
    ]}/>}
    {confirming && trigger.current && <KillConfirmation id={id} name={terminal.name} anchor={trigger.current} onDismiss={dismissKill} onConfirm={() => void kill()}/>}
    {renaming && <RenameTerminalDialog terminal={renaming} onClose={closeRename} onChanged={onChanged}/>}
  </div>;
}
