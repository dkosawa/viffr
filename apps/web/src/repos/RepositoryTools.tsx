import { useState } from "react";
import { ContextMenu } from "../ui/ContextMenu.tsx";
import { RepositoryDetailsDialog } from "./RepositoryDetailsDialog.tsx";
import { useRepositoryStatus } from "./useRepositoryStatus.ts";
import { repositoryStatusSummary } from "./statusSummary.ts";
import { repositoryTools } from "../../../../packages/repositories/index.ts";
import type { RepositoryLibrary } from "../../../../packages/repositories/index.ts";
import { repositoryToolViews } from "./tools.ts";
import "./repos.css";

export function RepositoryList({ workspaceId, library, onOpen, onUnlink, onSettings }: {
  workspaceId: string; library: RepositoryLibrary; onOpen: (repoId: string, toolId: string) => void; onUnlink: (id: string) => Promise<unknown>; onSettings: () => void;
}) {
  const [error, setError] = useState(""), [busy, setBusy] = useState("");
  const statuses = useRepositoryStatus(workspaceId, library.repositories);
  const [menu, setMenu] = useState<{ repoId: string; x: number; y: number } | null>(null);
  const [details, setDetails] = useState<{ repoId: string; tab: "status" | "remotes" } | null>(null);
  const tools = repositoryTools.filter(tool => library.tools[tool.id]?.enabled && repositoryToolViews.get(tool.id));
  const selected = library.repositories.find(repo => repo.id === menu?.repoId);
  const inspected = library.repositories.find(repo => repo.id === details?.repoId);
  async function unlink(id: string) {
    setBusy(id); setError("");
    try { await onUnlink(id); } catch (error) { setError(error instanceof Error ? error.message : String(error)); } finally { setBusy(""); }
  }
  return <div className="repo-sidebar-list">
    {!library.repositories.length && <p className="resource-section-empty">Link a local repository with +.</p>}
    <ul className="repo-rows" aria-label="Repositories">{library.repositories.map(repo => {
      const result = statuses[repo.id], summary = result?.status ? repositoryStatusSummary(result.status) : null;
      return <li key={repo.id}>
      <button type="button" className="repo-row" title={`${repo.name}\n${repo.path}\nRight-click for repository tools`} disabled={!!busy}
        aria-haspopup="menu" aria-expanded={menu?.repoId === repo.id}
        onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); setMenu({ repoId: repo.id, x: rect.left + 16, y: rect.bottom }); }}
        onContextMenu={event => { event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); setMenu({ repoId: repo.id, x: event.clientX, y: event.clientY }); }}
        onKeyDown={event => { if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") {
          event.preventDefault(); event.stopPropagation(); const rect = event.currentTarget.getBoundingClientRect(); setMenu({ repoId: repo.id, x: rect.left + 16, y: rect.bottom });
        } }}>
        <svg className="repo-git-icon" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="m12 2 10 10-10 10L2 12Z" fill="currentColor" fillOpacity=".14"/><path d="M9 5v9m0-6 6 6"/><circle cx="9" cy="8" r="1.5" fill="currentColor" stroke="none"/><circle cx="9" cy="16" r="1.5" fill="currentColor" stroke="none"/><circle cx="16" cy="15" r="1.5" fill="currentColor" stroke="none"/></svg>
        <span className="repo-row-copy"><span className="repo-row-name">{busy === repo.id ? "Unlinking…" : repo.name}</span>
          <small className={`repo-row-status status-${result?.error ? "unavailable" : summary?.tone ?? "loading"}`} title={result?.error ?? summary?.tooltip}>
            {result?.error ? "Status unavailable" : summary?.text ?? "Checking status…"}
          </small>
        </span>
      </button>
    </li>; })}</ul>
    {menu && selected && <ContextMenu point={menu} label={`Repository actions for ${selected.name}`} onClose={() => setMenu(null)} items={[
      ...tools.map(tool => ({ label: tool.title, run: () => onOpen(selected.id, tool.id) })),
      { label: "Status…", separator: tools.length > 0, run: () => setDetails({ repoId: selected.id, tab: "status" }) },
      { label: "Remotes…", run: () => setDetails({ repoId: selected.id, tab: "remotes" }) },
      { label: "Copy path", run: () => { void (async () => { try { await navigator.clipboard.writeText(selected.path); } catch { setError("Could not copy the repository path to the clipboard."); } })(); } },
      { label: "Configure tools…", separator: true, run: onSettings },
      { label: "Unlink repository", danger: true, disabled: !!busy, run: () => void unlink(selected.id) },
    ]}/>}
    {details && inspected && <RepositoryDetailsDialog workspaceId={workspaceId} repository={inspected} initialTab={details.tab} onClose={() => setDetails(null)}/>}
    {error && <p className="host-status" role="alert">{error}</p>}
  </div>;
}
export function RepositoryToolPanel({ hostId, workspaceId, repoId, toolId, library, loading, error, onSettings }: {
  hostId: string; workspaceId: string; repoId: string; toolId: string; library: RepositoryLibrary; loading: boolean; error: string; onSettings: () => void;
}) {
  if (loading || error) return <div className="saved-window-placeholder">{error || "Loading repositories…"}</div>;
  const repository = library.repositories.find(repo => repo.id === repoId), settings = library.tools[toolId];
  const Tool = repositoryToolViews.get(toolId);
  if (!repository) return <p className="saved-window-placeholder">This repository has been unlinked. Its files have not been deleted.</p>;
  if (!Tool || !settings) return <p className="saved-window-placeholder">This repository tool is not installed.</p>;
  if (!settings.enabled) return <div className="saved-window-placeholder"><p>This tool is disabled for this workspace.</p><button onClick={onSettings}>Open settings</button></div>;
  return <Tool hostId={hostId} workspaceId={workspaceId} repository={repository} settings={settings} onSettings={onSettings}/>;
}
