import { lazy } from 'react';
import { defineApp } from '../apps/types.ts';
import type { AppProps } from '../apps/types.ts';
import { FileIcon } from '../files/FileIcon.tsx';
import { fileWindowApp, hostFilePath } from '../files/file-windows.ts';
import { fileServices } from '../files/file-services.tsx';
import type { Files } from '../files/file-services.tsx';
import { CreateNoteDialog } from './CreateNoteDialog.tsx';
import { notesApi } from './api.ts';
import { describeNoteWindow, noteWindowId, noteWindowNoteId } from './note-windows.ts';
const NoteEditor = lazy(() => import('./NoteEditor.tsx'));
const NoteFileViewer = lazy(() => import('./NoteFileViewer.tsx'));

function Content({ context, resourceId }: AppProps<Files> & { resourceId: string }) {
  const noteId = noteWindowNoteId(resourceId), path = hostFilePath(resourceId);
  // A `host-file:` window for a .vnote (from an older layout) shows the note in that file.
  if (noteId === null && path !== null) return <NoteFileViewer scope={context.workspace.id} file={{ path, revision: '' }}/>;
  return <NoteEditor hostId={context.workspace.hostId} workspaceId={context.workspace.id} noteId={noteId!}/>;
}

/** Notes are `.vnote` files; their windows are `note:<id>`, so a note stays open while its file is renamed or moved. */
export const noteApp = defineApp<Files>({
  id: 'note-editor', title: 'Note editor', shortTitle: 'Notes', Icon: () => <FileIcon kind="file" name="note.vnote" size={17}/>, grouped: true, uses: fileServices, opensFiles: true,
  description: 'Rich notes in .vnote files, with images and snippet IDs that AI tools can read and write.',
  LaunchDialog: ({ context, services: files, onClose }) => <CreateNoteDialog onClose={onClose} onCreate={async title => {
    const note = await notesApi.create(context.workspace.id, title);
    context.open(noteWindowId(note.id));
    void files.notes.refresh(); void files.library.refresh();
  }}/>,
  async openFile(path, context) { const note = await notesApi.open(context.workspace.id, path); context.open(noteWindowId(note.id)); },
  windows: {
    owns: (resourceId, rules) => { const path = hostFilePath(resourceId); return noteWindowNoteId(resourceId) !== null || (!fileWindowApp(resourceId) && path !== null && rules.fileApp(path.split(/[\\/]/).at(-1) ?? '') === 'note-editor'); },
    describe: (resourceId, files) => describeNoteWindow(resourceId, files?.notes.notes ?? []), Content,
    history: {
      accepts: resourceId => noteWindowNoteId(resourceId) !== null || hostFilePath(resourceId) !== null,
      async reopen(resourceId, context) {
        const id = noteWindowNoteId(resourceId), path = hostFilePath(resourceId);
        const note = id !== null ? await notesApi.read(context.workspace.id, id)
          : path !== null ? await notesApi.open(context.workspace.id, path) : null;
        if (!note) throw new Error('This note is unavailable.');
        context.open(noteWindowId(note.id));
      },
    },
    initialSize: () => ({ width: 980, height: 640 }),
  },
});
