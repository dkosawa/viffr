import { useState } from 'react';
import type { Machine, MachineIndex } from '../../../../packages/connections/index.ts';
import { selectedWorkspaces } from '../../../../packages/connections/index.ts';
import { connectionsApi } from './api.ts';
import { leaveDocumentViews } from '../extensions/documents.ts';

export function WorkspaceSelection({ machine, revision, onChanged }: {
  machine: Machine; revision: number; onChanged: (index: MachineIndex) => void;
}) {
  const [draft, setDraft] = useState<{ ids: string[]; revision: number } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const ids = draft?.ids ?? selectedWorkspaces(machine).map(workspace => workspace.id);
  const choose = (ids: string[]) => setDraft({ ids, revision: draft?.revision ?? revision });
  return <details className="workspace-selection">
    <summary>Workspaces on this dashboard · {selectedWorkspaces(machine).length}</summary>
    <p>Choose which workspaces appear here. Hiding a workspace keeps its files and terminals on {machine.name}.</p>
    <form onSubmit={event => {
      event.preventDefault();
      if (busy || !draft || !machine.hostId || !leaveDocumentViews()) return;
      setBusy(true); setError('');
      void connectionsApi.workspaces(machine.id, machine.hostId, ids, draft.revision)
        .then(next => { onChanged(next); setDraft(null); }).catch(error => setError(error instanceof Error ? error.message : String(error)))
        .finally(() => setBusy(false));
    }}>
      <fieldset disabled={busy}>
        <legend>Show on this dashboard</legend>
        <div className="machine-actions"><button type="button" onClick={() => choose(machine.workspaces.map(item => item.id))}>Select all</button><button type="button" onClick={() => choose([])}>Clear selection</button></div>
        {machine.workspaces.map(workspace => <label key={workspace.id} className="workspace-checkbox"><input type="checkbox" checked={ids.includes(workspace.id)} onChange={event => choose(event.target.checked ? [...ids, workspace.id] : ids.filter(id => id !== workspace.id))}/>{workspace.name}</label>)}
        {!machine.workspaces.length && <p>No workspaces are available yet.</p>}
        {error && <p role="alert" className="form-error">{error}</p>}
        <div className="machine-actions"><button className="primary" disabled={!draft || !machine.hostId}>{busy ? 'Saving…' : 'Save workspace selection'}</button>
          {draft && <button type="button" onClick={() => { setDraft(null); setError(''); }}>Reload selection</button>}</div>
      </fieldset>
    </form>
  </details>;
}
