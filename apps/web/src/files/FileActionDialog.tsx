import { useEffect, useRef, useState } from "react";
import type { FileEntry, Bookmark } from "../../../../packages/files/index.ts";

export type FileAction = "file" | "directory" | "rename" | "copy" | "move" | "delete" | "bookmark";
export function FileActionDialog({ action, entries = [], directory, bookmarks, onClose, onSubmit }: {
  action: FileAction; entries?: FileEntry[]; directory: string; bookmarks: Bookmark[];
  onClose: () => void; onSubmit: (values: { name: string; path: string }) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(["rename", "copy", "move"].includes(action) && entries.length === 1 ? entries[0]!.name : "");
  const [path, setPath] = useState(action === "bookmark" ? "" : directory);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const title = { file: "New file", directory: "New folder", rename: "Rename", copy: "Copy to folder", move: "Move to folder", delete: "Delete permanently", bookmark: "Add bookmark" }[action];
  const destination = ["copy", "move", "bookmark"].includes(action);
  const needsName = ["file", "directory", "rename"].includes(action) || ["copy", "move"].includes(action) && entries.length === 1;
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  return <dialog ref={ref} className="create-dialog file-action-dialog" aria-labelledby="file-action-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={event => { event.preventDefault(); setBusy(true); setError(""); void onSubmit({ name, path }).then(onClose).catch(e => setError(e.message)).finally(() => setBusy(false)); }}>
      <div className="dialog-heading"><h2 id="file-action-title">{title}</h2><button type="button" aria-label="Close" disabled={busy} onClick={onClose}>×</button></div>
      {action === "delete" ? <p>These items and any files inside them will be permanently deleted. This cannot be undone.</p> : action === "bookmark" ? <p>Keep a shortcut to a file or folder anywhere on this host.</p> : <p className="file-operation-location">{entries.length ? `${entries.length} item${entries.length === 1 ? "" : "s"} selected` : directory}</p>}
      {entries.length > 0 && <ul className="file-operation-items">{entries.map(entry => <li key={entry.path}>{entry.path}</li>)}</ul>}
      {["rename", "move", "delete"].includes(action) && <p>Save any open edits first. Affected editor windows will reload or close.</p>}
      {destination && <label>{action === "bookmark" ? "Absolute file or folder path" : "Destination folder"}<input autoFocus required value={path} onChange={e => setPath(e.target.value)} placeholder="/home/you/projects" list="file-destinations"/><datalist id="file-destinations"><option value={directory}/>{bookmarks.filter(b => b.kind === "directory").map(b => <option key={b.path} value={b.path}/>)}</datalist></label>}
      {needsName && <label>Name<input autoFocus={!destination} required value={name} onChange={e => setName(e.target.value)} maxLength={255}/></label>}
      {error && <p role="alert" className="form-error">{error}</p>}
      <div className="dialog-buttons"><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button disabled={busy} className={action === "delete" ? "file-danger" : "file-primary"}>{busy ? "Working…" : title}</button></div>
    </form>
  </dialog>;
}
