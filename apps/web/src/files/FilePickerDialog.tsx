import { useEffect, useRef, useState } from 'react';
import type { DirectoryListing, FileEntry } from '../../../../packages/files/index.ts';
import { fileApi } from './api.ts';
import { FileIcon } from './FileIcon.tsx';

/** What a save picks: a folder and a name the host joins (so remote Windows paths work), or an existing file to replace. */
export type SaveTarget = { parent: string; name: string } | { replace: string };
const isFolder = (entry: FileEntry) => entry.kind === 'directory' || entry.targetKind === 'directory';

/** Chooses a file to open, or where to save, by browsing folders on the workspace's host. */
export function FilePickerDialog({ workspaceId, mode, start, initialName = '', onPick, onClose }: {
  workspaceId: string; mode: 'open' | 'save'; start?: string; initialName?: string;
  onPick: (target: string | SaveTarget) => Promise<void>; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null), nameInput = useRef<HTMLInputElement>(null);
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [name, setName] = useState(initialName), [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  useEffect(() => { if (mode === 'save') { const input = nameInput.current; const dot = initialName.lastIndexOf('.'); input?.setSelectionRange(0, dot > 0 ? dot : initialName.length); } }, [mode, initialName]);
  async function browse(path?: string) {
    setError('');
    try { setListing(await fileApi.list(workspaceId, path)); setSelected(null); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); if (path !== undefined && !listing) await browse(); }
  }
  useEffect(() => { void browse(start); }, [workspaceId, start]); // Opening starts at `start`, falling back to the workspace root.
  async function finish(target: string | SaveTarget) {
    setBusy(true); setError('');
    try { await onPick(target); onClose(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  function submit() {
    if (!listing) return;
    if (mode === 'open') { if (selected) void finish(selected); return; }
    const trimmed = name.trim();
    if (!trimmed) { setError('Enter a file name.'); return; }
    const existing = listing.entries.find(entry => entry.name === trimmed && !isFolder(entry));
    if (existing && !window.confirm(`${trimmed} already exists. Replace it?`)) return;
    void finish(existing ? { replace: existing.path } : { parent: listing.path, name: trimmed });
  }
  const entries = (listing?.entries ?? []).filter(entry => !entry.name.startsWith('.')).sort((a, b) => Number(isFolder(b)) - Number(isFolder(a)) || a.name.localeCompare(b.name));
  return <dialog ref={ref} className="create-dialog file-picker-dialog" aria-labelledby="file-picker-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={event => { event.preventDefault(); submit(); }}>
      <div className="dialog-heading"><h2 id="file-picker-title">{mode === 'open' ? 'Open file' : 'Save as'}</h2><button type="button" className="quiet-button" aria-label="Close" disabled={busy} onClick={onClose}>×</button></div>
      <div className="file-picker-location">
        <button type="button" aria-label="Parent folder" title="Parent folder" disabled={busy || !listing || listing.parent === listing.path} onClick={() => void browse(listing?.parent)}>↑</button>
        <button type="button" title="Workspace folder" disabled={busy || !listing} onClick={() => void browse(listing?.root)}>⌂</button>
        <span title={listing?.path}>{listing?.path ?? 'Loading…'}</span>
      </div>
      <ul className="file-picker-list" role="listbox" aria-label="Folder contents">
        {entries.map(entry => <li key={entry.path} role="option" aria-selected={selected === entry.path}>
          <button type="button" disabled={busy} className={selected === entry.path ? 'is-selected' : undefined}
            onClick={() => { if (isFolder(entry)) void browse(entry.path); else { setSelected(entry.path); if (mode === 'save') setName(entry.name); } }}
            onDoubleClick={() => { if (!isFolder(entry)) { if (mode === 'open') void finish(entry.path); else { setName(entry.name); } } }}>
            <FileIcon kind={isFolder(entry) ? 'directory' : 'file'} name={entry.name} size={16}/><span>{entry.name}</span>
          </button>
        </li>)}
        {listing && !entries.length && <li className="file-picker-empty">This folder is empty.</li>}
        {listing?.truncated && <li className="file-picker-empty">Only the first entries are shown.</li>}
      </ul>
      {mode === 'save' && <label className="file-picker-name">File name<input ref={nameInput} autoFocus required maxLength={255} value={name} disabled={busy} onChange={event => { setName(event.target.value); setSelected(null); }}/></label>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-buttons"><button type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="primary" disabled={busy || !listing || (mode === 'open' ? !selected : !name.trim())}>{busy ? 'Working…' : mode === 'open' ? 'Open' : 'Save'}</button></div>
    </form>
  </dialog>;
}
