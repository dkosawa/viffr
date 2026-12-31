import { lazy, Suspense, useEffect, useState } from 'react';
import type { ViewerProps } from '../extensions/types.ts';
import { notesApi } from './api.ts';
const NoteEditor = lazy(() => import('./NoteEditor.tsx'));

/** Shows a `.vnote` file as a note, where a file opens in a viewer (such as a dashboard preview): `scope` is the workspace. */
export default function NoteFileViewer({ file, scope }: Pick<ViewerProps, 'scope'> & { file: Pick<ViewerProps['file'], 'path' | 'revision'> }) {
  const [noteId, setNoteId] = useState(''), [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setError(''); setNoteId('');
    if (!scope) { setError('Open this note in its workspace.'); return; }
    void notesApi.open(scope, file.path).then(note => { if (active) setNoteId(note.id); }, failure => { if (active) setError(failure instanceof Error ? failure.message : String(failure)); });
    return () => { active = false; };
  }, [scope, file.path, file.revision]);
  if (error) return <p className="saved-window-placeholder" role="alert">{error}</p>;
  if (!noteId) return <p className="saved-window-placeholder">Opening note…</p>;
  return <Suspense fallback={<p className="saved-window-placeholder">Loading note…</p>}><NoteEditor hostId="file" workspaceId={scope!} noteId={noteId}/></Suspense>;
}
