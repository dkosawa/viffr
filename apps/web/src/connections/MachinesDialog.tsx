import { useEffect, useRef, useState } from 'react';
import type { MachineIndex } from '../../../../packages/connections/index.ts';
import { connectionsApi } from './api.ts';
import { leaveDocumentViews } from '../extensions/documents.ts';
import './machines.css';
import { ConnectMachineForm } from './ConnectMachineForm.tsx';
import { MachineSignIn } from './MachineSignIn.tsx';
import { WorkspaceSelection } from './WorkspaceSelection.tsx';
export function MachinesDialog({ index, error, onChanged, onClose }: {
  index: MachineIndex | null; error: string; onChanged: (index: MachineIndex) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false), [failure, setFailure] = useState('');
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close(); }, []);
  async function run(action: () => Promise<MachineIndex>) {
    if (busy) return;
    setBusy(true); setFailure('');
    try { onChanged(await action()); } catch (error) { setFailure(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  return <dialog className="create-dialog machines-dialog" ref={dialog} aria-labelledby="machines-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="dialog-heading"><span className="workspace-glyph">⌘</span><button type="button" className="quiet-button" aria-label="Close machines" disabled={busy} onClick={onClose}>×</button></div>
    <h2 id="machines-title">Your machines</h2><p>Bring remote workspaces into this dashboard. Files and terminals stay on their machine.</p>
    <ul className="machine-list"><li><strong>This computer</strong><span className="machine-state online">Local service</span></li>
      {index?.machines.map(machine => <li key={machine.id}><div><strong>{machine.name}</strong><span className={`machine-state ${machine.status}`}>{machine.status}</span>
        <small>{machine.kind === 'ssh' ? `${machine.username ? machine.username + '@' : ''}${machine.host}` : machine.kind === 'tailscale' ? `Tailscale · ${machine.host}` : 'Existing tunnel'} · {machine.workspaces.length} workspaces</small>
        {machine.error && <p role="status">{machine.error}</p>}
        {machine.status !== 'online' && machine.lastSeen && <small>Last connected {new Date(machine.lastSeen).toLocaleString()}</small>}</div>
        <MachineSignIn machine={machine} onChanged={onChanged}/>
        {machine.hostId && <WorkspaceSelection machine={machine} revision={index.revision} onChanged={onChanged}/>}
        <div className="machine-actions"><button type="button" disabled={busy} onClick={() => void run(() => connectionsApi.action(machine.id, 'connect'))}>Reconnect</button>
          {machine.enabled && <button type="button" disabled={busy} onClick={() => { if (leaveDocumentViews()) void run(() => connectionsApi.action(machine.id, 'disconnect')); }}>Disconnect</button>}
          <button type="button" disabled={busy} onClick={() => { if (leaveDocumentViews() && window.confirm(`Forget “${machine.name}” from this dashboard? Its remote workspaces and running terminals will remain on that machine.`)) void run(() => connectionsApi.action(machine.id, 'remove')); }}>Forget</button></div>
      </li>)}</ul>
    <h3>Add a machine</h3>
    <ConnectMachineForm index={index} onChanged={onChanged} onAdded={() => {}}/>
    {(failure || error) && <p className="form-error" role="alert">{failure || error}</p>}
    <div className="dialog-buttons"><button type="button" disabled={busy} onClick={onClose}>Done</button></div>
  </dialog>;
}
