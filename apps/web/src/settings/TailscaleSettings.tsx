import { useEffect, useState } from 'react';
import type { TailscaleConfiguration, TailscaleSettings as Settings } from '../../../../packages/contracts/index.ts';

async function request(input?: TailscaleConfiguration & { revision: string }, signal?: AbortSignal): Promise<Settings> {
  const response = await fetch('/api/settings/tailscale', { method: input ? 'POST' : 'GET',
    headers: { 'x-workspace-client': '1', 'content-type': 'application/json' },
    body: input ? JSON.stringify(input) : undefined, signal: signal ?? AbortSignal.timeout(15000) });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? 'Update and restart the Viffr service to configure remote access.');
  return value;
}

export async function tailscaleStatus(signal: AbortSignal) {
  const { available, active, configuration } = await request(undefined, signal);
  if (!available) return 'Unavailable';
  return active ? 'On' : configuration.origin ? 'Off' : 'Not set up';
}

export function TailscaleSettings() {
  const [saved, setSaved] = useState<Settings>();
  const [form, setForm] = useState<TailscaleConfiguration>({ enabled: false, origin: '', login: '', port: 5180 });
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);
  // Decided on loading, so the steps stay open after the first save.
  const [guide, setGuide] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setError(''); setSaved(undefined);
    void request(undefined, controller.signal).then(value => { setSaved(value); setForm(value.configuration); setGuide(!value.active); })
      .catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : String(error)); });
    return () => controller.abort();
  }, [reload]);
  function change(patch: Partial<TailscaleConfiguration>) { setForm(value => ({ ...value, ...patch })); setMessage(''); }
  const dirty = saved && JSON.stringify(form) !== JSON.stringify(saved.configuration);
  const port = saved?.configuration.port ?? 5180;
  return <form className="tailscale-settings" onSubmit={async event => {
    event.preventDefault(); if (!saved) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const value = await request({ ...form, revision: saved.revision });
      setSaved(value); setForm(value.configuration);
      setMessage(value.active ? 'Saved. If this is a new setup, finish the steps below.' : 'Tailscale access is off. Viffr and your terminals still work on this computer.');
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }}>
    <h3>Tailscale</h3>
    <p>Reach this dashboard from your phone or another computer, on Wi-Fi or cellular. Both devices need Tailscale installed and connected, and this computer must stay awake.</p>
    {!saved && !error && <p role="status">Loading Tailscale settings…</p>}
    {saved && <>
      <p className="tailscale-status"><span className={saved.active ? 'status-dot online' : 'status-dot'}/>{saved.active ? 'On. Viffr accepts connections from Tailscale.' : saved.configuration.origin ? 'Off' : 'Not set up'}</p>
      {saved.active && <p>With Tailscale connected on your other device, open <a href={saved.configuration.origin} target="_blank" rel="noreferrer">{saved.configuration.origin}</a>.</p>}
      {saved.reason && <p role="status">{saved.reason}</p>}
      <fieldset className="settings-tool" disabled={busy || !saved.writable}>
        <legend>This Viffr computer</legend>
        <label><input type="checkbox" checked={form.enabled} onChange={event => change({ enabled: event.target.checked })}/><span>Allow access through Tailscale</span></label>
        <div className="tailscale-fields">
          <label htmlFor="tailscale-origin">Tailscale HTTPS address</label>
          <input id="tailscale-origin" type="url" required={form.enabled} disabled={!form.enabled} placeholder="https://computer.tail123.ts.net" value={form.origin} onChange={event => change({ origin: event.target.value })} aria-describedby="tailscale-origin-help"/>
          <p id="tailscale-origin-help">Use your computer’s .ts.net address, without a path or trailing slash.</p>
          {saved.accountLogin && <p>Approve each new browser once in Dashboard settings → Devices. Tailscale provides the private connection.</p>}
          {/* The host always needs an account to save, so ask for a missing one even when devices are approved individually. */}
          {(!saved.accountLogin || !saved.configuration.login) && <>
          <label htmlFor="tailscale-login">Allowed Tailscale account</label>
          <input id="tailscale-login" required={form.enabled} disabled={!form.enabled} placeholder="owner@example.com or name@github" value={form.login} onChange={event => change({ login: event.target.value })} aria-describedby="tailscale-login-help"/>
          <p id="tailscale-login-help">Run <code>tailscale status --json</code> on the host. Use <code>Self.DNSName</code> for the address (remove the final dot), and the matching user’s <code>LoginName</code> for the account. {saved.accountLogin ? 'Viffr checks this account only if device approval is turned off.' : 'This account gets full access to your workspaces and terminals.'}</p></>}
          <details><summary>Advanced</summary><label htmlFor="tailscale-port">Local gateway port</label>
            <input id="tailscale-port" type="number" required={form.enabled} disabled={!form.enabled} min={1024} max={65535} value={form.port || ''} onChange={event => change({ port: Number(event.target.value) })}/>
            <p>Default: 5180. Choose an unused port, separate from Viffr’s web and API ports.</p>
          </details>
        </div>
      </fieldset>
      {saved.writable && <div className="dialog-buttons"><button className="primary" disabled={busy || !dirty}>{busy ? 'Saving…' : 'Save'}</button></div>}
      {message && <p role="status">{message}</p>}
      <details className="tailscale-setup" open={guide} onToggle={event => { if (event.target === event.currentTarget) setGuide(event.currentTarget.open); }}><summary>Set up Tailscale</summary>
        <p>After enabling and saving, run this on the host and follow any HTTPS approval link. This command uses the saved gateway port.</p>
        <pre><code>{`tailscale serve --bg --https=443 http://127.0.0.1:${port}`}</code></pre>
        <p>On Linux, prefix the command with <code>sudo</code> if permission is required. Saving here configures Viffr; it does not install Tailscale or run Serve.</p>
        <p>Open the address on your phone over Wi-Fi, then turn Wi-Fi off and reload to test cellular.</p>
        <p>In Chrome on iPhone: <strong>Share → Add to Home Screen</strong>, name it Viffr, then tap Add. Push notifications and dedicated approval controls are not yet available.</p>
        <details><summary>Connection help</summary>
          <p>Check <code>tailscale serve status</code> on the host. A forbidden response usually means the HTTPS address or account does not match. Use Tailscale Serve, not public Funnel.</p>
          <p>Turning this off disconnects other devices immediately and keeps the saved address and account for next time. To remove the Serve listener too, run <code>tailscale serve --https=443 off</code> on the host (with sudo if required).</p>
          <p>Access settings can only be changed from the local dashboard. Existing terminals keep running when settings change.</p>
        </details>
      </details>
    </>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {error && <button type="button" disabled={busy} onClick={() => setReload(value => value + 1)}>Reload settings</button>}
  </form>;
}
