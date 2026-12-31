import { useEffect, useRef, useState } from 'react';
export function CreateNoteDialog({ onClose, onCreate }: {
    onClose: () => void;
    onCreate: (title: string) => Promise<void>;
}) {
    const dialog = useRef<HTMLDialogElement>(null), [title, setTitle] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
    useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
    return <dialog ref={dialog} className="create-dialog" onCancel={e => { e.preventDefault(); if (!busy)
        onClose(); }} aria-labelledby="new-note-title"><h2 id="new-note-title">New note</h2><form onSubmit={async (e) => { e.preventDefault(); setBusy(true); try {
        await onCreate(title);
        onClose();
    }
    catch (e) {
        setError(e instanceof Error ? e.message : String(e));
    }
    finally {
        setBusy(false);
    } }}><label htmlFor="note-title">Title</label><input id="note-title" autoFocus value={title} maxLength={200} disabled={busy} onChange={e => setTitle(e.target.value)} placeholder="Ideas, plans, research…"/>{error && <p className="form-error" role="alert">{error}</p>}<div className="dialog-buttons"><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !title.trim()}>{busy ? 'Creating…' : 'Create note'}</button></div></form></dialog>;
}
