import { useEffect, useRef, useState } from "react";
import type { DirectoryListing } from "../../../../packages/files/index.ts";
import { fileApi } from "../files/api.ts";
import { FileIcon } from "../files/FileIcon.tsx";

export function AddRepositoryDialog({ workspaceId, root, onClose, onLink }: {
  workspaceId: string; root: string; onClose: () => void; onLink: (path: string) => Promise<unknown>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [location, setLocation] = useState(root), [input, setInput] = useState(root);
  const [listing, setListing] = useState<DirectoryListing | null>(null), [error, setError] = useState("");
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError(""); setListing(null);
    void fileApi.list(workspaceId, location, controller.signal).then(value => { if (!controller.signal.aborted) { setListing(value); setInput(value.path); } })
      .catch(error => { if (!controller.signal.aborted) setError(error.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [workspaceId, location, retry]);
  async function link() {
    setBusy(true); setError("");
    try { await onLink(input); onClose(); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="create-dialog repo-picker" aria-labelledby="repo-picker-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="dialog-heading"><h2 id="repo-picker-title">Link a repository</h2><button className="quiet-button" aria-label="Close" disabled={busy} onClick={onClose}>×</button></div>
    <p>Choose a local Git repository on this host. Repositories can live outside the workspace folder.</p>
    <form onSubmit={event => { event.preventDefault(); setLocation(input); setRetry(n => n + 1); }}>
      <label htmlFor="repo-location">Folder path</label><div className="repo-location"><input id="repo-location" value={input} disabled={busy} onChange={event => setInput(event.target.value)}/><button disabled={busy || !input}>Go</button></div>
    </form>
    <div className="repo-picker-navigation"><button disabled={busy || loading || !listing || listing.parent === listing.path} onClick={() => setLocation(listing!.parent)}>↑ Parent</button><button disabled={busy} onClick={() => { setLocation(root); setRetry(n => n + 1); }}>Workspace root</button></div>
    <div className="repo-folder-list" aria-label="Folders" aria-busy={loading}>
      {loading && <p>Loading folders…</p>}
      {listing?.entries.filter(entry => entry.kind === "directory" || entry.targetKind === "directory").sort((a, b) => a.name.localeCompare(b.name)).map(entry => <button key={entry.path} disabled={busy} onClick={() => setLocation(entry.path)} title={entry.path}><FileIcon kind="directory" size={18}/><span>{entry.name}</span><span>›</span></button>)}
      {listing && !listing.entries.some(entry => entry.kind === "directory" || entry.targetKind === "directory") && <p>No subfolders. You can link this folder or navigate to its parent.</p>}
      {listing?.truncated && <p>Directory listing limited to 10,000 entries. Enter a path to navigate directly.</p>}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dialog-buttons"><button disabled={busy} onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !input} onClick={() => void link()}>{busy ? "Linking…" : "Link repository"}</button></div>
  </dialog>;
}
