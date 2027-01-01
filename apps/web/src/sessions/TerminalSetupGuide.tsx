import { useEffect, useState } from 'react';
import type { TerminalRecord } from '../../../../packages/sessions/index.ts';
import { sessionApi } from './api.ts';
import { useTerminalTypes } from './useTerminalTypes.ts';
import './terminal-setup.css';

/** Walks a new user through installing an AI CLI in this terminal, starting it, and signing in. */
export function TerminalSetupGuide({ record, disabled, send, onFocus, onChanged }: {
  record: TerminalRecord; disabled: boolean; send: (line: string) => boolean; onFocus: () => void; onChanged: () => void;
}) {
  const types = useTerminalTypes(record.workspaceId);
  const type = types.index.types.find(item => item.id === record.typeId), setup = type?.setup;
  const [sent, setSent] = useState<'curl' | 'install'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const waiting = record.setup === 'install' && !type?.available;
  const { refresh } = types;
  // The installer runs in the user's shell, so finding the program is how Viffr knows it finished.
  useEffect(() => {
    if (!waiting) return;
    void refresh();
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 3000);
    return () => clearInterval(timer);
  }, [waiting, refresh]);
  if (!type || !setup) return null;
  const needsCurl = waiting && setup.needsCurl;
  const command = needsCurl ? needsCurl.command : setup.install;
  const running = sent === (needsCurl ? 'curl' : 'install');
  function run(line: string, step?: 'curl' | 'install') {
    setError('');
    if (!send(line)) { setError('This terminal can’t take input right now. Try again in a moment.'); return; }
    if (step) setSent(step);
    onFocus();
  }
  async function advance(step: 'start' | 'done') {
    if (busy) return;
    setBusy(true); setError('');
    try { await sessionApi.setup(record, step); onChanged(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Setup could not continue.'); setSent(undefined); void refresh(); }
    finally { setBusy(false); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(command!); setCopied(true); }
    catch { setError('Could not copy. Select the command and copy it instead.'); }
  }
  const docs = <a href={setup.docs} target="_blank" rel="noreferrer">Official instructions</a>;
  const steps = <ol>{setup.steps.map(step => <li key={step}>{step}</li>)}</ol>;
  return <section className="terminal-setup" aria-label={`Set up ${type.name}`}>
    {record.setup === 'sign-in' ? <>
      <h3>Sign in to {type.name}</h3>{steps}
      <div className="setup-actions"><button type="button" className="setup-primary" disabled={busy} onClick={() => void advance('done')}>I’m signed in</button>{docs}</div>
    </> : waiting ? <>
      <h3>{needsCurl ? `First, install curl` : `Install ${type.name}`}</h3>
      <p>{needsCurl ? `The ${type.name} installer needs curl to download. You may be asked for this computer’s password.` : <>You’ll need: {setup.account}</>}</p>
      {command ? <div className="setup-command"><code>{command}</code><button type="button" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button></div>
        : <p>Install curl with this computer’s package manager. This guide continues once it’s there.</p>}
      <div className="setup-actions">
        {command && <button type="button" className={running ? undefined : 'setup-primary'} disabled={disabled} onClick={() => run(command, needsCurl ? 'curl' : 'install')}>{running ? 'Run again' : needsCurl ? 'Install curl' : `Install ${type.name}`}</button>}{docs}</div>
      {running && <p role="status">Running below. Answer any questions in the terminal. This guide moves on when it’s finished.</p>}
    </> : <>
      <h3>{type.name} is installed</h3>
      <p>Start it, then sign in. You’ll need: {setup.account} If the installer mentioned PATH, you can ignore that here.</p>
      <div className="setup-actions"><button type="button" className="setup-primary" disabled={disabled || busy} onClick={() => void advance('start')}>{busy ? 'Starting…' : `Start ${type.name}`}</button>{docs}</div>
      {setup.remoteSignIn && <details><summary>Using Viffr from a phone or another computer?</summary>
        <p>Sign in with this first, then start {type.name}. {setup.remoteSignIn.note}</p>
        <div className="setup-actions"><button type="button" disabled={disabled || busy} onClick={() => run(setup.remoteSignIn!.command)}>Sign in from this device</button></div></details>}
    </>}
    {(error || types.error) && <p className="setup-error" role="alert">{error || types.error}</p>}
  </section>;
}
