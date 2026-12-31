export interface NoteNode {
    type: string;
    text?: string;
    attrs?: Record<string, unknown>;
    marks?: {
        type: string;
        attrs?: Record<string, unknown>;
    }[];
    content?: NoteNode[];
}
export interface NoteSnippet {
    id: string;
    text: string;
    revision: number;
    createdAt: string;
    before: string;
    after: string;
}
export interface NoteRecord {
    version: 1;
    id: string;
    workspaceId: string;
    /** The `.vnote` file on the workspace's host. */
    path?: string;
    title: string;
    revision: number;
    createdAt: string;
    updatedAt: string;
    doc: NoteNode;
    snippets: NoteSnippet[];
}
export interface NoteSummary {
    id: string;
    title: string;
    /** The `.vnote` file on the workspace's host. */
    path?: string;
    revision: number;
    updatedAt: string;
    preview: string;
    snippetCount: number;
}
export interface NoteImage {
    id: string;
    mime: string;
    data: string;
    name: string;
    size: number;
}
export const fonts = ['Inter, sans-serif', 'Arial', 'Georgia', 'Times New Roman', 'monospace'] as const;
export const fontSizes = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48] as const;
export const emptyNote = (): NoteNode => ({ type: 'doc', content: [{ type: 'paragraph' }] });
export function noteResourceId(value: unknown): string { if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value))
    throw new Error('Invalid note resource ID.'); return value; }
export function noteTitle(value: unknown): string { if (typeof value !== 'string' || !value.trim() || value.length > 200)
    throw new Error('Give this note a title of 1–200 characters.'); return value.trim(); }
