import type { FileAccess, FileDescriptor } from '../../../../packages/contracts/index.ts';
import type { NoteRecord, NoteNode } from '../../../../packages/notes/index.ts';
import { notesApi } from './api.ts';
export const notePayload = (note: {
    title: string;
    doc: NoteNode;
}) => JSON.stringify({ title: note.title, doc: note.doc });
export function noteDescriptor(workspaceId: string, id: string, title = 'Note', revision = 0): FileDescriptor { return { id: `note:${workspaceId}:${id}`, path: `note:${workspaceId}:${id}`, name: title, mime: 'application/json', kind: 'text', revision: String(revision), size: 0, writable: true }; }
export function noteAccess(workspaceId: string, id: string, onRead: (note: NoteRecord) => void): FileAccess {
    return { persistence: 'disk', read: async (_id, signal) => { const note = await notesApi.read(workspaceId, id, signal); if (!signal?.aborted)
            onRead(note); return { file: noteDescriptor(workspaceId, id, note.title, note.revision), bytes: new TextEncoder().encode(notePayload(note)) }; }, write: async (_id, bytes, revision) => { const value = JSON.parse(new TextDecoder().decode(bytes)) as {
            title: string;
            doc: NoteNode;
        }; const note = await notesApi.save(workspaceId, id, Number(revision), value.title, value.doc); onRead(note); return noteDescriptor(workspaceId, id, note.title, note.revision); } };
}
