import { LocalAppViewer } from './LocalAppViewer.tsx';
import { useState } from "react";
import type { ViewerProps } from "../extensions/types.ts";
import { useDocument } from "../extensions/useDocument.ts";
import { canEmbedApp, parseViffrApp } from "../../../../packages/viffr-apps/index.ts";
import { AppIcon } from "./AppIcon.tsx";
import "./apps.css";

export default function ViffrAppViewer(props: ViewerProps) {
  const doc = useDocument(props);
  const [generation, setGeneration] = useState(0), [connection, setConnection] = useState(false), [message, setMessage] = useState("");
  if (!doc.ready) return <div className="vapp-empty" role="status">{doc.error || "Opening app…"}</div>;
  let app;
  try { app = parseViffrApp(doc.text); } catch (error) { return <div className="vapp-empty" role="alert"><AppIcon size={36}/><h3>App needs attention</h3><p>{String((error as Error).message)}</p><small>Choose Text editor above to edit this app’s configuration.</small></div>; }
  if (app.version === 2) return props.scope ? <LocalAppViewer app={app} workspaceId={props.scope}/> : <p role="alert">Open this local app from its workspace.</p>;
  const embedded = canEmbedApp(app, window.location.origin);
  return <section className="vapp-viewer" aria-label={app.name}>
    <header className="vapp-toolbar"><div className="vapp-mark"><AppIcon size={24}/></div><div className="vapp-title"><strong>{app.name}</strong><span title={app.description || app.url}>{app.description || new URL(app.url).hostname}</span></div><div className="vapp-tools">
      {app.mcp && <button type="button" aria-expanded={connection} onClick={() => setConnection(!connection)}>Connect AI</button>}
      <button type="button" aria-label="Reload app" title="Reload app" onClick={() => setGeneration(n => n + 1)}>↻</button>
      <a href={app.url} target="_blank" rel="noopener noreferrer" title="Open app in a new browser tab">Open externally ↗</a>
    </div></header>
    {(doc.error || doc.conflict) && <p className="vapp-notice" role="alert">{doc.error || "This app configuration changed on disk. Open Text editor to resolve your unsaved edits."}</p>}
    {connection && app.mcp && <div className="vapp-connection"><div><span className="vapp-eyebrow">AI CONNECTION · MCP</span><h3>Bring your own AI session</h3><p>Add this server to an AI client that supports Streamable HTTP and OAuth. Sign in with the account that can access this app.</p></div><label>Server address<input readOnly value={app.mcp.url} onFocus={e => e.currentTarget.select()}/></label><button type="button" onClick={async () => { try { await navigator.clipboard.writeText(app.mcp!.url); setMessage("MCP address copied."); } catch { setMessage("Select and copy the address above."); } }}>Copy address</button><small>App access and AI connections are managed by the service. Viffr does not select a model or automatically grant an AI session access.</small><span role="status">{message}</span></div>}
    <div className="vapp-origin"><span>{new URL(app.url).hostname}</span><span>Sign-in or display trouble? Use Open externally.</span></div>
    {embedded ? <iframe key={`${app.url}:${generation}`} className="vapp-frame" src={app.url} title={app.name} referrerPolicy="no-referrer" sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads" allow="clipboard-write"/> : <div className="vapp-empty" role="status"><h3>Open this app externally</h3><p>Apps on Viffr’s own origin cannot be embedded safely.</p></div>}
  </section>;
}