const block = new Set(['paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'codeBlock', 'horizontalRule', 'table', 'image']);
const color = (value: unknown) => typeof value === 'string' && (/^#[a-f\d]{3,8}$/i.test(value) || /^rgba?\([\d.,%\s]+\)$/.test(value));
/** Validate the persisted rich-text format independently of the editor implementation. */
export function validateNoteDoc(value: unknown): NoteNode {
    if (!value || typeof value !== 'object' || new TextEncoder().encode(JSON.stringify(value)).length > 1024 * 1024)
        throw new Error('Notes are limited to 1 MiB of text and formatting.');
    let count = 0;
    function visit(input: unknown, parent: string, depth: number): NoteNode {
        if (!input || typeof input !== 'object' || Array.isArray(input) || ++count > 20000 || depth > 40)
            throw new Error('Invalid or overly complex note.');
        const n = input as NoteNode;
        const allowed = parent === '' ? n.type === 'doc' : ['doc', 'blockquote', 'tableCell', 'tableHeader', 'listItem'].includes(parent) ? block.has(n.type) : ['paragraph', 'heading'].includes(parent) ? ['text', 'hardBreak'].includes(n.type) : parent === 'codeBlock' ? n.type === 'text' : ['bulletList', 'orderedList'].includes(parent) ? n.type === 'listItem' : parent === 'table' ? n.type === 'tableRow' : parent === 'tableRow' ? ['tableCell', 'tableHeader'].includes(n.type) : false;
        if (!allowed)
            throw new Error(`Unsupported note structure: ${String(n.type)}`);
        if (n.type === 'text' && (typeof n.text !== 'string' || !n.text.length))
            throw new Error('Invalid note text.');
        if (n.type !== 'text' && n.text !== undefined)
            throw new Error('Unexpected note text.');
        const attrs: Record<string, unknown> = {};
        if (n.attrs !== undefined && (!n.attrs || typeof n.attrs !== 'object' || Array.isArray(n.attrs)))
            throw new Error('Invalid note attributes.');
        for (const [k, v] of Object.entries(n.attrs ?? {})) {
            if (v === null)
                continue;
            const ok = (k === 'textAlign' && ['paragraph', 'heading'].includes(n.type) && ['left', 'center', 'right', 'justify'].includes(String(v)))
                || (k === 'level' && n.type === 'heading' && [1, 2, 3].includes(v as number))
                || (k === 'start' && n.type === 'orderedList' && Number.isInteger(v) && Number(v) > 0 && Number(v) <= 100000)
                || (k === 'type' && n.type === 'orderedList' && ['1', 'a', 'A', 'i', 'I'].includes(String(v)))
                || (k === 'language' && n.type === 'codeBlock' && typeof v === 'string' && /^[\w+-]{0,30}$/.test(v))
                || (n.type === 'image' && ((k === 'src' && typeof v === 'string' && /^note-asset:[a-zA-Z0-9_-]{1,100}$/.test(v)) || (['alt', 'title'].includes(k) && typeof v === 'string' && v.length <= 500) || (k === 'width' && [160, 240, 320, 480, 640].includes(Number(v)))))
                || (['tableCell', 'tableHeader'].includes(n.type) && ((['colspan', 'rowspan'].includes(k) && Number.isInteger(v) && Number(v) >= 1 && Number(v) <= 100) || (k === 'colwidth' && Array.isArray(v) && v.length <= 100 && v.every(w => Number.isInteger(w) && w >= 0 && w <= 2000))));
            if (!ok)
                throw new Error(`Unsupported note attribute: ${k}`);
            attrs[k] = v;
        }
        if (n.type === 'image' && !attrs.src)
            throw new Error('Images must be uploaded to this note.');
        if (n.marks !== undefined && !Array.isArray(n.marks))
            throw new Error('Invalid note formatting.');
        if (n.marks?.length && (!['text', 'hardBreak'].includes(n.type) || parent === 'codeBlock'))
            throw new Error('Formatting is not allowed on this note node.');
        const marks = (n.marks ?? []).map(mark => {
            if (!mark || !['bold', 'italic', 'strike', 'underline', 'code', 'textStyle', 'highlight', 'link', 'noteReference'].includes(mark.type))
                throw new Error('Unsupported note formatting.');
            const a: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(mark.attrs ?? {})) {
                if (v === null)
                    continue;
                const ok = (mark.type === 'textStyle' && ((k === 'fontFamily' && fonts.includes(v as typeof fonts[number])) || (k === 'fontSize' && fontSizes.some(s => v === `${s}px`)) || (k === 'color' && color(v))))
                    || (mark.type === 'highlight' && k === 'color' && color(v))
                    || (mark.type === 'noteReference' && k === 'id' && typeof v === 'string' && /^note:[\w-]+:[\w-]+:[\w-]+$/.test(v))
                    || (mark.type === 'link' && ((k === 'href' && typeof v === 'string' && /^(https?:\/\/|mailto:)/i.test(v) && !/[\x00-\x20]/.test(v)) || (k === 'target' && v === '_blank') || (k === 'rel' && v === 'noopener noreferrer nofollow') || (k === 'class' && v === '')));
                if (!ok)
                    throw new Error(`Unsupported note formatting attribute: ${k}`);
                a[k] = v;
            }
            if (mark.type === 'link') {
                a.target = '_blank';
                a.rel = 'noopener noreferrer nofollow';
            }
            return { type: mark.type, ...(Object.keys(a).length ? { attrs: a } : {}) };
        });
        if (n.content !== undefined && !Array.isArray(n.content))
            throw new Error('Invalid note content.');
        const content = n.content?.map(child => visit(child, n.type, depth + 1));
        if (n.type === 'listItem' && content?.[0]?.type !== 'paragraph')
            throw new Error('List items must start with a paragraph.');
        if (['doc', 'blockquote', 'listItem', 'bulletList', 'orderedList', 'table', 'tableRow', 'tableCell', 'tableHeader'].includes(n.type) && !content?.length)
            throw new Error('Empty note structure.');
        return { type: n.type, ...(n.text !== undefined ? { text: n.text } : {}), ...(Object.keys(attrs).length ? { attrs } : {}), ...(marks.length ? { marks } : {}), ...(content ? { content } : {}) };
    }
    return visit(value, '', 0);
}
export function noteText(doc: NoteNode): string {
    if (doc.type === 'text')
        return doc.text ?? '';
    if (doc.type === 'hardBreak')
        return '\n';
    if (doc.type === 'image')
        return `[Image: ${doc.attrs?.alt || 'attachment'}]`;
    return (doc.content ?? []).map(noteText).join(['paragraph', 'heading', 'codeBlock'].includes(doc.type) ? '' : '\n');
}
export function plainNote(text: unknown): NoteNode {
    if (typeof text !== 'string' || text.length > 500000)
        throw new Error('Invalid note text or text exceeds 500,000 characters.');
    return { type: 'doc', content: text.split(/\r?\n/).map(line => ({ type: 'paragraph', ...(line ? { content: [{ type: 'text', text: line }] } : {}) })) };
}
export function noteAssets(doc: NoteNode): string[] { return [...new Set([...(doc.type === 'image' ? [String(doc.attrs?.src).slice(11)] : []), ...(doc.content ?? []).flatMap(noteAssets)])]; }
export function noteSummary(note: NoteRecord): NoteSummary { return { id: note.id, title: note.title, ...(note.path ? { path: note.path } : {}), revision: note.revision, updatedAt: note.updatedAt, preview: noteText(note.doc).replace(/\s+/g, ' ').slice(0, 180), snippetCount: note.snippets.length }; }
export function snippetId(workspace: string, note: string, snippet: string) { return `note:${noteResourceId(workspace)}:${noteResourceId(note)}:${noteResourceId(snippet)}`; }
export function parseSnippetId(value: unknown) { if (typeof value !== 'string')
    throw new Error('Invalid snippet ID.'); const parts = value.split(':'); if (parts.length !== 4 || parts[0] !== 'note')
    throw new Error('Invalid snippet ID.'); return { workspaceId: noteResourceId(parts[1]), noteId: noteResourceId(parts[2]), snippetId: noteResourceId(parts[3]) }; }
export function searchNote(note: NoteRecord, query: string): string | null { const text = noteText(note.doc), at = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase()); if (at < 0 && !note.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    return null; return text.slice(Math.max(0, at - 70), Math.max(0, at - 70) + 260); }

/** Notes are `.vnote` files: one JSON document that holds the text, snippets and images, and can live anywhere in a workspace. */
export const NOTE_EXTENSION = '.vnote';
export const NOTE_MIME = 'application/vnd.viffr.note+json';
/** A note file may hold up to this many bytes, images included. */
export const MAX_NOTE_FILE = 32 * 1024 * 1024;
export const MAX_NOTE_IMAGE = 8 * 1024 * 1024;
export const MAX_NOTE_IMAGES = 100;
export type NoteFileImage = Omit<NoteImage, 'id'>;
export interface NoteFile {
    format: 'viffr-note';
    version: 1;
    /** Stable across renames and moves; windows and snippet IDs refer to it. */
    id: string;
    title: string;
    revision: number;
    createdAt: string;
    updatedAt: string;
    doc: NoteNode;
    snippets: NoteSnippet[];
    images: Record<string, NoteFileImage>;
}
const imageMimes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
/** Validates a parsed `.vnote` file. Snippet IDs keep the workspace they were made in, so a copied note still parses. */
export function parseNoteFile(value: unknown): NoteFile {
    const note = value as NoteFile;
    if (!note || typeof note !== 'object' || note.format !== 'viffr-note' || note.version !== 1)
        throw new Error('This is not a Viffr note, or it was made by a newer version.');
    noteResourceId(note.id);
    if (!Number.isSafeInteger(note.revision) || note.revision < 1 || !Number.isFinite(Date.parse(note.createdAt)) || !Number.isFinite(Date.parse(note.updatedAt)))
        throw new Error('The note’s revision or dates are invalid.');
    if (!Array.isArray(note.snippets) || note.snippets.length > 500 || !note.images || typeof note.images !== 'object' || Array.isArray(note.images))
        throw new Error('The note’s snippets or images are invalid.');
    const snippets = note.snippets.map(snippet => {
        parseSnippetId(snippet?.id);
        if (typeof snippet.text !== 'string' || !Number.isSafeInteger(snippet.revision) || typeof snippet.before !== 'string' || typeof snippet.after !== 'string' || typeof snippet.createdAt !== 'string')
            throw new Error('A snippet in the note is invalid.');
        return { id: snippet.id, text: snippet.text, revision: snippet.revision, createdAt: snippet.createdAt, before: snippet.before, after: snippet.after };
    });
    const images: Record<string, NoteFileImage> = {};
    const entries = Object.entries(note.images);
    if (entries.length > MAX_NOTE_IMAGES)
        throw new Error('The note has too many images.');
    for (const [id, image] of entries) {
        noteResourceId(id);
        if (!image || !imageMimes.includes(image.mime) || typeof image.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(image.data) || typeof image.name !== 'string' || !Number.isSafeInteger(image.size))
            throw new Error('An image in the note is invalid.');
        images[id] = { mime: image.mime, data: image.data, name: image.name.slice(0, 200), size: image.size };
    }
    const doc = validateNoteDoc(note.doc);
    for (const asset of noteAssets(doc))
        if (!images[asset])
            throw new Error('The note refers to an image it doesn’t contain.');
    return { format: 'viffr-note', version: 1, id: note.id, title: noteTitle(note.title), revision: note.revision, createdAt: note.createdAt, updatedAt: note.updatedAt, doc, snippets, images };
}
const reservedNames = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
/** A portable file name for a new note: characters Windows, macOS and Linux all accept, without a reserved device name. */
export function noteFileName(title: string, copy = 1): string {
    let base = title.replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '-').replace(/[\s.]+$/, '').replace(/^\s+/, '');
    while (new TextEncoder().encode(base).length > 120)
        base = base.slice(0, -1);
    if (!base || reservedNames.test(base))
        base = `${base || 'Untitled'} note`;
    return `${base}${copy > 1 ? ` ${copy}` : ''}${NOTE_EXTENSION}`;
}
export const isNoteFile = (name: string) => name.toLowerCase().endsWith(NOTE_EXTENSION) && name.length > NOTE_EXTENSION.length;
