import { localStorage } from '../account.ts';
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sortEntries, hostPathName, hostPathBreadcrumbs, mediaType } from "../../../../packages/files/index.ts";
import { FileTransferDialog } from './FileTransfer.tsx';
import { isViffName } from "../../../../packages/viffs/index.ts";
import type { DirectoryListing, FileEntry, FileLibrary, FileViewMode } from "../../../../packages/files/index.ts";
import { fileApi, fileRequest } from "./api.ts";
import { FileIcon, ViewIcon } from "./FileIcon.tsx";
import { FileEntries, formatBytes } from "./FileEntries.tsx";
import { assertSavedBeforePathChange } from "../extensions/documents.ts";
import { FileActionDialog } from "./FileActionDialog.tsx";
import { FileContextMenu } from "./FileContextMenu.tsx";
import { writeFileDrag } from "./file-drag.ts";
import type { FileMenuItem } from "./FileContextMenu.tsx";
import "./files.css";
import type { FileAction } from "./FileActionDialog.tsx";

export function FileBrowser({ workspaceId, root, library, requestedLocation, onOpen, onLibraryChange, onUpdateLibrary, onPathsChanged }: {
  workspaceId: string; root: string; library: FileLibrary; requestedLocation: { path: string; key: number } | null;
  onOpen: (path: string) => Promise<void>; onLibraryChange: () => Promise<void>;
  onUpdateLibrary: (action: string, input: unknown) => Promise<unknown>;
  onPathsChanged: (from: string, to?: string) => void;
}) {
  const storageKey = `workspace-framework.file-location.v1:${workspaceId}`;
  const [location, setLocation] = useState(() => { try { return localStorage.getItem(storageKey) || root; } catch { return root; } });
  const [listing, setListing] = useState<DirectoryListing | null>(null), [error, setError] = useState("");
  const [loading, setLoading] = useState(true), [refresh, setRefresh] = useState(0), [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string[]>([]), [filter, setFilter] = useState("");
  const [sort, setSort] = useState<"name" | "modifiedAt" | "size">("name"), [descending, setDescending] = useState(false);
  const [action, setAction] = useState<FileAction | null>(null), [notice, setNotice] = useState("");
  const [transferPath, setTransferPath] = useState<string>();
  const [clipboard, setClipboard] = useState<{ entries: FileEntry[]; cut: boolean } | null>(null);
  const [context, setContext] = useState<{ x: number; y: number } | null>(null), [pathText, setPathText] = useState(location);
  const closeContext = useCallback(() => setContext(null), []);
  const trail = useRef<string[]>([]), forward = useRef<string[]>([]), anchor = useRef<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const entries = useMemo(() => sortEntries((listing?.entries ?? []).filter(e => (library.preferences.showHidden || !e.name.startsWith(".")) && e.name.toLocaleLowerCase().includes(filter.toLocaleLowerCase())), sort, descending), [listing, library.preferences.showHidden, filter, sort, descending]);
  const chosen = (listing?.entries ?? []).filter(e => selected.includes(e.path));
  const single = chosen.length === 1 && !chosen[0]!.unavailable ? chosen[0] : undefined;
  const downloadable = single && (single.kind === 'file' || single.targetKind === 'file') ? single : undefined;
  function navigate(path: string) { if (path === location) { setRefresh(n => n + 1); return; } trail.current.push(location); forward.current = []; setLocation(path); setFilter(""); setContext(null); }
  useEffect(() => { if (requestedLocation) navigate(requestedLocation.path); }, [requestedLocation]);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError(""); setSelected([]); setContext(null); setPathText(location);
    void fileApi.list(workspaceId, location, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setListing(result);
      if (result.path !== location) setLocation(result.path);
      try { localStorage.setItem(storageKey, result.path); } catch { setNotice("This folder location could not be remembered in this browser."); }
    }).catch(e => { if (!controller.signal.aborted) { setListing(null); setError(e.message); } }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId, location, refresh, storageKey]);
  async function run(operation: () => Promise<unknown>) { setBusy(true); setError(""); try { await operation(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  async function open(entry: FileEntry) {
    if (entry.unavailable) { setError(entry.unavailable); return; }
    // A .viff folder opens like a file, in the app chosen for it; "Show contents" browses inside.
    if (entry.kind === "directory" && isViffName(entry.name)) await run(() => onOpen(entry.path));
    else if (entry.kind === "directory" || entry.targetKind === "directory") navigate(entry.path);
    else if (entry.kind === "file" || entry.targetKind === "file") {
      if (mediaType(entry.path) || entry.size > 2 * 1024 * 1024) setTransferPath(entry.path);
      else await run(() => onOpen(entry.path));
    }
    else setError(entry.kind === "symlink" ? "The link target is missing, inaccessible, or not a regular file or folder." : "Special files cannot be opened in this viewer.");
  }
  function select(entry: FileEntry, extend: boolean, range: boolean) {
    setContext(null);
    if (range && anchor.current) {
      const a = entries.findIndex(e => e.path === anchor.current), b = entries.indexOf(entry);
      if (a !== -1) { setSelected(entries.slice(Math.min(a, b), Math.max(a, b) + 1).map(e => e.path)); return; }
    }
    anchor.current = entry.path;
    setSelected(current => extend ? current.includes(entry.path) ? current.filter(p => p !== entry.path) : [...current, entry.path] : [entry.path]);
  }
  async function updatePreference(value: Partial<FileLibrary["preferences"]>) { await run(() => onUpdateLibrary("preferences", { preferences: { ...library.preferences, ...value } })); }
  async function transfer(items: FileEntry[], destination: string, cut: boolean, name?: string) {
    if (cut) for (const entry of items) assertSavedBeforePathChange(entry.path);
    let completed = 0;
    try {
      for (const entry of items) {
        const result = await fileRequest<{ path: string }>(workspaceId, cut ? "move" : "copy", { path: entry.path, parent: destination, name: items.length === 1 && name ? name : entry.name });
        if (cut) onPathsChanged(entry.path, result.path);
        completed++;
      }
      setNotice(`${completed} item${completed === 1 ? "" : "s"} ${cut ? "moved" : "copied"}.`);
    } catch (error) { throw new Error(`${completed} of ${items.length} items completed. ${error instanceof Error ? error.message : String(error)}`); }
    finally { setRefresh(n => n + 1); await onLibraryChange(); if (cut) setClipboard(null); }
  }
  async function submit(values: { name: string; path: string }) {
    if (!action) return;
    if (["rename", "move", "delete"].includes(action)) for (const entry of chosen) assertSavedBeforePathChange(entry.path);
    if (action === "bookmark") await onUpdateLibrary("bookmark", { path: values.path });
    else if (action === "file" || action === "directory") await fileRequest(workspaceId, "create", { parent: location, name: values.name, kind: action });
    else if (action === "copy" || action === "move") await transfer(chosen, values.path, action === "move", values.name);
    else if (action === "rename" && chosen[0]) {
      const result = await fileRequest<{ path: string }>(workspaceId, "rename", { path: chosen[0].path, parent: location, name: values.name });
      onPathsChanged(chosen[0].path, result.path);
    } else if (action === "delete") {
      let completed = 0;
      try { for (const entry of chosen) { await fileRequest(workspaceId, "delete", { path: entry.path, confirmPath: entry.path }); onPathsChanged(entry.path); completed++; } }
      catch (error) { throw new Error(`${completed} items deleted. ${error instanceof Error ? error.message : String(error)}`); }
      finally { setRefresh(n => n + 1); await onLibraryChange(); }
    }
    setSelected([]); setRefresh(n => n + 1); await onLibraryChange();
  }
  const parent = listing?.parent ?? root;
  const breadcrumbs = listing ? hostPathBreadcrumbs(listing.scope, listing.path) : [];
  function copy(cut: boolean) { setClipboard({ entries: chosen, cut }); setNotice(`${chosen.length} item${chosen.length === 1 ? "" : "s"} ready to ${cut ? "move" : "copy"}. Open a destination and paste.`); }
  function paste() {
    if (!clipboard || !listing) return;
    if (clipboard.cut && !window.confirm("Move these items here? Save any open edits first; affected editor windows will reload.")) return;
    void run(() => transfer(clipboard.entries, location, clipboard.cut));
  }
  const unavailable = busy || loading || !listing;
  const menuItems: FileMenuItem[] = [
    ...(chosen.length ? [
      { label: "Open", shortcut: "Enter", disabled: chosen.length !== 1 || unavailable, run: () => void open(chosen[0]!) },
      ...(downloadable ? [{ label: 'Download…', disabled: unavailable, run: () => setTransferPath(downloadable.path) }] : []),
      ...(chosen.length === 1 && chosen[0]!.kind === "directory" && isViffName(chosen[0]!.name) ? [{ label: "Show contents", disabled: unavailable, run: () => navigate(chosen[0]!.path) }] : []),
      { label: "Rename", shortcut: "F2", disabled: chosen.length !== 1 || unavailable, run: () => setAction("rename") },
      { label: "Cut", shortcut: "Ctrl/Cmd X", separator: true, disabled: unavailable, run: () => copy(true) },
      { label: "Copy", shortcut: "Ctrl/Cmd C", disabled: unavailable, run: () => copy(false) },
    ] : []),
    { label: "Paste", shortcut: "Ctrl/Cmd V", disabled: !clipboard || unavailable, run: paste },
    ...(chosen.length ? [
      { label: "Copy to folder…", disabled: unavailable, run: () => setAction("copy") },
      { label: "Move to folder…", disabled: unavailable, run: () => setAction("move") },
      { label: "Bookmark", separator: true, disabled: chosen.length !== 1 || unavailable, run: () => void run(() => onUpdateLibrary("bookmark", { path: chosen[0]!.path })) },
      { label: "Delete…", shortcut: "Del", danger: true, disabled: unavailable, run: () => setAction("delete") },
    ] : [
      { label: "Bookmark this folder", disabled: unavailable, run: () => void run(() => onUpdateLibrary("bookmark", { path: location })) },
    ]),
    { label: "New folder…", separator: true, disabled: unavailable, run: () => { setSelected([]); setAction("directory"); } },
    { label: "New file…", disabled: unavailable, run: () => { setSelected([]); setAction("file"); } },
    { label: "Refresh", separator: true, disabled: unavailable, run: () => setRefresh(n => n + 1) },
  ];
  return <section className="file-browser" aria-label="File browser" onKeyDown={event => {
    if (action || busy || loading || (event.target as HTMLElement).closest("input, select, textarea")) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === "a") { event.preventDefault(); setSelected(entries.map(e => e.path)); }
    else if (mod && event.key.toLowerCase() === "f") { event.preventDefault(); search.current?.focus(); }
    else if (mod && ["c", "x"].includes(event.key.toLowerCase()) && chosen.length) { event.preventDefault(); copy(event.key.toLowerCase() === "x"); }
    else if (mod && event.key.toLowerCase() === "v" && clipboard) { event.preventDefault(); paste(); }
    else if (event.key === "F2" && chosen.length === 1) { event.preventDefault(); setAction("rename"); }
    else if (event.key === "Delete" && chosen.length) { event.preventDefault(); setAction("delete"); }
    else if (event.key === "Escape") { setSelected([]); setContext(null); }
    else if (event.altKey && event.key === "ArrowUp" && listing && listing.scope !== location) { event.preventDefault(); navigate(parent); }
  }}>
    <div className="file-navigation">
      <div className="file-navigation-buttons"><button title="Back" aria-label="Back" disabled={!trail.current.length || busy} onClick={() => { const p = trail.current.pop(); if (p) { forward.current.push(location); setLocation(p); } }}>←</button><button title="Forward" aria-label="Forward" disabled={!forward.current.length || busy} onClick={() => { const p = forward.current.pop(); if (p) { trail.current.push(location); setLocation(p); } }}>→</button><button title="Up one folder" aria-label="Up one folder" disabled={!listing || listing.scope === location || busy} onClick={() => navigate(parent)}>↑</button></div>
      <form className="file-location" onSubmit={e => { e.preventDefault(); navigate(pathText); }}><FileIcon kind="directory" size={17}/><input aria-label="Folder path" value={pathText} onChange={e => setPathText(e.target.value)}/><button type="submit" title="Go to folder" aria-label="Go to folder">↵</button></form>
      <button title="Refresh folder" aria-label="Refresh folder" disabled={loading || busy} onClick={() => setRefresh(n => n + 1)}>↻</button>
    </div>
    <div className="file-tools">
      <label className="file-search"><span aria-hidden="true">⌕</span><input ref={search} aria-label="Filter this folder" placeholder="Filter this folder…" value={filter} onChange={e => setFilter(e.target.value)}/>{filter && <button aria-label="Clear filter" onClick={() => setFilter("")}>×</button>}</label>
      <div className="file-view-switch" aria-label="View mode">{(["list", "details", "icons"] as FileViewMode[]).map(mode => <button key={mode} title={`${mode[0]!.toUpperCase()}${mode.slice(1)} view`} aria-label={`${mode} view`} aria-pressed={library.preferences.view === mode} disabled={busy} onClick={() => void updatePreference({ view: mode })}><ViewIcon mode={mode}/></button>)}</div>
    </div>
    <div className="file-body"><nav className="file-places" aria-label="File locations"><span className="file-section-label">WORKSPACE</span><button className={location === root ? "active" : ""} onClick={() => navigate(root)}><FileIcon kind="directory"/> Workspace root</button><div className="file-places-heading"><span className="file-section-label">BOOKMARKS</span><button title="Add bookmark" aria-label="Add bookmark" onClick={() => setAction("bookmark")}>＋</button></div>{library.bookmarks.map(b => <button className={location === b.path ? "active" : ""} title={b.path} key={b.path} onClick={() => b.kind === "directory" ? navigate(b.path) : void run(() => onOpen(b.path))}><FileIcon kind={b.kind} name={b.name}/><span>{b.name}</span></button>)}{!library.bookmarks.length && <p>Keep useful files and folders close.</p>}</nav>
      <div className="file-main">
        <div className="file-breadcrumbs"><button onClick={() => navigate(listing?.scope ?? root)}>{listing?.scope === root ? "Workspace" : hostPathName(listing?.scope ?? root)}</button>{breadcrumbs.map(part => <span key={part.path}><span aria-hidden="true">/</span><button onClick={() => navigate(part.path)}>{part.name}</button></span>)}</div>
        <div className="file-sort"><label>Sort <select aria-label="Sort files by" value={sort} onChange={e => setSort(e.target.value as typeof sort)}><option value="name">Name</option><option value="modifiedAt">Modified</option><option value="size">Size</option></select></label><button title="Reverse sort order" aria-label="Reverse sort order" onClick={() => setDescending(v => !v)}>{descending ? "↓" : "↑"}</button><label className="file-hidden"><input type="checkbox" checked={library.preferences.showHidden} disabled={busy} onChange={e => void updatePreference({ showHidden: e.target.checked })}/> Hidden files</label></div>
        {error && <div className="file-error" role="alert">{error}<button onClick={() => navigate(root)}>Workspace root</button></div>}
        <div className="file-scroll" tabIndex={0} aria-label="Files" onContextMenu={event => {
          event.preventDefault(); event.currentTarget.focus(); setSelected([]); setContext({ x: event.clientX, y: event.clientY });
        }} onKeyDown={event => {
          if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") {
            event.preventDefault(); event.stopPropagation(); const rect = event.currentTarget.getBoundingClientRect();
            setContext({ x: rect.left + 24, y: rect.top + 24 });
          }
        }}>{loading ? <div className="file-empty"><span className="file-loading"/>Loading folder…</div> : !error || listing ? entries.length ? <FileEntries entries={entries} mode={library.preferences.view} selected={selected} onDragItems={(entry, transfer) => writeFileDrag(transfer, workspaceId, selected.includes(entry.path) ? chosen : [entry])} onSelect={select} onOpen={entry => void open(entry)} onContext={(entry, point) => { if (!selected.includes(entry.path)) setSelected([entry.path]); setContext(point); }}/> : <div className="file-empty"><FileIcon kind="directory" size={56}/><h3>{filter ? "No matching items" : "A little room to create"}</h3><p>{filter ? "Try another name or show hidden files." : "Right-click here to create a folder or file."}</p></div> : null}</div>
        {listing?.truncated && <p className="file-limit">Showing the first 10,000 items in this folder.</p>}
      </div>
    </div>
    <div className="file-status" role="status"><span>{busy ? "Working…" : notice || `${entries.length} items${selected.length ? ` · ${chosen.length} selected · ${formatBytes(chosen.filter(e => e.kind === "file").reduce((n, e) => n + e.size, 0))}` : ""}`}</span>{notice && <button aria-label="Dismiss message" onClick={() => setNotice("")}>×</button>}<span className="file-status-hint">Right-click for actions</span></div>
    {single && <div className="file-actions-mobile"><span>{single.name}</span>
      <button type="button" disabled={unavailable} onClick={() => void open(single)}>{mediaType(single.path) && downloadable ? 'Play' : 'Open'}</button>
      {downloadable && <button type="button" disabled={unavailable} onClick={() => setTransferPath(downloadable.path)}>Download…</button>}
    </div>}
    {transferPath && <FileTransferDialog workspaceId={workspaceId} initialPath={transferPath} onClose={() => setTransferPath(undefined)}/>}
    {context && <FileContextMenu point={context} items={menuItems} onClose={closeContext}/>}
    {action && <FileActionDialog action={action} entries={chosen} directory={location} bookmarks={library.bookmarks} onClose={() => setAction(null)} onSubmit={submit}/>}
  </section>;
}
