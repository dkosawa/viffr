import { useEffect, useState } from 'react';
import type { ComponentType } from 'react';
import { TailscaleSettings, tailscaleStatus } from './TailscaleSettings.tsx';
import '../apps/apps.css';

/** A way to reach this Viffr from another device. Each owns its settings page, its host API and its security checks. */
interface RemoteConnection {
  id: string; title: string; description: string;
  Settings: ComponentType;
  status: (signal: AbortSignal) => Promise<string>;
}

/** Add a connection here to list it. */
const connections: readonly RemoteConnection[] = [
  { id: 'tailscale', title: 'Tailscale', description: 'A private network between your own devices. Works on Wi-Fi and cellular.',
    Settings: TailscaleSettings, status: tailscaleStatus },
];

export function RemoteAccessSettings() {
  const [selected, setSelected] = useState<string>();
  const connection = connections.find(item => item.id === selected);
  if (connection) return <div className="apps-settings">
    <button type="button" className="link-button apps-settings-back" onClick={() => setSelected(undefined)}>‹ All connections</button>
    <connection.Settings/>
  </div>;
  return <div className="apps-settings">
    <h3>Remote access</h3>
    <p>Open Viffr from your phone or another computer. This is optional: Viffr works on this computer without it.</p>
    <ul className="apps-settings-list">{connections.map(item => <ConnectionRow key={item.id} connection={item} onOpen={() => setSelected(item.id)}/>)}</ul>
  </div>;
}

function ConnectionRow({ connection, onOpen }: { connection: RemoteConnection; onOpen: () => void }) {
  const [status, setStatus] = useState('…');
  useEffect(() => {
    const controller = new AbortController();
    connection.status(controller.signal).then(setStatus, () => { if (!controller.signal.aborted) setStatus('Unavailable'); });
    return () => controller.abort();
  }, [connection]);
  return <li><button type="button" className="apps-settings-app" onClick={onOpen}>
    <span className="apps-settings-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><rect x="3" y="4" width="12" height="10" rx="1.5"/><path d="M6 18h5"/><rect x="16" y="9" width="6" height="11" rx="1.5"/></svg></span>
    <span className="apps-settings-copy"><strong>{connection.title}</strong><small>{connection.description}</small></span>
    <span className="apps-settings-state">{status}</span><span aria-hidden="true">›</span>
  </button></li>;
}
