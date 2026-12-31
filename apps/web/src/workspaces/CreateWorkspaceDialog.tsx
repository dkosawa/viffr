import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { MachineIndex } from '../../../../packages/connections/index.ts';
import { remoteWorkspaceId } from '../../../../packages/connections/index.ts';
import { ConnectMachineForm } from '../connections/ConnectMachineForm.tsx';
import { MachineConnectionStatus } from '../connections/MachineSignIn.tsx';
import { connectionsApi } from '../connections/api.ts';
import { leaveDocumentViews } from '../extensions/documents.ts';
import '../connections/machines.css';

export function CreateWorkspaceDialog({ onCreate, onClose, index, onMachinesChanged, onOpenWorkspace, connectionError }: {
  onCreate: (name: string, description: string, machineId?: string) => Promise<void>; onClose: () => void;
  index: MachineIndex | null; onMachinesChanged: (index: MachineIndex) => void;
  onOpenWorkspace: (id: string) => void; connectionError: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [machineId, setMachineId] = useState('');
  const [existingId, setExistingId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const machine = index?.machines.find(machine => machine.id === machineId);
  const ready = !machineId || machine?.status === 'online';
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    try { await onCreate(name, description, machineId || undefined); onClose(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not create workspace.'); }
    finally { setBusy(false); }
  }
  async function connectExisting(event: FormEvent) {
    event.preventDefault();
    if (busy || !machine?.hostId || !index || !existingId || !leaveDocumentViews()) return;
    setBusy(true); setError(null);
    try {
      // An old all-workspaces connection becomes an explicit selection on first use.
      const ids = [...new Set([...(machine.selectedWorkspaceIds ?? []), existingId])];
      onMachinesChanged(await connectionsApi.workspaces(machine.id, machine.hostId, ids, index.revision));
      onOpenWorkspace(remoteWorkspaceId(machine.id, machine.hostId, existingId)); onClose();
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not connect workspace.'); }
    finally { setBusy(false); }
  }
  return <dialog className="create-dialog workspace-connection-dialog" ref={dialog} aria-labelledby="create-title" aria-describedby="create-description"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="dialog-heading"><span className="workspace-glyph">＋</span><button type="button" className="quiet-button" aria-label="Close new workspace" disabled={busy} onClick={onClose}>×</button></div>
    <h2 id="create-title">New workspace</h2><p id="create-description">Choose where your files and terminals will live.</p>
    <label htmlFor="workspace-machine">Machine</label><select id="workspace-machine" autoFocus value={machineId} disabled={busy} onChange={event => { setMachineId(event.target.value); setExistingId(''); setError(null); }}>
      <option value="">This computer</option>
      {index?.machines.map(machine => <option key={machine.id} value={machine.id}>{machine.name}{machine.status !== 'online' ? ` · ${machine.status}` : ''}</option>)}
      <option value="new">Connect another machine…</option>
    </select>
    {connectionError && <p className="form-error" role="alert">{connectionError}</p>}
    {machineId === 'new' ? <ConnectMachineForm index={index} onChanged={onMachinesChanged} onAdded={setMachineId}/> : <>
      {machine && <MachineConnectionStatus key={machine.id} machine={machine} onChanged={onMachinesChanged}/>}
      {machine?.status === 'online' && machine.hostId && machine.workspaces.length > 0 && <form className="existing-workspaces" onSubmit={connectExisting}>
        <h3>Connect an existing workspace</h3><p>Choose a workspace to add to this dashboard.</p>
        <label htmlFor="existing-workspace">Remote workspace</label><select id="existing-workspace" required disabled={busy} value={existingId} onChange={event => { setExistingId(event.target.value); setError(null); }}>
          <option value="">Choose a workspace…</option>{machine.workspaces.map(workspace => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
        </select><button className="primary" disabled={busy || !existingId}>{busy ? 'Connecting…' : 'Connect workspace'}</button>
      </form>}
      {ready && <form onSubmit={submit}>
        <label htmlFor="workspace-name">Name</label><input id="workspace-name" required maxLength={80} placeholder="e.g. My next project" value={name} disabled={busy} onChange={event => { setName(event.target.value); setError(null); }} />
        <label htmlFor="workspace-description">Description <span>Optional</span></label><textarea id="workspace-description" rows={3} maxLength={500} placeholder="What will you work on here?" value={description} disabled={busy} onChange={event => setDescription(event.target.value)} />
        <p className="storage-note">Files and terminals will live on {machine?.name ?? 'this computer'}.</p>
        <div className="dialog-buttons"><button className="primary" type="submit" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create workspace'}</button></div>
      </form>}
    </>}
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dialog-buttons"><button type="button" disabled={busy} onClick={onClose}>Close</button></div>
  </dialog>;
}
