import { useEffect, useRef, useState } from 'react';
import type { DashboardWorkspace, Machine, MachineIndex } from '../../../../packages/connections/index.ts';
import { connectionsApi } from './api.ts';
import { MachineConnectionStatus } from './MachineSignIn.tsx';

export function ReconnectWorkspaceDialog({ workspace, machine, onChanged, onOpen, onClose }: {
  workspace: DashboardWorkspace; machine?: Machine; onChanged: (index: MachineIndex) => void;
  onOpen: (id: string) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), started = useRef(false);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close(); }, []);
  useEffect(() => {
    if (started.current || !machine) return;
    started.current = true;
    if (machine.status === 'online' || machine.status === 'connecting' || machine.challenge) return;
    setStarting(true);
    void connectionsApi.action(machine.id, 'connect').then(onChanged)
      .catch(error => setError(error instanceof Error ? error.message : String(error))).finally(() => setStarting(false));
  }, [machine, onChanged]);
  return <dialog className="create-dialog workspace-connection-dialog" ref={dialog} aria-labelledby="reconnect-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="dialog-heading"><span className="workspace-glyph">⌘</span><button type="button" className="quiet-button" aria-label="Close connection" onClick={onClose}>×</button></div>
    <h2 id="reconnect-title">Reconnect {workspace.name}</h2><p>{workspace.machineName}</p>
    {starting ? <p role="status">Starting connection…</p> : machine ? <MachineConnectionStatus machine={machine} onChanged={onChanged}/> : <p role="alert">This saved machine connection is no longer available.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dialog-buttons"><button type="button" onClick={onClose}>Close</button>
      {machine?.status === 'online' && <button type="button" className="primary" onClick={() => { onOpen(workspace.id); onClose(); }}>Open workspace</button>}
    </div>
  </dialog>;
}
