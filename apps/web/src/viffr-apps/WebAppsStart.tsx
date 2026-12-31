import { useState } from 'react';
import type { Files } from '../files/file-services.tsx';
import { AppIcon } from './AppIcon.tsx';
import { AddAppDialog } from './AddAppDialog.tsx';
import './apps.css';

export function WebAppsStart({ workspace, files, onOpen }: { workspace: { id: string; name: string }; files: Files; onOpen: (path: string) => void }) {
  const [adding, setAdding] = useState(false), [query, setQuery] = useState('');
  const { entries, loading, error, refresh } = files.webApps;
  const shown = entries.filter(entry => `${entry.name} ${entry.app?.description ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="vapp-start"><div className="vapp-start-heading"><div><span className="vapp-eyebrow">{workspace.name} · WEB APPS</span><h2>Your tools, in one place</h2><p>Open a workspace app alongside your files and conversations.</p></div><button className="primary" disabled={!files.library.root} onClick={() => setAdding(true)}>＋ Add web app</button></div>
    <div className="vapp-start-filter"><input aria-label="Find a web app" value={query} onChange={event => setQuery(event.target.value)} placeholder="Find a web app…"/><button onClick={() => void refresh()}>Refresh</button></div>
    {(error || files.library.error) && <p className="vapp-notice" role="alert">{error || files.library.error}</p>}
    {loading ? <p role="status">Looking for workspace apps…</p> : <div className="vapp-cards">{shown.map(entry => <button key={entry.path} className="vapp-card" onClick={() => onOpen(entry.path)}><span className="vapp-mark"><AppIcon size={25}/></span><strong>{entry.name}</strong><p>{entry.error || entry.app?.description || 'Hosted workspace app'}</p><span className="vapp-card-foot"><small>{entry.app?.version === 2 ? 'Local · shared with AI' : entry.app?.mcp ? 'MCP connection available' : entry.app ? new URL(entry.app.url).hostname : 'Needs attention'}</small><span aria-hidden="true">↗</span></span></button>)}</div>}
    {!loading && !shown.length && <div className="vapp-empty"><AppIcon size={36}/><h3>{entries.length ? 'No matching apps' : 'Add your first web app'}</h3><p>{entries.length ? 'Try another name or description.' : 'Add an HTTPS address, or place a .vapp descriptor in this workspace’s root folder.'}</p></div>}
    {adding && <AddAppDialog workspaceId={workspace.id} root={files.library.root} onClose={() => setAdding(false)} onAdded={async path => { await refresh(); onOpen(path); }}/>}<p className="vapp-start-note">Local apps share workspace state with your Viffr MCP connection. Hosted apps manage their own sign-in and data.</p>
  </div>;
}
