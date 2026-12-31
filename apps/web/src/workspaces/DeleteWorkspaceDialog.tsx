import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { WorkspaceRecord } from "../../../../packages/workspaces/index.ts";
import { sessionApi } from "../sessions/api.ts";

export function DeleteWorkspaceDialog({ workspace, onDelete, onClose }: {
  workspace: WorkspaceRecord; onDelete: () => Promise<void>; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [root, setRoot] = useState<string | null>(null);
  useEffect(() => {
    const element = dialog.current; element?.showModal(); let active = true;
    void sessionApi.list(workspace.id).then(result => { if (active) setRoot(result.rootPath || "No workspace directory has been created yet."); })
      .catch(() => { if (active) setRoot("Directory details unavailable. Deletion still requires the host to verify the workspace."); });
    return () => { active = false; element?.close(); };
  }, [workspace.id]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || confirmation !== workspace.name) return;
    setBusy(true); setError(null);
    try { await onDelete(); onClose(); }
    catch (error) { setError(error instanceof Error ? error.message : "Deletion failed. Retry to finish."); }
    finally { setBusy(false); }
  }
  return <dialog className="create-dialog delete-dialog" ref={dialog} aria-labelledby="delete-title" aria-describedby="delete-warning" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={event => void submit(event)}>
      <h2 id="delete-title">Delete {workspace.name}?</h2>
      <p id="delete-warning">This permanently deletes the workspace directory and everything inside it, all terminals, and all AI sessions. Running terminal processes will be forcibly stopped. Unsaved work will be lost. This cannot be undone.</p>
      <p className="delete-root">{root ?? "Checking workspace directory…"}</p>
      <p>Files outside the workspace directory are not deleted.</p>
      <label htmlFor="delete-workspace-name">Type “{workspace.name}” to confirm</label>
      <input id="delete-workspace-name" autoFocus autoComplete="off" value={confirmation} disabled={busy} onChange={event => setConfirmation(event.target.value)} />
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-buttons"><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="danger-button" disabled={busy || confirmation !== workspace.name}>{busy ? "Deleting…" : "Delete workspace"}</button></div>
    </form>
  </dialog>;
}
