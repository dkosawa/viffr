import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_SUMMARY, viffTitle } from '../../../../packages/viffs/index.ts';
import type { EntryRecord, EntrySummary, ViffRecord } from '../../../../packages/viffs/index.ts';
import { FileIcon } from '../files/FileIcon.tsx';
import { ContextMenu } from '../ui/ContextMenu.tsx';
import { viffApi } from './api.ts';
import { initialTarget, sameTarget } from './documents.ts';
import type { EntryTarget } from './documents.ts';
import { acceptDrop, hasDroppedFiles, readDrop, skippedNote } from './drop.ts';
import type { Dropped } from './drop.ts';
import { encodeSource, newEntryFilesProblem } from './upload.ts';
import type { DataSource } from './upload.ts';
import { message, PickFiles, useFileActions, usePickFiles } from './ViffEntryEdit.tsx';
import { ViffPane } from './ViffPane.tsx';
import { hostBaseName } from './viff-windows.ts';
import './viffs.css';

type Filter = 'all' | 'user' | 'ai';
interface Selection { entry: string; target: EntryTarget; edit: boolean; nonce: number }
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
function ago(iso: string) {
  const seconds = (Date.parse(iso) - Date.now()) / 1000;
  for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]] as const)
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  return relative.format(0, 'second');
}
const formatBytes = (size: number) => size < 1024 ? `${size} B` : size < 1048576 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1048576).toFixed(1)} MB`;
function AuthorBadge({ entry }: { entry: EntrySummary }) {
  const kind = entry.meta?.author.kind;
  return <span className={`viff-author viff-author-${kind ?? 'unknown'}`}>{kind === 'ai' ? 'AI' : kind === 'user' ? 'Person' : '?'}</span>;
}

/** Entries on the left expand to their files; the right side only views or edits the one item selected. Refreshes while visible. */
export function ViffViewer({ workspaceId, path, onOpenFile, onNewOrOpen }: { workspaceId: string; path: string; onOpenFile: (path: string) => void; onNewOrOpen?: () => void }) {
  const [viff, setViff] = useState<ViffRecord | null>(null), [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all'), [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [records, setRecords] = useState<Record<string, EntryRecord>>({}), [recordErrors, setRecordErrors] = useState<Record<string, string>>({});
  const [selection, setSelection] = useState<Selection | null>(null), [adding, setAdding] = useState<NewEntryStart | null>(null), [refresh, setRefresh] = useState(0), [listDrop, setListDrop] = useState(false);
  // Unsaved text is only ever in a form here, so changing what's shown asks first.
  const dirty = useRef(false), started = useRef(false), openWhenLoaded = useRef<string | null>(null), nonce = useRef(0);
  const setDirty = useCallback((value: boolean) => { dirty.current = value; }, []);
  const leave = () => { if (!dirty.current) return true; if (!window.confirm('Discard your unsaved changes?')) return false; dirty.current = false; return true; };
  const changed = useCallback(() => setRefresh(n => n + 1), []);
  const select = useCallback((entry: string, target: EntryTarget, edit = false) => setSelection({ entry, target, edit, nonce: ++nonce.current }), []);

  useEffect(() => {
    let active = true;
    const load = () => { if (!document.hidden) void viffApi.read(workspaceId, path).then(result => { if (active) { setViff(result); setError(''); } }, failure => { if (active) setError(failure.message); }); };
    load();
    const timer = setInterval(load, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [workspaceId, path, refresh]);
  // A finished debate opens on its verdict. Never change selection during later refreshes.
  useEffect(() => {
    if (!viff || started.current) return;
    started.current = true;
    if (!viff.entries.length) setAdding({});
    const verdict = viff.name.startsWith('Debate - ') && viff.entries.find(item => item.hasDescription && item.meta?.summary.startsWith('Final result:'));
    if (verdict) {
      openWhenLoaded.current = verdict.name;
      setExpanded(new Set([verdict.name]));
    }
  }, [viff]);
  // Expanded entries follow each listing (every few seconds), so files added by AI appear.
  useEffect(() => {
    let active = true;
    for (const name of expanded) void viffApi.entry(workspaceId, path, name).then(record => {
      if (!active) return;
      setRecords(current => ({ ...current, [name]: record })); setRecordErrors(({ [name]: _cleared, ...rest }) => rest);
      if (openWhenLoaded.current === name) { openWhenLoaded.current = null; const target = initialTarget(record); select(name, target, target.kind === 'description' && !record.description); }
    }, failure => { if (active) setRecordErrors(current => ({ ...current, [name]: failure.message })); });
    return () => { active = false; };
  }, [workspaceId, path, expanded, viff, select]);

  const shown = viff?.entries.filter(item => filter === 'all' || item.meta?.author.kind === filter) ?? [];
  const counts = { all: viff?.entries.length ?? 0, user: viff?.entries.filter(item => item.meta?.author.kind === 'user').length ?? 0, ai: viff?.entries.filter(item => item.meta?.author.kind === 'ai').length ?? 0 };
  const toggle = (name: string) => {
    if (expanded.has(name)) { setExpanded(current => { const next = new Set(current); next.delete(name); return next; }); return; }
    setExpanded(current => new Set(current).add(name));
    if (!leave()) return;
    if (records[name]) { const target = initialTarget(records[name]!); select(name, target, target.kind === 'description' && !records[name]!.description); } else openWhenLoaded.current = name;
  };
  const created = useCallback((record: EntryRecord) => {
    setAdding(null); setFilter('all'); setRecords(current => ({ ...current, [record.name]: record })); setExpanded(current => new Set(current).add(record.name));
    const target = initialTarget(record); select(record.name, target, target.kind === 'description' && !record.description); changed();
  }, [changed, select]);
  const selectedRecord = selection ? records[selection.entry] : undefined;
  const onEntry = (target: EventTarget) => (target as Element).closest('.viff-entry-group') !== null;

  // A file dropped where nothing takes it would otherwise replace the whole page with that file.
  return <div className="viff-viewer" onDragOver={event => { if (!event.defaultPrevented && event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'none'; } }} onDrop={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}>
    <div className="viff-toolbar">
      {onNewOrOpen && <button className="viff-small" onClick={onNewOrOpen}>New or open…</button>}
      <FileIcon kind="directory" name={hostBaseName(path)} size={20}/><strong title={path}>{viffTitle(hostBaseName(path))}</strong>
      <div className="viff-filters" role="group" aria-label="Show entries by">
        {(['all', 'user', 'ai'] as const).map(value => <button key={value} className={filter === value ? 'active' : ''} aria-pressed={filter === value} onClick={() => setFilter(value)}>
          {value === 'all' ? 'All' : value === 'user' ? 'People' : 'AI'} <small>{counts[value]}</small></button>)}
      </div>
      <button className="viff-add" onClick={() => setAdding({})}>＋ Entry</button>
    </div>
    {error && <p className="viff-error" role="alert">{error} <button onClick={changed}>Retry</button></p>}
    <div className="viff-body">
      <nav className={`viff-entries${listDrop ? ' dropping' : ''}`} aria-label="Entries" title={listDrop ? 'Drop to start a new entry with these files' : undefined}
        onDragOver={event => { const blank = hasDroppedFiles(event.dataTransfer) && !onEntry(event.target); setListDrop(blank); if (blank) { event.preventDefault(); acceptDrop(event.dataTransfer); } }}
        onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setListDrop(false); }}
        onDrop={event => {
          setListDrop(false);
          if (onEntry(event.target) || !hasDroppedFiles(event.dataTransfer)) return;
          event.preventDefault();
          readDrop(event.dataTransfer).then(dropped => setAdding({ dropped }), failure => setAdding({ problem: message(failure) }));
        }}>
        {!viff && !error && <p className="viff-empty">Loading…</p>}
        {viff && !shown.length && <p className="viff-empty">{viff.entries.length ? 'No entries from this author type.' : 'No entries yet.'}</p>}
        {shown.map(item => <EntryRow key={item.name} workspaceId={workspaceId} path={path} item={item} open={expanded.has(item.name)} record={records[item.name]} error={recordErrors[item.name]} selection={selection?.entry === item.name ? selection.target : undefined} onToggle={() => toggle(item.name)} onExpand={() => setExpanded(current => current.has(item.name) ? current : new Set(current).add(item.name))} onChanged={changed}
          onSelect={(target, edit) => { if (selection?.entry === item.name && sameTarget(selection.target, target)) return; if (leave()) select(item.name, target, edit); }}
          onRemoved={file => { if (selection?.entry === item.name && selection.target.kind === 'file' && selection.target.relative === file) { dirty.current = false; setSelection(null); } }}/>)}
      </nav>
      <section className="viff-detail" aria-label="Viewer">
        {selection && selectedRecord ? <ViffPane key={`${selection.entry}:${selection.nonce}`} workspaceId={workspaceId} path={path} entry={selectedRecord} target={selection.target} startEditing={selection.edit} onDirty={setDirty} onChanged={changed} onOpenFile={onOpenFile}/>
          : selection ? <p className="viff-pane-hint">Loading…</p>
          : <p className="viff-pane-hint">{viff?.entries.length ? 'Select an entry or file to view it here.' : ''}</p>}
      </section>
    </div>
    {adding && <AddEntry workspaceId={workspaceId} path={path} start={adding} onClose={() => setAdding(null)} onCreated={created}/>}
  </div>;
}

function EntryRow({ workspaceId, path, item, open, record, error, selection, onToggle, onExpand, onSelect, onChanged, onRemoved }: { workspaceId: string; path: string; item: EntrySummary; open: boolean; record?: EntryRecord; error?: string; selection?: EntryTarget; onToggle: () => void; onExpand: () => void; onSelect: (target: EntryTarget, edit: boolean) => void; onChanged: () => void; onRemoved: (file: string) => void }) {
  const files = useFileActions(workspaceId, path, item.name, onChanged);
  const pickers = usePickFiles(picked => void files.upload(picked));
  const [naming, setNaming] = useState<string | null>(null), [dropping, setDropping] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; file?: string } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const showMenu = (target: Element, point: { x: number; y: number }) => setMenu({ ...point, file: target.closest<HTMLElement>('[data-viff-file]')?.dataset.viffFile });
  const remove = (file: string) => void files.remove(file).then(removed => { if (removed) onRemoved(file); });
  return <>
    <div className={`viff-entry-group${open ? ' open' : ''}${dropping ? ' dropping' : ''}`}
      onDragOver={event => { if (hasDroppedFiles(event.dataTransfer)) { event.preventDefault(); acceptDrop(event.dataTransfer); setDropping(true); } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false); }}
      onDrop={event => { setDropping(false); if (hasDroppedFiles(event.dataTransfer)) { event.preventDefault(); onExpand(); files.drop(event.dataTransfer); } }}
      onContextMenu={event => { event.preventDefault(); showMenu(event.target as Element, { x: event.clientX, y: event.clientY }); }}
      onKeyDown={event => { if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') { event.preventDefault(); const bounds = (event.target as Element).getBoundingClientRect(); showMenu(event.target as Element, { x: bounds.left + 20, y: bounds.top + 20 }); } }}>
      <button className={`viff-entry-row${selection ? ' active' : ''}`} aria-expanded={open} onClick={onToggle} title={item.problem ?? item.meta?.summary}>
        <span className="viff-entry-line"><svg className="viff-chevron" aria-hidden="true" width="10" height="10" viewBox="0 0 10 10"><path d="m3 1.5 3.5 3.5L3 8.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg><AuthorBadge entry={item}/><strong>{item.meta?.summary ?? item.name}</strong></span>
        <small>{item.meta ? `${item.meta.author.name} · ${ago(item.meta.created)}` : item.problem}</small>
      </button>
      {pickers.inputs}
      {open && <div className="viff-files">
        {error ? <p className="viff-error" role="alert">{error}</p> : !record ? <p className="viff-empty">Loading…</p> : <>
          <ul>
            <li><button className={`viff-file${selection?.kind === 'description' ? ' active' : ''}`} onClick={() => onSelect({ kind: 'description' }, !record.description)}><FileIcon kind="file" name="description.md" size={15}/><span>{record.description ? 'Description' : 'Add description'}</span></button></li>
            {record.data.map(data => <li key={data.relative} style={{ paddingLeft: `${(data.relative.split('/').length - 1) * 13}px` }}>
              {data.kind === 'file' ? <><button data-viff-file={data.relative} className={`viff-file${selection?.kind === 'file' && selection.relative === data.relative ? ' active' : ''}`} onClick={() => onSelect({ kind: 'file', relative: data.relative }, false)} title={data.relative}><FileIcon kind="file" name={data.relative} size={15}/><span>{data.relative.split('/').at(-1)}</span><small>{formatBytes(data.size)}</small></button>
                <button className="viff-file-delete" disabled={files.busy} aria-label={`Delete ${data.relative}`} title={`Delete ${data.relative}`} onClick={() => remove(data.relative)}>✕</button></>
                : <span className="viff-file folder" title={data.kind === 'link' ? 'Links aren’t followed in a viff.' : data.relative}><FileIcon kind={data.kind === 'link' ? 'symlink' : 'directory'} size={15}/><span>{data.relative.split('/').at(-1)}</span></span>}
            </li>)}
          </ul>
          {!record.data.length && <p className="viff-empty viff-drop-hint">Drop files here, or right-click to add them.</p>}
          {record.truncated && <p className="viff-empty">Only the first 10,000 items are listed.</p>}
          {naming !== null && <form className="viff-name-file" onSubmit={event => { event.preventDefault(); const name = naming.trim(); void files.create(name).then(done => { if (done) { setNaming(null); onSelect({ kind: 'file', relative: name.replace(/\\/g, '/') }, true); } }); }}>
            <input autoFocus aria-label="New file name" value={naming} onChange={event => setNaming(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setNaming(null); }} placeholder="notes.md"/><button className="viff-small" disabled={files.busy || !naming.trim()}>Create</button></form>}
        </>}
        {files.progress && <p className="viff-empty" role="status">{files.progress}</p>}
        {files.error && <p className="viff-error" role="alert">{files.error}</p>}
      </div>}
    </div>
    {/* Outside the group: React events from a portal still bubble through its parents. */}
    {menu && <ContextMenu point={menu} label={`Actions for ${item.meta?.summary ?? item.name}`} onClose={closeMenu} items={[
      { label: 'New file…', disabled: files.busy, run: () => { onExpand(); setNaming(''); } },
      { label: 'Add files…', disabled: files.busy, run: () => { onExpand(); pickers.pickFiles(); } },
      { label: 'Add folder…', disabled: files.busy, run: () => { onExpand(); pickers.pickFolder(); } },
      ...(menu.file ? [{ label: `Delete ${menu.file.split('/').at(-1)}…`, danger: true, separator: true, disabled: files.busy, run: () => remove(menu.file!) }] : []),
    ]}/>}
  </>;
}

/** How the new entry dialog opens: empty, or with what was dropped on the list. */
interface NewEntryStart { dropped?: Dropped; problem?: string }

function AddEntry({ workspaceId, path, start, onClose, onCreated }: { workspaceId: string; path: string; start: NewEntryStart; onClose: () => void; onCreated: (entry: EntryRecord) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [summary, setSummary] = useState(''), [description, setDescription] = useState(''), [busy, setBusy] = useState(false);
  const startProblem = start.dropped ? newEntryFilesProblem(start.dropped.sources) : null;
  const [error, setError] = useState(start.problem ?? startProblem ?? skippedNote(start.dropped?.skipped ?? 0));
  const [files, setFiles] = useState<DataSource[]>(start.dropped && !startProblem ? start.dropped.sources : []);
  const started = Boolean(summary || description || files.length);
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  const words = summary.trim() ? summary.trim().split(/\s+/).length : 0;
  const cancel = () => { if (!busy && (!started || window.confirm('Discard this new entry?'))) onClose(); };
  const addFiles = (added: readonly DataSource[]) => {
    const merged = [...files, ...added.filter(file => !files.some(known => known.path === file.path))];
    const problem = newEntryFilesProblem(merged);
    setError(problem ?? '');
    if (!problem) setFiles(merged);
  };
  return <dialog ref={dialog} className="create-dialog viff-add-dialog" aria-labelledby="viff-new-entry" onCancel={event => { event.preventDefault(); cancel(); }}>
    <form className="viff-add-form" onDragOver={event => { if (hasDroppedFiles(event.dataTransfer)) { event.preventDefault(); acceptDrop(event.dataTransfer); } }} onDrop={event => {
      if (!hasDroppedFiles(event.dataTransfer)) return;
      event.preventDefault();
      readDrop(event.dataTransfer).then(({ sources, skipped }) => { addFiles(sources); if (skipped) setError(skippedNote(skipped)); }, failure => setError(message(failure)));
    }} onSubmit={event => {
      event.preventDefault(); setBusy(true); setError('');
      Promise.all(files.map(encodeSource)).then(encoded => viffApi.createEntry(workspaceId, path, summary, description, encoded)).then(onCreated, failure => { setError(message(failure)); setBusy(false); });
    }}>
      <h2 id="viff-new-entry">New entry</h2>
      <label>Short description<input autoFocus required maxLength={MAX_SUMMARY} value={summary} onChange={event => setSummary(event.target.value)} placeholder="About six words"/></label>
      <small className={words > 6 ? 'viff-hint warn' : 'viff-hint'}>{words} {words === 1 ? 'word' : 'words'} · also names the entry’s folder</small>
      <label>Longer description <small>(optional, Markdown)</small><textarea value={description} onChange={event => setDescription(event.target.value)} rows={7}/></label>
      <div className="viff-field-title">Files <small>(optional)</small></div>
      <div className="viff-file-actions"><PickFiles disabled={busy} onFiles={addFiles}/></div>
      {files.length ? <ul className="viff-picked">{files.map(file => <li key={file.path}><span title={file.path}>{file.path}</span><small>{formatBytes(file.size)}</small>
        <button type="button" className="viff-file-delete" disabled={busy} aria-label={`Remove ${file.path}`} onClick={() => setFiles(files.filter(item => item !== file))}>✕</button></li>)}</ul>
        : <p className="viff-hint">Drop files here or use the buttons. You can add more later.</p>}
      {error && <p className="viff-error" role="alert">{error}</p>}
      <div className="viff-form-actions"><button type="button" onClick={cancel}>Cancel</button><button type="submit" className="primary" disabled={busy || !summary.trim()}>{busy ? 'Adding…' : 'Add entry'}</button></div>
    </form>
  </dialog>;
}
