import { useCallback, useEffect, useState } from 'react';
import { account, auth } from './account.ts';
import { workspaceApi } from './workspaces/api.ts';
import type { AutoApproval } from '../../../packages/sessions/index.ts';

type Scope = 'all' | 'created' | 'selected';
type Device = {
  id: string; kind?: 'host'; name: string; admin: boolean; enabled: boolean; scope: Scope; workspaces: string[]; created: string[];
  approval: boolean; autoApprove?: AutoApproval; approvedAt?: number; lastSeen?: number; lastVia?: 'local' | 'tailscale';
  browser?: string; sessions: number; waiting: number;
};
type Request = { id: string; device: string; text: string; at: number };
const scopeLabels: Record<Scope, string> = { all: 'All workspaces', created: 'Workspaces created on this device', selected: 'Chosen workspaces' };
const choiceLabels: Record<string, string> = { off: 'Off', '30m': '30 minutes', '1h': '1 hour', '6h': '6 hours', '24h': '24 hours', always: 'Always' };
const when = (time?: number) => time ? new Date(time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Never';
function autoLabel(setting?: AutoApproval) {
  if (!setting) return 'Off';
  return setting.mode === 'always' ? 'Always' : 'Until ' + new Date(setting.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function Requests() {
  const [requests, setRequests] = useState<Request[]>([]);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setRequests(await auth('requests')); } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [load]);
  async function answer(request: Request, approve: boolean) {
    setBusy(true); setError('');
    try { await auth('requests', { id: request.id, approve }); } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); await load(); }
  }
  if (!requests.length && !error) return null;
  return <section className="review-list"><h3>Waiting for approval</h3>
    {requests.map(request => <article key={request.id}>
      <small>{request.device} · {new Date(request.at).toLocaleTimeString()}</small>
      <p>{request.text}</p>
      <button className="primary" disabled={busy} onClick={() => void answer(request, true)}>Approve</button>{' '}
      <button disabled={busy} onClick={() => void answer(request, false)}>Reject</button>
    </article>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}

function Approve({ saved }: { saved: () => void }) {
  const [code, setCode] = useState(''), [name, setName] = useState(''), [scope, setScope] = useState<Scope>('created');
  const [message, setMessage] = useState('');
  return <form onSubmit={async e => {
    e.preventDefault(); setMessage('');
    try {
      const approved = await auth('approve', { code: code.trim(), name: name.trim() || undefined, scope });
      setCode(''); setName(''); setMessage(approved.kind === 'host' ? 'Approved. That computer connects by itself in a few seconds.' : 'Approved. Select Check again on that device.'); saved();
    } catch (err) { setMessage((err as Error).message); }
  }}>
    <h3>Approve a device</h3>
    <p>Use this for a phone, a browser or another computer running Viffr.</p>
    <label>Code shown on the device<input required inputMode="numeric" pattern="[0-9]{8}" value={code} onChange={e => setCode(e.target.value)}/></label>
    <label>Name (optional)<input maxLength={40} value={name} placeholder="Keep the name it chose" onChange={e => setName(e.target.value)}/></label>
    <label>Shows<select value={scope} onChange={e => setScope(e.target.value as Scope)}>
      {Object.entries(scopeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <button className="primary">Approve device</button>
    <p role="status">{message}</p>
  </form>;
}

function DeviceCard({ device, choices, workspaces, saved }: { device: Device; choices: string[]; workspaces: { id: string; name: string }[]; saved: () => void }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [name, setName] = useState(device.name);
  const self = device.id === account?.id;
  async function change(input: Record<string, unknown>) {
    setBusy(true); setError('');
    try { await auth('devices', { id: device.id, ...input }); saved(); } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const named = (id: string) => workspaces.find(w => w.id === id)?.name;
  return <article className="device-card" aria-busy={busy}>
    <form onSubmit={e => { e.preventDefault(); if (name.trim() !== device.name) void change({ name }); }}>
      <label>Name<input maxLength={40} value={name} onChange={e => setName(e.target.value)} onBlur={() => { if (name.trim() && name.trim() !== device.name) void change({ name }); }}/></label>
    </form>
    <small>
      {self ? 'This device · ' : ''}{device.sessions ? 'Online' : 'Offline'} · {device.kind === 'host' ? 'Another Viffr computer' : device.browser ?? 'Unknown browser'}{device.lastVia ? ' · ' + (device.lastVia === 'tailscale' ? 'via Tailscale' : device.kind === 'host' ? 'via SSH or a tunnel' : 'on the host') : ''}<br/>
      Last seen {when(device.lastSeen)} · Approved {when(device.approvedAt)}{device.kind === 'host' ? '' : ` · Created ${device.created.length} workspace${device.created.length === 1 ? '' : 's'}`}
      {device.waiting ? ` · ${device.waiting} waiting for approval` : ''}
    </small>
    <label><input type="checkbox" checked={device.enabled} disabled={busy || self} onChange={e => void change({ enabled: e.target.checked })}/>Enabled</label>
    {device.kind === 'host' ? <small>Can open this computer’s workspaces, files and terminals. It cannot manage devices or remote access.</small>
      : <label><input type="checkbox" checked={device.admin} disabled={busy || self} onChange={e => void change({ admin: e.target.checked })}/>Admin: every workspace, no approval, manages devices</label>}
    {!device.admin && <>
      {device.kind !== 'host' && <label>Shows<select value={device.scope} disabled={busy} onChange={e => void change({ scope: e.target.value })}>
        {Object.entries(scopeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
      {device.scope === 'selected' && <fieldset><legend>Workspaces on this device</legend>
        {workspaces.map(w => <label key={w.id}><input type="checkbox" checked={device.workspaces.includes(w.id)} disabled={busy}
          onChange={e => void change({ workspaces: e.target.checked ? [...device.workspaces, w.id] : device.workspaces.filter(id => id !== w.id) })}/>{w.name}</label>)}
      </fieldset>}
      {device.scope === 'created' && !!device.created.length && <small>{device.created.map(id => named(id) ?? 'Deleted workspace').join(', ')}</small>}
      <label><input type="checkbox" checked={device.approval} disabled={busy} onChange={e => void change({ approval: e.target.checked })}/>Typing into terminals needs approval</label>
      {device.approval && <label>Auto-approve · {autoLabel(device.autoApprove)}
        <select value="" disabled={busy} onChange={e => void change({ autoApprove: e.target.value })}>
          <option value="" disabled>Change…</option>
          {choices.map(choice => <option key={choice} value={choice}>{choiceLabels[choice] ?? choice}</option>)}
        </select></label>}
    </>}
    {!self && <button disabled={busy} onClick={() => { if (confirm(`Remove ${device.name}? It will need a new approval code to connect again.`)) void change({ remove: true }); }}>Remove device</button>}
    {error && <p role="alert">{error}</p>}
  </article>;
}

/** Admin-only list of every approved device, with stats and settings. */
export function Devices() {
  const [devices, setDevices] = useState<Device[]>([]), [choices, setChoices] = useState<string[]>([]);
  const [workspaces, setWorkspaces] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    void auth('devices').then(data => { setDevices(data.devices); setChoices(data.choices); }).catch(e => setError(e.message));
  }, []);
  useEffect(() => {
    load();
    void workspaceApi.list().then(index => setWorkspaces(index.workspaces.map(w => ({ id: w.id, name: w.name })))).catch(() => {});
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, [load]);
  return <section className="account-access">
    <Requests/>
    <h3>Devices</h3>
    {devices.map(device => <DeviceCard key={device.id + (device.name)} device={device} choices={choices} workspaces={workspaces} saved={load}/>)}
    {error && <p role="alert">{error}</p>}
    <Approve saved={load}/>
  </section>;
}
