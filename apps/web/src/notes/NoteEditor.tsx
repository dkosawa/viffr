import { useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { DOMSerializer } from '@tiptap/pm/model';
import { emptyNote, noteText, validateNoteDoc, fonts, fontSizes } from '../../../../packages/notes/index.ts';
import type { NoteNode, NoteRecord } from '../../../../packages/notes/index.ts';
import { useFileDocument, useDocumentState } from '../extensions/documents.ts';
import { noteAccess, noteDescriptor, notePayload } from './document.ts';
import { notesApi } from './api.ts';
import { noteExtensions } from './extensions.tsx';
import { noteValidationExtension } from './schema.ts';
import { NoteToolbar } from './NoteToolbar.tsx';
import { imageBase64, ImagePreview } from './images.tsx';
import './notes.css';
export default function NoteEditor({ hostId, workspaceId, noteId }: {
    hostId: string;
    workspaceId: string;
    noteId: string;
}) {
    const [note, setNote] = useState<NoteRecord | null>(null), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [preview, setPreview] = useState(''), [showRefs, setShowRefs] = useState(false);
    const fileInput = useRef<HTMLInputElement>(null), mounted = useRef(true);
    const access = useMemo(() => noteAccess(workspaceId, noteId, setNote), [workspaceId, noteId]);
    const file = useMemo(() => noteDescriptor(workspaceId, noteId), [workspaceId, noteId]);
    const session = useFileDocument(file, access, `${hostId}/${workspaceId}`)!;
    const state = useDocumentState(session);
    const extensions = useMemo(() => [...noteExtensions(workspaceId, noteId, setPreview), noteValidationExtension(setNotice)], [workspaceId, noteId]);
    const editor = useEditor({ extensions, content: emptyNote(), immediatelyRender: false, shouldRerenderOnTransaction: true,
        editorProps: { attributes: { class: 'note-prose', role: 'textbox', 'aria-label': 'Note content', 'aria-multiline': 'true' },
            handlePaste: (_view, event) => { const images = Array.from(event.clipboardData?.files ?? []).filter(file => file.type.startsWith('image/')); if (images.length) {
                event.preventDefault();
                void uploadImages(images);
                return true;
            } return false; },
            handleDrop: (_view, event, _slice, moved) => { if (moved)
                return false; const images = Array.from(event.dataTransfer?.files ?? []).filter(file => file.type.startsWith('image/')); if (images.length) {
                event.preventDefault();
                void uploadImages(images);
                return true;
            } return false; },
            transformPastedHTML: html => { const parsed = new DOMParser().parseFromString(html, 'text/html'); for (const node of parsed.querySelectorAll('img,script,style,iframe,object'))
                node.remove(); for (const mark of parsed.querySelectorAll('[data-note-id]'))
                mark.removeAttribute('data-note-id'); for (const node of parsed.querySelectorAll<HTMLElement>('[style]')) {
                if (node.style.fontFamily && !fonts.includes(node.style.fontFamily as typeof fonts[number]))
                    node.style.removeProperty('font-family');
                if (node.style.fontSize && !fontSizes.some(size => node.style.fontSize === `${size}px`))
                    node.style.removeProperty('font-size');
                for (const key of ['color', 'background-color']) {
                    const color = node.style.getPropertyValue(key);
                    if (color && !/^#[a-f\d]{3,8}$|^rgba?\([\d.,%\s]+\)$/i.test(color))
                        node.style.removeProperty(key);
                }
            } return parsed.body.innerHTML; },
        }, onUpdate: ({ editor }) => { const current = session.getSnapshot(); if (!current.ready)
            return; try {
            const value = JSON.parse(current.text);
            session.edit(notePayload({ title: value.title, doc: editor.getJSON() as NoteNode }));
        }
        catch {
            setNotice('The recovered draft could not be parsed. Export it before reloading.');
        } },
    }, [session, extensions]);
    let value: {
        title: string;
        doc: NoteNode;
    } = { title: '', doc: emptyNote() }, parseError = '';
    if (state.ready)
        try {
            value = JSON.parse(state.text);
            if (typeof value.title !== 'string' || !value.doc)
                throw new Error();
            validateNoteDoc(value.doc);
        }
        catch {
            value = { title: '', doc: emptyNote() };
            parseError = 'The recovered note draft is invalid. Export it before reloading.';
        }
    useEffect(() => { if (editor && state.ready && !parseError && !editor.state.doc.eq(editor.schema.nodeFromJSON(value.doc)))
        editor.commands.setContent(value.doc, { emitUpdate: false }); }, [editor, state.text, state.ready, parseError]);
    useEffect(() => { editor?.setEditable(state.ready && !busy && !parseError); }, [editor, state.ready, busy, parseError]);
    useEffect(() => { if (!value.title.trim() || !state.dirty || state.saving || state.conflict || state.error || parseError || busy)
        return; const timer = setTimeout(() => void session.save(), 800); return () => clearTimeout(timer); }, [session, state.text, state.dirty, state.saving, state.conflict, state.error, busy, parseError]);
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    async function copySnippet(id: string) {
        try {
            await navigator.clipboard.writeText(id);
            setNotice('Snippet ID copied.');
        } catch {
            setNotice('Select the snippet ID and copy it manually.');
        }
    }
    function exportDraft() { const blob = new Blob([state.text], { type: 'application/json' }), url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = `${value.title || 'note'}-draft.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
    async function uploadImages(files: File[]) {
        if (!editor || busy)
            return;
        setBusy(true);
        setNotice('Uploading images…');
        try {
            for (const file of files) {
                const asset = await notesApi.upload(workspaceId, noteId, file.name, await imageBase64(file));
                if (!mounted.current || editor.isDestroyed)
                    return;
                editor.chain().focus().insertContent({ type: 'image', attrs: { src: `note-asset:${asset.id}`, alt: file.name, title: file.name, width: 320 } }).run();
            }
            setNotice('Image inserted. Click it to view full size.');
        }
        catch (error) {
            if (mounted.current)
                setNotice(error instanceof Error ? error.message : String(error));
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    }
    async function reference() {
        if (!editor || editor.state.selection.empty || busy)
            return;
        const { from, to } = editor.state.selection, text = editor.state.doc.textBetween(from, to, '\n'), before = editor.state.doc;
        setBusy(true);
        setNotice('Saving selection…');
        try {
            if (session.getSnapshot().saving)
                await new Promise<void>((resolve, reject) => { const timeout = setTimeout(() => { unsubscribe(); reject(new Error('The note is still saving. Please try again.')); }, 20000); const unsubscribe = session.subscribe(() => { if (!session.getSnapshot().saving) {
                    clearTimeout(timeout);
                    unsubscribe();
                    resolve();
                } }); });
            await session.save();
            const current = session.getSnapshot();
            if (current.dirty || current.saving || current.conflict || current.error)
                throw new Error('Save or resolve the note conflict before creating a snippet.');
            const result = await notesApi.reference(workspaceId, noteId, Number(current.revision), text);
            await session.refresh();
            if (!mounted.current || editor.isDestroyed)
                return;
            if (session.getSnapshot().revision === String(result.note.revision) && !session.getSnapshot().dirty && editor.state.doc.eq(before))
                editor.chain().setTextSelection({ from, to }).setMark('noteReference', { id: result.snippet.id }).run();
            setShowRefs(true);
            setNotice(`Snippet created: ${result.snippet.id}`);
            try {
                await navigator.clipboard.writeText(result.snippet.id);
                setNotice(`Copied snippet ID: ${result.snippet.id}`);
            }
            catch {
                setNotice(`Snippet created. Copy its ID from the References panel.`);
            }
        }
        catch (error) {
            if (mounted.current)
                setNotice(error instanceof Error ? error.message : String(error));
        }
        finally {
            if (mounted.current)
                setBusy(false);
        }
    }
    async function clipboard(kind: 'cut' | 'copy' | 'paste') {
        if (!editor || busy)
            return;
        setNotice('');
        try {
            if (kind === 'paste') {
                if (!navigator.clipboard.read)
                    throw new Error('Use Ctrl+V / ⌘V to paste in this browser.');
                const items = await navigator.clipboard.read();
                for (const item of items) {
                    const imageType = item.types.find(type => type.startsWith('image/'));
                    if (imageType) {
                        await uploadImages([new File([await item.getType(imageType)], 'Pasted image', { type: imageType })]);
                        continue;
                    }
                    const type = item.types.includes('text/html') ? 'text/html' : item.types.includes('text/plain') ? 'text/plain' : null;
                    if (type) {
                        const text = await (await item.getType(type)).text();
                        if (type === 'text/html')
                            editor.view.pasteHTML(text);
                        else
                            editor.view.pasteText(text);
                    }
                }
                return;
            }
            const { from, to } = editor.state.selection;
            if (from === to)
                throw new Error('Select text to copy or cut.');
            const before = editor.state.doc, plain = before.textBetween(from, to, '\n');
            const wrapper = document.createElement('div');
            wrapper.append(DOMSerializer.fromSchema(editor.schema).serializeFragment(editor.state.selection.content().content));
            if (navigator.clipboard.write && typeof ClipboardItem !== 'undefined')
                await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([plain], { type: 'text/plain' }), 'text/html': new Blob([wrapper.innerHTML], { type: 'text/html' }) })]);
            else
                await navigator.clipboard.writeText(plain);
            if (kind === 'cut') {
                if (!editor.state.doc.eq(before))
                    throw new Error('Copied. The note changed before cutting; the selection was kept.');
                editor.chain().focus().deleteRange({ from, to }).run();
            }
            setNotice(kind === 'cut' ? 'Selection cut.' : 'Selection copied.');
        }
        catch (error) {
            setNotice(`${error instanceof Error ? error.message : String(error)} Keyboard shortcuts Ctrl/⌘+X, C and V are also available.`);
        }
    }
    if (!editor)
        return <p className="saved-window-placeholder">Loading note editor…</p>;
    return <div className="note-app" onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void session.save();
    } }}>
  <div className="note-heading"><input aria-label="Note title" placeholder="Note title" maxLength={200} value={value.title} disabled={!state.ready || busy || !!parseError} onChange={e => session.edit(notePayload({ ...value, title: e.target.value }))}/><span className={`note-save-state ${state.dirty ? 'dirty' : ''}`} role="status">{state.saving ? 'Saving…' : state.conflict ? 'Conflict' : state.dirty ? 'Unsaved' : 'Saved'}</span><button disabled={!state.ready || !state.dirty || state.saving || !!state.conflict || busy} onClick={() => void session.save()}>Save</button><button title="Snippet references" aria-pressed={showRefs} onClick={() => setShowRefs(v => !v)}>IDs {note?.snippets.length ?? 0}</button></div>
  <NoteToolbar editor={editor} disabled={busy || !state.ready || !!parseError} onImage={() => fileInput.current?.click()} onReference={() => void reference()} onClipboard={kind => void clipboard(kind)}/>
  <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden onChange={e => { void uploadImages(Array.from(e.target.files ?? [])); e.target.value = ''; }}/>
  {state.conflict && <div className="note-conflict" role="alert"><strong>This note changed in another view or by AI.</strong><p>Your edits are preserved. Export your draft before replacing either version.</p><button onClick={exportDraft}>Export draft</button><button onClick={() => { if (window.confirm('Discard your local edits and load the saved note?'))
        session.resolveConflict(false); }}>Use saved note</button><button onClick={() => { if (window.confirm('Replace the saved note with your local edits? This can replace AI or other-user changes.')) {
        session.resolveConflict(true);
        void session.save();
    } }}>Keep my version</button></div>}
  {(state.error || state.recoveryError || parseError) && <div className="note-error" role="alert">{state.error || state.recoveryError || parseError}<button onClick={exportDraft}>Export draft</button><button onClick={() => void (state.ready ? session.refresh() : session.load())}>Retry</button></div>}
  {notice && <div className="note-notice" role="status"><span>{notice}</span><button aria-label="Dismiss note message" onClick={() => setNotice('')}>×</button></div>}
  <div className="note-body"><div className="note-scroll"><EditorContent editor={editor}/></div>{showRefs && <aside className="note-references" aria-label="Note snippets"><h3>Snippet references</h3><p>Select text, then choose Create note ID. Each ID keeps that exact passage for AI.</p>{note?.snippets.map(snippet => <div className="note-reference-card" key={snippet.id}><blockquote>{snippet.text}</blockquote><input readOnly aria-label="Snippet ID" value={snippet.id} onFocus={e => e.target.select()}/><small>Snapshot · revision {snippet.revision}</small><button onClick={() => void copySnippet(snippet.id)}>Copy ID</button></div>)}{!note?.snippets.length && <p>No snippets yet.</p>}</aside>}</div>
  <footer className="note-footer"><span>{busy ? 'Working…' : state.ready ? `${noteText(value.doc).trim().split(/\s+/).filter(Boolean).length} words · ${noteText(value.doc).length} characters` : 'Opening…'}</span><span>Autosave · {state.revision ? `revision ${state.revision}` : 'connecting'}</span></footer>
  {preview && <ImagePreview workspaceId={workspaceId} noteId={noteId} asset={preview} onClose={() => setPreview('')}/>}
 </div>;
}
