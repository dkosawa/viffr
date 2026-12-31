import type { NoteRecord, NoteSummary, NoteImage, NoteNode, NoteSnippet } from '../../../../packages/notes/index.ts';
import { workspaceFetch } from '../connections/request.ts';
export async function notesRequest<T>(workspaceId: string, action: string, input?: unknown, query: Record<string, string> = {}, signal?: AbortSignal): Promise<T> {
    const response = await workspaceFetch(workspaceId, `/api/notes/${action}?${new URLSearchParams({ workspaceId, ...query })}`, { method: input === undefined ? 'GET' : 'POST', signal, headers: { 'x-workspace-client': '1', ...(input === undefined ? {} : { 'content-type': 'application/json' }) }, body: input === undefined ? undefined : JSON.stringify(input) });
    const value = await response.json();
    if (!response.ok)
        throw new Error(value.error ?? 'Note request failed.');
    if (input !== undefined)
        window.dispatchEvent(new CustomEvent('workspace-notes-changed', { detail: workspaceId }));
    return value as T;
}
export const notesApi = {
    list: (workspace: string, signal?: AbortSignal) => notesRequest<NoteSummary[]>(workspace, 'list', undefined, {}, signal),
    search: (workspace: string, query: string, signal?: AbortSignal) => notesRequest<(NoteSummary & {
        excerpt: string;
    })[]>(workspace, 'search', undefined, { query }, signal),
    read: (workspace: string, id: string, signal?: AbortSignal) => notesRequest<NoteRecord>(workspace, 'read', undefined, { id }, signal),
    create: (workspace: string, title: string, parent?: string) => notesRequest<NoteRecord>(workspace, 'create', { id: crypto.randomUUID(), title, ...(parent ? { parent } : {}) }),
    /** The note in a `.vnote` file; a copy that shares another note's ID gets a new one. */
    open: (workspace: string, path: string) => notesRequest<NoteRecord>(workspace, 'open', { path }),
    save: (workspace: string, id: string, revision: number, title: string, doc: NoteNode) => notesRequest<NoteRecord>(workspace, 'update', { id, revision, title, doc }),
    remove: (workspace: string, id: string, revision: number) => notesRequest(workspace, 'delete', { id, revision }),
    reference: (workspace: string, id: string, revision: number, text: string) => notesRequest<{
        note: NoteRecord;
        snippet: NoteSnippet;
    }>(workspace, 'reference', { id, revision, text }),
    image: (workspace: string, id: string, asset: string, signal?: AbortSignal) => notesRequest<NoteImage>(workspace, 'image', undefined, { id, asset }, signal),
    upload: (workspace: string, id: string, name: string, data: string) => notesRequest<NoteImage>(workspace, 'upload', { id, name, data }),
};
