import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { EntryRecord } from '../../../../packages/viffs/index.ts';
import { viffApi } from './api.ts';
import { documentKind, entryImagePath, HTML_SANDBOX, imageDataUrl, isImage, sandboxedHtml } from './documents.ts';
import type { EntryTarget } from './documents.ts';
import { message, useDirty } from './ViffEntryEdit.tsx';

const ViffDocument = lazy(() => import('./ViffDocument.tsx'));
interface Loaded { text: string; revision?: string; binary?: boolean; dataUrl?: string | null }

/**
 * The right side of the Viff editor: one description or file, viewed or edited, and nothing else. Saving is against the
 * revision editing began from, so a change made meanwhile by a person or an AI is refused rather than overwritten.
 */
export function ViffPane({ workspaceId, path, entry, target, startEditing, onDirty, onChanged, onOpenFile }: { workspaceId: string; path: string; entry: EntryRecord; target: EntryTarget; startEditing: boolean; onDirty: (dirty: boolean) => void; onChanged: () => void; onOpenFile: (path: string) => void }) {
  const file = target.kind === 'file' ? target.relative : null, item = file === null ? undefined : entry.data.find(candidate => candidate.relative === file);
  const kind = file === null ? 'markdown' : documentKind(file), title = file ?? 'Description';
  const [loaded, setLoaded] = useState<Loaded | null>(() => file === null ? { text: entry.description?.text ?? '', revision: entry.description?.revision } : null);
  const [error, setError] = useState(''), [draft, setDraft] = useState<string | null>(startEditing ? '' : null), [base, setBase] = useState<string | undefined>(), [saving, setSaving] = useState(false), [saveError, setSaveError] = useState('');
  const original = useRef(''), editing = draft !== null;
  useDirty(editing && draft !== original.current, onDirty);

  // Follows the entry as it changes, but never replaces what's open for editing.
  const descriptionRevision = entry.description?.revision, descriptionText = entry.description?.text;
  useEffect(() => { if (file === null) setLoaded(current => current?.revision === descriptionRevision ? current : { text: descriptionText ?? '', revision: descriptionRevision }); }, [file, descriptionRevision, descriptionText]);
  useEffect(() => {
    if (file === null) return;
    let active = true;
    viffApi.readFile(workspaceId, path, entry.name, file).then(result => {
      if (!active) return;
      setError('');
      setLoaded(current => current?.revision === result.revision ? current : { text: result.encoding === 'utf8' ? result.content : '', revision: result.revision, binary: result.encoding !== 'utf8', dataUrl: imageDataUrl(result) });
    }, failure => { if (active) setError(message(failure)); });
    return () => { active = false; };
  }, [workspaceId, path, entry.name, file, item?.modifiedAt]);
  // A new text file, or a new entry's empty description, opens ready to type in.
  useEffect(() => { if (startEditing && loaded && draft === '' && !original.current) { setDraft(loaded.text); original.current = loaded.text; setBase(loaded.revision); } }, [startEditing, loaded]); // eslint-disable-line

  const loadImage = useCallback(async (source: string) => {
    const relative = entryImagePath(file ?? '', source);
    return relative ? imageDataUrl(await viffApi.readFile(workspaceId, path, entry.name, relative)) : null;
  }, [workspaceId, path, entry.name, file]);
  const edit = () => { if (!loaded) return; original.current = loaded.text; setBase(loaded.revision); setSaveError(''); setDraft(loaded.text); };
  const cancel = () => { if (draft === original.current || window.confirm('Discard your unsaved changes?')) { setSaveError(''); setDraft(null); } };
  const save = async () => {
    if (draft === null || saving) return;
    setSaving(true); setSaveError('');
    try {
      let revision: string | undefined;
      if (file === null) { const text = draft.trim() ? draft : ''; revision = (await viffApi.describe(workspaceId, path, entry.name, text, base)).description?.revision; setLoaded({ text, revision }); }
      else { revision = (await viffApi.writeFile(workspaceId, path, entry.name, { path: file, encoding: 'utf8', content: draft }, base)).revision; setLoaded({ text: draft, revision, dataUrl: imageDataUrl({ relative: file, encoding: 'utf8', content: draft }) }); }
      original.current = draft; setDraft(null); onChanged();
    } catch (failure) { setSaveError(/changed/i.test(message(failure)) ? 'This changed while you were editing, so nothing was saved. Copy your text, cancel, and edit the new version.' : message(failure)); }
    finally { setSaving(false); }
  };

  const open = item ? () => onOpenFile(item.path) : undefined, editable = loaded && !loaded.binary;
  return <div className={`viff-pane${kind === 'html' && !editing ? ' fill' : ''}`}>
    <div className="viff-pane-bar"><strong title={title}>{title}</strong><span className="spacer"/>
      {editing ? <>{saveError ? null : draft !== original.current && <small>Unsaved</small>}<button className="viff-small" disabled={saving} onClick={cancel}>Cancel</button><button className="viff-small primary" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button></>
        : <>{editable && <button className="viff-small" onClick={edit}>Edit</button>}{open && <button className="viff-small" onClick={open} title="Open in the app chosen for this file type">Open in app</button>}</>}
    </div>
    {saveError && <p className="viff-error" role="alert">{saveError}</p>}
    {editing ? <textarea className="viff-pane-editor" autoFocus spellCheck={false} aria-label={`Edit ${title}`} value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void save(); } }} placeholder={kind === 'markdown' ? 'Write in Markdown…' : undefined}/>
      : error ? <div className="viff-pane-body"><p className="viff-error" role="alert">{error}</p></div>
      : !loaded ? <div className="viff-pane-body"><p className="viff-empty">Loading…</p></div>
      : file !== null && isImage(file) && loaded.dataUrl ? <div className="viff-pane-body viff-pane-image"><img src={loaded.dataUrl} alt={file}/></div>
      : loaded.binary ? <div className="viff-pane-body"><p className="viff-empty">This file isn’t text, so it can’t be shown here. Use Open in app.</p></div>
      : kind === 'html' ? <><iframe className="viff-html-frame" title={title} sandbox={HTML_SANDBOX} referrerPolicy="no-referrer" srcDoc={sandboxedHtml(loaded.text)}/><p className="viff-sandbox-note">Sandboxed page: it can’t access Viffr or your files, and its network requests are blocked.</p></>
      : kind === 'markdown' ? <div className="viff-pane-body">{loaded.text.trim() ? <Suspense fallback={<p className="viff-empty">Loading…</p>}><ViffDocument text={loaded.text} loadImage={loadImage}/></Suspense> : <p className="viff-empty">{file === null ? 'No description yet.' : 'This file is empty.'} Use Edit to write it.</p>}</div>
      : <div className="viff-pane-body">{loaded.text ? <pre className="viff-source">{loaded.text}</pre> : <p className="viff-empty">This file is empty. Use Edit to write it.</p>}</div>}
  </div>;
}
