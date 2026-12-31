import { useId, useState } from 'react';
import type { MachineConfig, MachineIndex } from '../../../../packages/connections/index.ts';
import { connectionsApi } from './api.ts';

export function ConnectMachineForm({ index, onChanged, onAdded }: {
  index: MachineIndex | null; onChanged: (index: MachineIndex) => void; onAdded: (id: string) => void;
}) {
  const prefix = useId();
  const [form, setForm] = useState<MachineConfig>({ name: '', kind: 'ssh', host: '', username: '', sshPort: 22, webPort: 5173, localPort: 5174 });
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <form className="connect-machine-form" onSubmit={event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    void connectionsApi.add(form).then(next => {
      onChanged(next);
      const added = next.machines.find(machine => machine.name.toLowerCase() === form.name.trim().toLowerCase());
      if (added) onAdded(added.id);
      setForm(previous => ({ ...previous, name: '', host: '', username: '' }));
    }).catch(error => setError(error instanceof Error ? error.message : String(error))).finally(() => setBusy(false));
  }}>
    <fieldset disabled={busy}>
      <label htmlFor={`${prefix}-name`}>Save as</label><input id={`${prefix}-name`} required maxLength={80} placeholder="e.g. Home server" value={form.name} onChange={event => setForm({ ...form, name: event.target.value })}/>
      <label htmlFor={`${prefix}-host`}>IP address or hostname</label><input id={`${prefix}-host`} required={form.kind === 'ssh'} maxLength={253} placeholder="e.g. 192.168.1.20 or my-server" value={form.host} onChange={event => setForm({ ...form, host: event.target.value })}/>
      <label htmlFor={`${prefix}-user`}>SSH username <span>Optional with an SSH config</span></label><input id={`${prefix}-user`} maxLength={64} autoComplete="username" value={form.username} onChange={event => setForm({ ...form, username: event.target.value })}/>
      <p className="storage-note">Viffr saves this machine for next time and manages the SSH connection. Viffr must already be running on the remote machine.</p>
      <details><summary>Advanced connection settings</summary>
        <label htmlFor={`${prefix}-kind`}>Connection</label><select id={`${prefix}-kind`} value={form.kind} onChange={event => setForm({ ...form, kind: event.target.value as MachineConfig['kind'] })}><option value="ssh">SSH managed by Viffr</option><option value="forwarded">Use an existing tunnel</option></select>
        {form.kind === 'ssh' ? <><label htmlFor={`${prefix}-ssh`}>SSH port</label><input id={`${prefix}-ssh`} type="number" min={1} max={65535} required value={form.sshPort} onChange={event => setForm({ ...form, sshPort: Number(event.target.value) })}/></>
          : <><label htmlFor={`${prefix}-local`}>Existing forwarded port</label><input id={`${prefix}-local`} type="number" min={1024} max={65535} required value={form.localPort} onChange={event => setForm({ ...form, localPort: Number(event.target.value) })}/></>}
        <label htmlFor={`${prefix}-web`}>Remote Viffr port</label><input id={`${prefix}-web`} type="number" min={1024} max={65535} required value={form.webPort} onChange={event => setForm({ ...form, webPort: Number(event.target.value) })}/>
      </details>
      {form.kind === 'ssh' && index?.ssh.available === false && <p className="form-error" role="status">{index.ssh.reason}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-buttons"><button className="primary" disabled={busy || !index || (form.kind === 'ssh' && !index.ssh.available)}>{busy ? 'Saving…' : 'Save and connect'}</button></div>
    </fieldset>
  </form>;
}
