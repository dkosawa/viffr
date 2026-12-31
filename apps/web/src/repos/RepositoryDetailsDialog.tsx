import { useEffect, useRef, useState } from "react";
import type { RepositoryInspection, RepositoryLink } from "../../../../packages/repositories/index.ts";
import { repoApi } from "./api.ts";

export function RepositoryDetailsDialog({ workspaceId, repository, initialTab, onClose }: {
  workspaceId: string; repository: RepositoryLink; initialTab: "status" | "remotes"; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState(initialTab), [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<RepositoryInspection | null>(null), [error, setError] = useState("");
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  useEffect(() => {
    const controller = new AbortController(); setData(null); setError("");
    void repoApi.inspect(workspaceId, repository.id, controller.signal)
      .then(value => { if (!controller.signal.aborted) setData(value); })
      .catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [workspaceId, repository.id, refresh]);
  return <dialog className="create-dialog repo-details" ref={dialog} aria-labelledby="repo-details-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="dialog-heading"><h2 id="repo-details-title">{repository.name}</h2><button aria-label="Close repository details" className="quiet-button" onClick={onClose}>×</button></div>
    <p className="repo-details-path">{repository.path}</p>
    <nav className="repo-details-tabs" aria-label="Repository information"><button aria-pressed={tab === "status"} onClick={() => setTab("status")}>Status</button><button aria-pressed={tab === "remotes"} onClick={() => setTab("remotes")}>Remotes</button><button disabled={!data && !error} onClick={() => setRefresh(value => value + 1)}>Refresh</button></nav>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!data && !error && <p role="status">Reading repository…</p>}
    {data && (tab === "status" ? <section aria-label="Repository status">
      <p className="repo-status-branch">{data.status.branch}</p>
      <p>{data.status.total ? `${data.status.total} changed entries` : "Working tree clean"}</p>
      <p className="repo-status-help">Status columns: index / working tree. M modified · A added · D deleted · R renamed · U conflict · ?? untracked. Ahead/behind uses local tracking data; no fetch is performed.</p>
      <ul className="repo-status-list">{data.status.changes.map((change, i) => <li key={i}><code>{change.status}</code><span>{change.oldPath ? `${change.oldPath} → ` : ""}{change.path}</span></li>)}</ul>
      {data.status.truncated && <p>Showing the first 500 entries.</p>}
    </section> : <section aria-label="Repository remotes">
      {!data.remotes.length && <p>No remotes configured.</p>}
      {[...new Set(data.remotes.map(remote => remote.name))].map(name => {
        const remotes = data.remotes.filter(remote => remote.name === name);
        return <div className="repo-remote" key={name}><h3>{name}</h3>{remotes.map((remote, i) => <p key={i}><span>{remote.kind === "fetch" ? "Fetch" : "Push"}</span>{remote.url}</p>)}{!remotes.some(remote => remote.kind === "push") && <p><span>Push</span>Uses the fetch URL by default</p>}</div>;
      })}
      <p className="repo-status-help">Configured URLs; Git URL rewrites can change the effective destination. Embedded URL credentials and query parameters are hidden.</p>
    </section>)}
  </dialog>;
}
