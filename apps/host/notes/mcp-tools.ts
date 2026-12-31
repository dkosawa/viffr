import { noteResourceId, parseSnippetId, noteText } from '../../../packages/notes/index.ts';
import type { NoteRecord } from '../../../packages/notes/index.ts';
const string = { type: 'string' };
const workspace = { workspaceId: { ...string, description: 'Workspace ID shown in Notes settings.' } };
const id = { ...workspace, noteId: { ...string, description: 'Note ID returned by notes_list/search/create.' } };
const schema = (properties: Record<string, unknown>, required: string[]) => ({ type: 'object' as const, properties, required, additionalProperties: false });
export const noteMcpTools = [
    { name: 'notes_list', description: 'List notes in a workspace. Notes are .vnote files anywhere in the workspace folder; each result includes its file path.', inputSchema: schema(workspace, ['workspaceId']), annotations: { readOnlyHint: true } },
    { name: 'notes_search', description: 'Search workspace note titles and text; returns matching excerpts and note IDs.', inputSchema: schema({ ...workspace, query: string }, ['workspaceId', 'query']), annotations: { readOnlyHint: true } },
    { name: 'notes_read', description: 'Read a note, revision and snippet IDs. Include the structured document before editing formatting.', inputSchema: schema({ ...id, includeDocument: { type: 'boolean' } }, ['workspaceId', 'noteId']), annotations: { readOnlyHint: true } },
    { name: 'notes_create', description: 'Create a workspace note from a title and plain text, as a .vnote file at the workspace root.', inputSchema: schema({ ...workspace, title: string, text: string }, ['workspaceId', 'title', 'text']), annotations: { readOnlyHint: false, destructiveHint: false } },
    { name: 'notes_append', description: 'Append paragraphs without replacing existing content. Optional revision checks support coordinated edits.', inputSchema: schema({ ...id, text: string, revision: { type: 'integer', minimum: 1 } }, ['workspaceId', 'noteId', 'text']), annotations: { readOnlyHint: false, destructiveHint: false } },
    { name: 'notes_update', description: 'Replace a note title/document with a revision check. Read includeDocument first; preserve image and snippet references.', inputSchema: schema({ ...id, title: string, revision: { type: 'integer', minimum: 1 }, doc: { type: 'object', additionalProperties: true } }, ['workspaceId', 'noteId', 'title', 'revision', 'doc']), annotations: { readOnlyHint: false, destructiveHint: true } },
    { name: 'notes_create_snippet', description: 'Capture an exact saved passage as an immutable snippet ID. The text must occur in the current note.', inputSchema: schema({ ...id, text: string, revision: { type: 'integer', minimum: 1 } }, ['workspaceId', 'noteId', 'text', 'revision']), annotations: { readOnlyHint: false, destructiveHint: false } },
    { name: 'notes_get_snippet', description: 'Resolve a full note:workspace:note:snippet ID directly to its original text, source title and revision. The ID is a reference, not an access token.', inputSchema: schema({ snippetId: string }, ['snippetId']), annotations: { readOnlyHint: true } },
];
export type NoteApiCall = (workspace: string, action: string, input?: unknown, query?: Record<string, string>) => Promise<unknown>;
export async function executeNoteTool(name: string, args: Record<string, unknown>, call: NoteApiCall, scope?: string) {
    const definition = noteMcpTools.find(tool => tool.name === name);
    if (!definition)
        throw new Error('Unknown notes tool.');
    for (const required of definition.inputSchema.required)
        if (!(required in args))
            throw new Error(`Missing argument: ${required}`);
    const workspaceId = name === 'notes_get_snippet' ? parseSnippetId(args.snippetId).workspaceId : noteResourceId(args.workspaceId);
    if (scope && workspaceId !== scope)
        throw new Error('This MCP connection is scoped to a different workspace.');
    const noteId = args.noteId === undefined ? undefined : noteResourceId(args.noteId);
    switch (name) {
        case 'notes_list': return call(workspaceId, 'list');
        case 'notes_search':
            if (typeof args.query !== 'string')
                throw new Error('Invalid query.');
            return call(workspaceId, 'search', undefined, { query: args.query });
        case 'notes_read': {
            const note = await call(workspaceId, 'read', undefined, { id: noteId! }) as NoteRecord;
            return { id: note.id, workspaceId, title: note.title, revision: note.revision, text: noteText(note.doc), snippets: note.snippets, ...(args.includeDocument ? { doc: note.doc } : {}) };
        }
        case 'notes_create': return call(workspaceId, 'create', { title: args.title, text: args.text });
        case 'notes_append': return call(workspaceId, 'append', { id: noteId, text: args.text, revision: args.revision });
        case 'notes_update': return call(workspaceId, 'update', { id: noteId, title: args.title, doc: args.doc, revision: args.revision });
        case 'notes_create_snippet': return call(workspaceId, 'reference', { id: noteId, text: args.text, revision: args.revision });
        case 'notes_get_snippet': return call(workspaceId, 'snippet', undefined, { id: String(args.snippetId) });
    }
}
