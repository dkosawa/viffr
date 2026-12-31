import { localStorage } from '../account.ts';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { GitHistory, GitCommitDetail, GitDiff } from "../../../../packages/repositories/index.ts";
import { graphRows } from "../../../../packages/repositories/index.ts";
import type { RepositoryToolProps } from "./tools.ts";
import { repoApi } from "./api.ts";
import { languageForPath } from "../extensions/language.ts";
import "../extensions/editors.css";
const MonacoDiff = lazy(() => import("../extensions/DiffView.tsx").then(module => ({ default: module.DiffView })));
const colors = ["#b39cff", "#69e0c5", "#73beff", "#e9c075", "#e392c3", "#90d6e4"];
const empty: GitHistory = { commits: [], tips: [], more: false };
interface Selection { commit: string | null; parent: number; fileIndex: number | null }
function savedSelection(key: string): Selection {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null") as Selection | null;
    if (value && (value.commit === null || /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value.commit))
      && Number.isInteger(value.parent) && value.parent >= 0 && (value.fileIndex === null || Number.isInteger(value.fileIndex) && value.fileIndex >= 0)) return value;
  } catch { /* A missing or unreadable preference does not prevent repository browsing. */ }
  return { commit: null, parent: 0, fileIndex: null };
}

export default function GitHistoryTool({ hostId, workspaceId, repository, settings, onSettings }: RepositoryToolProps) {
  const selectionKey = `workspace-framework.git-selection.v1:${JSON.stringify([hostId, workspaceId, repository.id])}`;
  const [initialSelection] = useState(() => savedSelection(selectionKey));
  const [history, setHistory] = useState<GitHistory>(empty), [loading, setLoading] = useState(false), [error, setError] = useState("");
  const historyRequest = useRef<AbortController | null>(null);
  const [selected, setSelected] = useState(initialSelection.commit), [parent, setParent] = useState(initialSelection.parent), [fileIndex, setFileIndex] = useState(initialSelection.fileIndex);
  const [selectionError, setSelectionError] = useState("");
  function select(commit: string | null, parent: number, fileIndex: number | null) {
    setSelected(commit); setParent(parent); setFileIndex(fileIndex);
    try { localStorage.setItem(selectionKey, JSON.stringify({ commit, parent, fileIndex })); setSelectionError(""); }
    catch { setSelectionError("This Git selection could not be remembered in this browser."); }
  }
  const [detail, setDetail] = useState<GitCommitDetail | null>(null), [detailError, setDetailError] = useState("");
  const [diff, setDiff] = useState<GitDiff | null>(null), [diffError, setDiffError] = useState("");
  async function load(reset: boolean) {
    historyRequest.current?.abort();
    const controller = new AbortController(); historyRequest.current = controller;
    setLoading(true); setError("");
    if (reset) setHistory(empty);
    try {
      const value = await repoApi.history(workspaceId, repository.id, reset ? 0 : history.commits.length, reset ? undefined : history.tips, controller.signal);
      if (!controller.signal.aborted) setHistory(current => ({ ...value, commits: reset ? value.commits : [...current.commits, ...value.commits] }));
    } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : String(error)); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }
  useEffect(() => { void load(true); return () => historyRequest.current?.abort(); }, [workspaceId, repository.id, settings.options.allBranches, settings.options.pageSize]);
  useEffect(() => {
    const controller = new AbortController(); setDetail(null); setDetailError("");
    if (selected) void repoApi.commit(workspaceId, repository.id, selected, parent, controller.signal)
      .then(value => { if (!controller.signal.aborted) setDetail(value); }).catch(error => { if (!controller.signal.aborted) setDetailError(error.message); });
    return () => controller.abort();
  }, [workspaceId, repository.id, selected, parent]);
  useEffect(() => {
    const controller = new AbortController(); setDiff(null); setDiffError("");
    if (selected && fileIndex !== null) void repoApi.diff(workspaceId, repository.id, selected, parent, fileIndex, controller.signal)
      .then(value => { if (!controller.signal.aborted) setDiff(value); }).catch(error => { if (!controller.signal.aborted) setDiffError(error.message); });
    return () => controller.abort();
  }, [workspaceId, repository.id, selected, parent, fileIndex]);
  const rows = useMemo(() => graphRows(history.commits), [history.commits]);
  const graphWidth = Math.max(36, ...rows.map(row => row.lanes * 18 + 18));
  return <div className="git-tool">
    <div className="git-toolbar"><div><strong>{repository.name}</strong><span title={repository.path}>{repository.path}</span></div><button onClick={() => void load(true)} disabled={loading}>Refresh</button><button onClick={onSettings} title="Repository tool settings">Settings</button></div>
    {selectionError && <p className="repo-error" role="status">{selectionError}</p>}
    <div className="git-main"><section className="git-history" aria-label="Commit graph">
      <div className="git-section-title">{settings.options.allBranches ? "All branches" : "HEAD history"}<span>{history.commits.length} commits loaded</span></div>
      {error && <p className="repo-error" role="alert">{error}</p>}
      <div className="git-commits">{history.commits.map((commit, index) => {
        const row = rows[index]!;
        return <button className={`git-commit${selected === commit.id ? " selected" : ""}`} key={commit.id} aria-pressed={selected === commit.id}
          title={`${commit.subject}\n${commit.author} · ${commit.date}\n${commit.id}`} onClick={() => select(commit.id, 0, null)}>
          <svg aria-hidden="true" width={graphWidth} height="46" viewBox={`0 0 ${graphWidth} 46`}>
            {row.edges.map((edge, n) => <path key={n} d={edge.parent ? `M${edge.from * 18 + 18} 23 C${edge.from * 18 + 18} 35 ${edge.to * 18 + 18} 35 ${edge.to * 18 + 18} 46` : `M${edge.from * 18 + 18} 0 C${edge.from * 18 + 18} 23 ${edge.to * 18 + 18} 23 ${edge.to * 18 + 18} 46`} fill="none" stroke={colors[edge.from % colors.length]} strokeWidth="1.6" opacity=".8"/>)}
            {row.incoming && <path d={`M${row.column * 18 + 18} 0 V23`} stroke={colors[row.column % colors.length]} strokeWidth="1.6"/>}
            <circle cx={row.column * 18 + 18} cy="23" r={selected === commit.id ? 5 : 4} fill={selected === commit.id ? colors[row.column % colors.length] : "#121b28"} stroke={colors[row.column % colors.length]} strokeWidth="2"/>
          </svg><span className="git-commit-copy"><span className="git-commit-subject">{commit.subject || "(no subject)"}</span><span className="git-commit-meta"><code>{commit.id.slice(0, 8)}</code> {commit.author}</span>{commit.refs && <span className="git-refs">{commit.refs}</span>}</span>
        </button>;
      })}
        {!loading && !error && !history.commits.length && <p className="git-empty">No commits in this history yet.</p>}
        {loading && <p className="git-empty" role="status">Loading history…</p>}
        {history.more && <button className="git-more" disabled={loading} onClick={() => void load(false)}>Load more commits</button>}
      </div>
    </section><section className="git-inspector" aria-label="Commit details and diff">
      {!selected && <div className="git-empty"><span className="git-empty-icon">⑂</span><h3>Explore this repository</h3><p>Select a commit to inspect its files and changes.</p></div>}
      {selected && !detail && !detailError && <p className="git-empty" role="status">Loading commit…</p>}
      {detailError && <p className="repo-error" role="alert">{detailError}</p>}
      {detail && <>
        <div className="git-commit-detail"><h3>{detail.commit.subject || "(no subject)"}</h3><div className="git-commit-info"><code title={detail.commit.id}>{detail.commit.id.slice(0, 12)}</code><span>{detail.commit.author}</span><time>{new Date(detail.commit.date).toLocaleString()}</time></div>
          {detail.commit.message && detail.commit.message.trim() !== detail.commit.subject.trim() && <details><summary>Commit message</summary><pre>{detail.commit.message}</pre></details>}
          <div className="git-parent"><span>{detail.changes.length} changed files</span>{detail.commit.parents.length > 1 ? <label>Compare with <select aria-label="Merge parent" value={parent} onChange={event => select(selected, Number(event.target.value), null)}>{detail.commit.parents.map((id, i) => <option value={i} key={id}>Parent {i + 1} · {id.slice(0, 8)}</option>)}</select></label> : <span>{detail.parent ? `Parent ${detail.parent.slice(0, 8)}` : "Initial commit · empty tree"}</span>}</div>
        </div>
        <div className="git-changed-files" aria-label="Changed files">{detail.changes.map((change, index) => <button key={`${index}:${change.path}`} className={fileIndex === index ? "selected" : ""} aria-pressed={fileIndex === index} onClick={() => select(selected, parent, index)} title={`${change.oldPath !== change.path ? change.oldPath + " → " : ""}${change.path}`}><span className={`git-change-status status-${change.status[0]}`}>{change.status[0]}</span><span>{change.oldPath !== change.path ? `${change.oldPath} → ${change.path}` : change.path}</span></button>)}{!detail.changes.length && <p className="git-empty">No file changes relative to this parent.</p>}</div>
        {fileIndex === null ? <p className="git-empty">Select a changed file to compare its committed versions.</p> : <div className="git-diff">
          {diffError && <p className="repo-error" role="alert">{diffError}</p>}
          {!diff && !diffError && <p className="git-empty" role="status">Loading diff…</p>}
          {diff && <><div className="git-diff-labels"><span title={diff.change.oldPath}>Before · {diff.change.oldPath}</span><span title={diff.change.path}>After · {diff.change.path}</span></div>
            <div className="git-diff-mode">{diff.change.oldMode} → {diff.change.newMode} · read-only{diff.change.oldMode === "160000" || diff.change.newMode === "160000" ? " · submodule" : ""}</div>
            {diff.original.reason || diff.modified.reason ? <div className="git-empty"><p>{diff.original.reason || diff.modified.reason}</p><p>Before: {diff.original.size.toLocaleString()} bytes · After: {diff.modified.size.toLocaleString()} bytes</p></div>
              : <Suspense fallback={<p className="git-empty">Loading Monaco…</p>}><MonacoDiff original={diff.original.text ?? ""} modified={diff.modified.text ?? ""} language={languageForPath(diff.change.path)} sideBySide={!!settings.options.sideBySide} ariaLabel={`Commit diff for ${diff.change.path}`}/></Suspense>}
          </>}
        </div>}
      </>}
    </section></div>
  </div>;
}
