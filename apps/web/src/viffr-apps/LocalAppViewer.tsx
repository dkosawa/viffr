import { useEffect, useMemo, useRef, useState } from 'react';
import type { LocalViffrApp } from '../../../../packages/viffr-apps/index.ts';
import { localAppRequest } from './local-api.ts';
import { localAppDocument, LOCAL_APP_PROTOCOL, permittedLocalAppMessage } from './local-bridge.ts';
import { AppIcon } from './AppIcon.tsx';
import './apps.css';

export function LocalAppViewer({ app, workspaceId }: { app: LocalViffrApp; workspaceId: string }) {
  const frame = useRef<HTMLIFrameElement>(null), [html, setHtml] = useState<string | null>(null), [error, setError] = useState(''), [generation, setGeneration] = useState(0), [connection, setConnection] = useState(false);
  useEffect(() => {
    let active = true; setHtml(null); setError('');
    void localAppRequest(workspaceId, app.id, 'bundle').then(result => { if (active) setHtml(result.html); }).catch(failure => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [workspaceId, app.id, app.entry, generation]);
  const document = useMemo(() => html === null ? '' : localAppDocument(html), [html]);
  useEffect(() => {
    let disposed = false, inFlight = 0;
    const receive = async (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow || event.origin !== 'null' || !permittedLocalAppMessage(event.data)) return;
      const { id, method, params = {} } = event.data, source = event.source as Window;
      const reply = (value: object) => { if (!disposed && source === frame.current?.contentWindow) source.postMessage({ protocol: LOCAL_APP_PROTOCOL, id, ...value }, '*'); };
      if (inFlight >= 8) { reply({ error: { message: 'Too many pending app requests.', status: 429 } }); return; }
      inFlight++;
      try {
        // Workspace and app identity come only from this trusted parent, never from iframe messages.
        const result = await localAppRequest(workspaceId, app.id, method, method === 'read' ? undefined : { ...params, author: 'Human UI' });
        reply({ result });
      } catch (failure) { reply({ error: { message: (failure as Error).message, status: (failure as {status?:number}).status ?? 400 } }); }
      finally { inFlight--; }
    };
    window.addEventListener('message', receive);
    let polling = false, seen = '';
    const poll = async () => {
      if (polling || window.document.hidden || !frame.current) return; polling = true;
      try {
        const result = await localAppRequest(workspaceId, app.id, 'read');
        const key = JSON.stringify([result.revision, result.definitionRevision, result.analysis]);
        if (!disposed && seen !== key) { seen = key; frame.current?.contentWindow?.postMessage({ protocol: LOCAL_APP_PROTOCOL, event: 'changed', value: result }, '*'); }
      } catch { /* The app's next request reports connection failures without replacing local edits. */ }
      finally { polling = false; }
    };
    const timer = setInterval(() => void poll(), 3000);
    return () => { disposed = true; clearInterval(timer); window.removeEventListener('message', receive); };
  }, [workspaceId, app.id, generation]);
  return <section className="vapp-viewer" aria-label={app.name}><header className="vapp-toolbar"><div className="vapp-mark"><AppIcon size={24}/></div><div className="vapp-title"><strong>{app.name}</strong><span>{app.description}</span></div><div className="vapp-tools"><button aria-expanded={connection} onClick={() => setConnection(!connection)}>AI access</button><button title="Reload local app" aria-label="Reload local app" onClick={() => setGeneration(value => value + 1)}>↻</button></div></header>
    {connection && <div className="vapp-connection"><span className="vapp-eyebrow">LOCAL WORKSPACE APP</span><h3>One app, shared with your AI</h3><p>Connect your AI client to Viffr’s MCP server. Use workspace_apps_list, workspace_app_read, workspace_app_preview and workspace_app_update. Your AI can also save its explanation with workspace_app_save_analysis.</p><label>App ID<input readOnly value={app.id}/></label><p>These tools use this workspace’s saved state and the same calculation bundle as the UI. No website account or API key is required. Select your reasoning model in the AI client.</p></div>}
    <div className="vapp-origin"><span>Local · saved on your Viffr host</span><span>Human + AI · shared state</span></div>
    {error ? <div className="vapp-empty" role="alert"><h3>Could not open this app</h3><p>{error}</p><button onClick={() => setGeneration(value => value + 1)}>Retry</button></div> : html === null ? <p className="vapp-empty" role="status">Loading local app…</p> : <iframe key={generation} ref={frame} srcDoc={document} title={app.name} className="vapp-frame" sandbox="allow-scripts allow-downloads" referrerPolicy="no-referrer"/>}
  </section>;
}
