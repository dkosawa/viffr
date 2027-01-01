import { useId, useState } from 'react';
import type { Machine, MachineIndex, SshChallenge } from '../../../../packages/connections/index.ts';
import { connectionsApi } from './api.ts';

function Prompt({ machineId, challenge, onChanged }: { machineId: string; challenge: SshChallenge; onChanged: (index: MachineIndex) => void }) {
  const id = useId(), [answer, setAnswer] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function respond(value: string) {
    if (busy) return;
    setBusy(true); setError(''); setAnswer('');
    try { onChanged(await connectionsApi.answer(machineId, challenge.id, value)); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  return <form className="ssh-prompt" onSubmit={event => { event.preventDefault(); if (challenge.kind === 'secret') void respond(answer); }}>
    <h3>{challenge.kind === 'confirm' ? 'Verify this SSH connection' : challenge.kind === 'notice' ? 'SSH sign-in' : 'Sign in to this machine'}</h3>
    <p id={`${id}-prompt`} className="ssh-message">{challenge.message}</p>
    {challenge.kind === 'confirm' ? <>
      <p>Check the fingerprint with the machine’s owner before trusting it. OpenSSH remembers approved hosts on this computer.</p>
      <div className="machine-actions"><button type="button" disabled={busy} onClick={() => void respond('no')}>Reject</button><button type="button" className="primary" disabled={busy} onClick={() => void respond('yes')}>Trust and continue</button></div>
    </> : challenge.kind === 'secret' ? <>
      <label htmlFor={id}>Password, passphrase or verification code</label><input id={id} aria-describedby={`${id}-prompt`} type="password" autoComplete="off" autoFocus maxLength={1023} value={answer} disabled={busy} onChange={event => setAnswer(event.target.value)}/>
      <p className="storage-note">Sent to SSH for this sign-in only. Viffr does not save it.</p>
      <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Continue'}</button>
    </> : <p>Complete the action requested by SSH.</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </form>;
}
export function MachineSignIn({ machine, onChanged }: { machine: Machine; onChanged: (index: MachineIndex) => void }) {
  if (machine.approval) return <section className="ssh-prompt" aria-label={`Approve this computer on ${machine.name}`}>
    <h3>Approve this computer on {machine.name}</h3>
    <p>On {machine.name}, open <strong>Dashboard settings → Devices</strong> and enter this code under <strong>Approve a device</strong>:</p>
    <p className="approval-code" role="status">{machine.approval.code}</p>
    <p className="storage-note">This connects by itself once the code is approved. You only need to do this once.</p>
  </section>;
  return machine.challenge ? <Prompt key={machine.challenge.id} machineId={machine.id} challenge={machine.challenge} onChanged={onChanged}/> : null;
}

export function MachineConnectionStatus({ machine, onChanged }: { machine: Machine; onChanged: (index: MachineIndex) => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function action(kind: 'connect' | 'disconnect') {
    setBusy(true); setError('');
    try { onChanged(await connectionsApi.action(machine.id, kind)); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  return <div className="machine-connection-status">
    <p role="status">{machine.status === 'online' ? `Connected to ${machine.name}` : machine.approval ? `Waiting for approval on ${machine.name}…` : machine.status === 'connecting' ? `Connecting to ${machine.name}…` : `${machine.name} is ${machine.status}.`}</p>
    {machine.error && <p className="form-error">{machine.error}</p>}
    {machine.retryAt && !machine.approval && <p role="status">Retrying automatically. You can reconnect now to try sooner.</p>}
    <MachineSignIn machine={machine} onChanged={onChanged}/>
    {machine.status !== 'online' && <button type="button" disabled={busy} onClick={() => void action(machine.status === 'connecting' ? 'disconnect' : 'connect')}>{machine.status === 'connecting' ? 'Cancel connection' : 'Reconnect'}</button>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>;
}
