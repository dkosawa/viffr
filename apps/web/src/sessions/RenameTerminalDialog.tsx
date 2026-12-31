import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { TerminalRecord } from '../../../../packages/sessions/index.ts';
import { label } from '../../../../packages/sessions/index.ts';
import { sessionApi } from './api.ts';

export function RenameTerminalDialog({ terminal, onClose, onChanged }: {
  terminal: TerminalRecord; onClose: () => void; onChanged: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), id = useId();
  const [name, setName] = useState(terminal.name), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const saving = useRef(false);
  useEffect(() => {
    const element = dialog.current; element?.showModal(); input.current?.select();
    return () => element?.close();
  }, []);
  async function save() {
    if (saving.current) return;
    saving.current = true; setBusy(true); setError('');
    try { await sessionApi.rename(terminal, label(name, '')); onChanged(); onClose(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not rename terminal'); }
    finally { saving.current = false; setBusy(false); }
  }
  return createPortal(<dialog ref={dialog} className="create-dialog" aria-labelledby={`${id}-title`}
    onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <h2 id={`${id}-title`}>Rename terminal</h2>
      <label htmlFor={`${id}-name`}>Name</label><input ref={input} id={`${id}-name`} autoFocus required maxLength={80} disabled={busy}
        value={name} onChange={event => { setName(event.target.value); setError(''); }}/>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-buttons"><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="primary" disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Save name'}</button></div>
    </form>
  </dialog>, document.body);
}
