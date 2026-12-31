import { useCallback, useEffect, useState } from 'react';
import { viffTitle } from '../../../../packages/viffs/index.ts';
import type { ViffSummary } from '../../../../packages/viffs/index.ts';
import { fileApi } from '../files/api.ts';
import { FileIcon } from '../files/FileIcon.tsx';
import { viffApi } from './api.ts';

const message = (failure: unknown) => failure instanceof Error ? failure.message : String(failure);
/** The Viff editor's start window: make a new viff or open one, as a desktop document app does. */
export function ViffStart({ workspace, onOpen }: { workspace: { id: string; name: string }; onOpen: (path: string) => void }) {
  const [viffs, setViffs] = useState<ViffSummary[] | null>(null), [listError, setListError] = useState(''), [query, setQuery] = useState('');
  const [name, setName] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  // The list scans the workspace folder, so it loads on opening and on request rather than on a timer.
  const load = useCallback(() => { setListError(''); return viffApi.list(workspace.id).then(result => setViffs(result.viffs), failure => setListError(message(failure))); }, [workspace.id]);
  useEffect(() => { void load(); }, [load]);
  const shown = viffs?.filter(viff => `${viff.name} ${viff.relativePath ?? viff.path}`.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  return <div className="viff-start-window">
    <form className="viff-start-new" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError('');
      // A new workspace has no folder until something needs one; creating a viff is reason enough.
      try { await fileApi.init(workspace.id, workspace.name); onOpen((await viffApi.create(workspace.id, name)).path); }
      catch (failure) { setError(message(failure)); setBusy(false); void load(); }
    }}>
      <h2 id="viff-new-title">New viff</h2>
      <input aria-labelledby="viff-new-title" autoFocus value={name} maxLength={60} disabled={busy} onChange={event => setName(event.target.value)} placeholder="Name"/>
      <p className="viff-hint">Saved as a <code>.viff</code> folder in the workspace folder.</p>
      {error && <p className="viff-error" role="alert">{error}</p>}
      <button className="primary" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create'}</button>
    </form>
    <section className="viff-start-open" aria-labelledby="viff-open-title">
      <div className="viff-start-heading"><h2 id="viff-open-title">Open</h2><button className="viff-small" onClick={() => void load()}>Refresh</button></div>
      {listError ? <p className="viff-error" role="alert">{listError}</p>
        : viffs === null ? <p className="viff-empty">Looking for viffs…</p>
        : !viffs.length ? <p className="viff-empty">No viffs in this workspace yet. Create your first one here.</p>
        : <>{viffs.length > 6 && <input aria-label="Filter viffs" value={query} onChange={event => setQuery(event.target.value)} placeholder="Filter"/>}
          {shown.length ? <ul className="viff-start-list">{shown.map(viff => <li key={viff.path}><button onClick={() => onOpen(viff.path)} title={viff.path}>
            <FileIcon kind="directory" name={viff.name} size={18}/><span><strong>{viffTitle(viff.name)}</strong><small>{viff.relativePath ?? viff.path}</small></span>
            <em>{viff.entries} {viff.entries === 1 ? 'entry' : 'entries'}</em></button></li>)}</ul>
            : <p className="viff-empty">No viffs match that filter.</p>}</>}
    </section>
  </div>;
}
