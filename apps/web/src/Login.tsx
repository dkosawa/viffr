import { Devices } from './AccountAccess.tsx';
import { useEffect, useState } from 'react';
import { branding } from '../../../packages/branding/index.ts';
import { account, auth, refreshLogin } from './account.ts';
import './login.css';

/** Only shown for initial host setup or a browser that needs approval. */
export function DeviceSetup({ setup, waiting }: { setup?: boolean; waiting?: boolean }) {
  const [name, setName] = useState(setup ? 'Host computer' : '');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function connect() {
    setBusy(true); setError('');
    try {
      const result = await auth('login', { name, setup });
      if (result.code) setCode(result.code);
      else refreshLogin();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <main className="account-login"><form onSubmit={e => { e.preventDefault(); void connect(); }}>
    <img src={branding.iconUrl} width="48" height="48" alt=""/>
    <h1>{setup ? 'Set up Viffr' : 'Connect this device'}</h1>
    {waiting ? <><p>Finish setup on the host computer first.</p><button type="button" onClick={() => location.reload()}>Try again</button></> : <>
      {setup ? <p>This browser becomes the admin device. It can approve your other devices.</p>
        : <p>Name this device so you can recognize it. An admin device approves it once.</p>}
      <label>Device name<input required autoFocus maxLength={40} value={name} placeholder="Sam’s iPhone"
        onChange={e => { setName(e.target.value); setCode(''); }}/></label>
      {code && <><p>On an admin device, open Dashboard settings → Devices and enter this code. It expires in 10 minutes. Then select Check again here.</p><output>{code}</output></>}
      <button className="primary" disabled={busy}>{setup ? 'Set up this device' : code ? 'Check again' : 'Request access'}</button>
    </>}
    {error && <p role="alert">{error}</p>}
  </form></main>;
}

const groupLabels: Record<string, string> = { appearance: 'Appearance', apps: 'Apps', voice: 'Voice' };
async function deviceSettings(input?: object) {
  const response = await fetch('/api/device-settings', { method: input ? 'POST' : 'GET', body: input && JSON.stringify(input),
    headers: { 'x-workspace-client': '1', 'content-type': 'application/json' } });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Could not load this device’s settings.');
  return result as { device: boolean; overridden: string[] };
}
/** Which setting groups this device keeps for itself instead of following the host. */
function DeviceOverrides() {
  const [state, setState] = useState<{ device: boolean; overridden: string[] }>(), [error, setError] = useState('');
  useEffect(() => { void deviceSettings().then(setState).catch(e => setError(e.message)); }, []);
  if (!state) return error ? <p role="alert">{error}</p> : null;
  if (!state.device) return <p>Settings you change here are the host’s settings. Other devices follow them until they change their own.</p>;
  return <section><h3>Settings on this device</h3>
    <p>This device follows the host’s settings until you change one here. After that, that group is kept for this device only.</p>
    {Object.entries(groupLabels).map(([group, label]) => <p key={group}>{label}: {state.overridden.includes(group)
      ? <>this device’s own{' '}<button onClick={() => void deviceSettings({ reset: group }).then(next => { setState(next); location.reload(); }).catch(e => setError(e.message))}>Use host settings</button></>
      : 'following the host'}</p>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}

/** Dashboard settings → Devices. */
export function Accounts() {
  const [message, setMessage] = useState('');
  if (!account) return null;
  return <section className="account-settings">
    <h3>This device: {account.name}</h3>
    <p>{account.admin ? 'Admin device. It shows every workspace and can manage your other devices.'
      : account.approval ? 'What you type into terminals waits for approval on an admin device.'
      : account.scope === 'all' ? 'Shows every workspace.' : account.scope === 'created' ? 'Shows the workspaces created on this device.' : 'Shows the workspaces an admin chose for it.'}</p>
    <button onClick={() => void auth('logout', {}).then(refreshLogin).catch(e => setMessage(e.message))}>Reconnect this device</button>
    <p role="status">{message}</p>
    <DeviceOverrides/>
    {account.admin && <Devices/>}
  </section>;
}
