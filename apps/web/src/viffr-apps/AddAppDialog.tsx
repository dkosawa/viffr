import { useEffect, useRef, useState } from "react";
import { parseViffrApp } from "../../../../packages/viffr-apps/index.ts";
import { fileApi, fileRequest, hostFileAccess } from "../files/api.ts";
export function AddAppDialog({ workspaceId, root, onClose, onAdded }: { workspaceId: string; root: string; onClose: () => void; onAdded: (path: string) => Promise<void> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(""), [url, setUrl] = useState(""), [mcp, setMcp] = useState(""), [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  // Retain a created path on retry so a failed write never creates duplicate entries.
  const created = useRef<string | null>(null);
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  return <dialog ref={dialog} className="create-dialog vapp-dialog" aria-labelledby="add-vapp-title" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}><span className="vapp-eyebrow">VIFFR APPS</span><h2 id="add-vapp-title">A home for your tools</h2><p>Add a hosted tool to this workspace. Websites control whether they allow embedding and may require a separate sign-in.</p><form onSubmit={async e => {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const app = parseViffrApp(JSON.stringify({ type: "viffr-app", version: 1, name, description, url: url.trim(), ...(mcp.trim() ? { mcp: { url: mcp.trim(), transport: "streamable-http", authentication: "oauth" } } : {}) }));
      if (!created.current) {
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g, "").slice(0,48) || "app";
        const result = await fileRequest<{path: string}>(workspaceId, "create", { parent: root, name: `${slug}-${crypto.randomUUID().slice(0,8)}.vapp`, kind: "file" });
        created.current = result.path;
      }
      const file = await fileApi.open(workspaceId, created.current);
      await hostFileAccess(workspaceId).write(file.id, new TextEncoder().encode(JSON.stringify(app, null, 2) + "\n"), file.revision);
      await onAdded(created.current); onClose();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }}><label htmlFor="vapp-name">Name</label><input id="vapp-name" autoFocus required maxLength={80} value={name} disabled={busy} onChange={e => setName(e.target.value)} placeholder="Project planner"/><label htmlFor="vapp-description">Description <small>optional</small></label><input id="vapp-description" maxLength={240} value={description} disabled={busy} onChange={e => setDescription(e.target.value)} placeholder="Plan milestones and track progress"/><label htmlFor="vapp-url">App address</label><input id="vapp-url" type="url" required value={url} disabled={busy} onChange={e => setUrl(e.target.value)} placeholder="https://…"/><label htmlFor="vapp-mcp">MCP server address <small>optional</small></label><input id="vapp-mcp" type="url" value={mcp} disabled={busy} onChange={e => setMcp(e.target.value)} placeholder="https://…/mcp"/><small>Use HTTPS addresses without tokens or query parameters. AI access is authorized separately in your AI client.</small>{error && <p className="form-error" role="alert">{error}</p>}<div className="dialog-buttons"><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? "Adding…" : "Add to workspace"}</button></div></form></dialog>;
}
