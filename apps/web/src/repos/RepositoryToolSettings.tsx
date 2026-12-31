import { useState } from "react";
import { repositoryTools } from "../../../../packages/repositories/index.ts";
import type { RepositoryLibrary } from "../../../../packages/repositories/index.ts";
import { useRepositories, REPOSITORIES_CHANGED } from "./useRepositories.ts";

/** Git graph options, kept by each workspace. */
export function GitGraphSettings({ workspaceId }: { workspaceId: string | null }) {
  return workspaceId === null ? <p className="field-help">Each workspace has its own Git graph options. Open a workspace’s settings to change them.</p>
    : <WorkspaceGitGraphSettings workspaceId={workspaceId}/>;
}
function WorkspaceGitGraphSettings({ workspaceId }: { workspaceId: string }) {
  const repositories = useRepositories(workspaceId);
  if (repositories.loading) return <p>Loading settings…</p>;
  if (repositories.error) return <p role="alert">{repositories.error}</p>;
  return <RepositoryToolSettings library={repositories.library} onSave={async (tools, revision) => {
    const saved = await repositories.update("settings", { tools }, revision);
    window.dispatchEvent(new Event(REPOSITORIES_CHANGED)); return saved;
  }}/>;
}

function RepositoryToolSettings({ library, onSave }: {
  library: RepositoryLibrary; onSave: (tools: RepositoryLibrary["tools"], revision: number) => Promise<RepositoryLibrary>;
}) {
  const [tools, setTools] = useState(() => structuredClone(library.tools));
  const [revision, setRevision] = useState(library.revision), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [error, setError] = useState("");
  return <form onSubmit={async event => {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try { const saved = await onSave(tools, revision); setRevision(saved.revision); setMessage("Options saved."); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }}>
    <h3>Options for this workspace</h3>
    {repositoryTools.map(tool => <fieldset className="settings-tool" key={tool.id} disabled={busy}><legend>{tool.title}</legend>
      {/* Turning the app off hides it everywhere; this only undoes an older per-workspace choice. */}
      {!library.tools[tool.id]!.enabled && <label><span>On in this workspace</span><input type="checkbox" checked={tools[tool.id]!.enabled} onChange={event => { setMessage(""); setTools(current => ({ ...current, [tool.id]: { ...current[tool.id]!, enabled: event.target.checked } })); }}/></label>}
      {tool.options.map(option => <label key={option.id}><span>{option.title}</span>{typeof option.default === "boolean"
        ? <input type="checkbox" checked={tools[tool.id]!.options[option.id] as boolean} onChange={event => { const value = event.target.checked; setMessage(""); setTools(current => ({ ...current, [tool.id]: { ...current[tool.id]!, options: { ...current[tool.id]!.options, [option.id]: value } } })); }}/>
        : <select value={tools[tool.id]!.options[option.id] as number} onChange={event => { const value = Number(event.target.value); setMessage(""); setTools(current => ({ ...current, [tool.id]: { ...current[tool.id]!, options: { ...current[tool.id]!.options, [option.id]: value } } })); }}>{option.choices?.map(value => <option value={value} key={value}>{value}</option>)}</select>}</label>)}
    </fieldset>)}
    {error && <p className="form-error" role="alert">{error} Close and reopen settings to load the latest values.</p>}
    {message && <p role="status">{message}</p>}
    <div className="dialog-buttons"><button className="primary" disabled={busy}>{busy ? "Saving…" : "Save options"}</button></div>
  </form>;
}
