import * as fs from 'node:fs/promises';
import { existsSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ensureDirectory } from '../storage.ts';
import { emptyNote, noteResourceId, noteTitle, validateNoteDoc, noteText, plainNote, noteSummary, searchNote, snippetId, parseSnippetId, noteAssets,
    parseNoteFile, noteFileName, isNoteFile, MAX_NOTE_FILE, MAX_NOTE_IMAGE, MAX_NOTE_IMAGES } from '../../../packages/notes/index.ts';
import type { NoteRecord, NoteNode, NoteImage, NoteFile, NoteSummary } from '../../../packages/notes/index.ts';

/** Folders never searched for notes: hidden ones, and dependency or build output that can be very large. */
const SKIPPED = new Set(['node_modules', 'target', 'dist', 'build', '__pycache__', 'venv', 'bower_components']);
const MAX_SCANNED = 100_000, MAX_DEPTH = 16;
const within = (root: string, path: string) => { const distance = relative(root, path); return distance === '' || (!isAbsolute(distance) && distance !== '..' && !distance.startsWith('..' + sep)); };

interface Indexed { mtimeMs: number; size: number; note: NoteFile | null }
/** Parsed notes by path, per workspace, reused while a file's size and modification time are unchanged. */
const caches = new Map<string, Map<string, Indexed>>();
/**
 * Where each note was last found, per workspace: its path and its file's identity (device and inode, or the file ID
 * on Windows). Moving a file keeps its identity and copying makes a new one, so a copy never takes over a note.
 */
interface Known { path: string; file?: string }
const knownNotes = new Map<string, Map<string, Known>>();
const fileIdentity = (stat: { dev: bigint; ino: bigint }) => `${stat.dev}:${stat.ino}`;

/**
 * Workspace notes as `.vnote` files anywhere in the workspace folder. Notes are addressed by the ID inside the file,
 * so renaming or moving a file keeps windows and snippet IDs working. All calls run in the host mutation queue.
 */
export class NoteService {
    readonly workspaceId: string;
    private readonly root: string;
    private readonly legacy: string;
    private readonly migrated: string;
    /** `root` is the workspace folder, or empty when it hasn't been created yet. */
    constructor(dataRoot: string, workspaceId: string, root: string) {
        this.workspaceId = noteResourceId(workspaceId);
        this.root = root ? resolve(root) : '';
        this.legacy = join(dataRoot, 'notes', this.workspaceId);
        this.migrated = join(dataRoot, 'notes-migrated');
    }
    private requireRoot() {
        if (!this.root) throw new Error('Open the workspace file browser first to initialize its folder; notes are saved there.');
        return this.root;
    }
    private known() {
        const known = knownNotes.get(this.workspaceId) ?? new Map<string, Known>();
        knownNotes.set(this.workspaceId, known);
        return known;
    }
    private remember(id: string, path: string, file?: string) {
        const known = this.known(), previous = known.get(id);
        known.set(id, { path, file: file ?? (previous?.path === path ? previous.file : undefined) });
    }
    private record(note: NoteFile, path: string): NoteRecord {
        this.remember(note.id, path);
        return { version: 1, id: note.id, workspaceId: this.workspaceId, path, title: note.title, revision: note.revision, createdAt: note.createdAt, updatedAt: note.updatedAt, doc: note.doc, snippets: note.snippets };
    }
    private async load(path: string): Promise<NoteFile> {
        const stat = await fs.stat(path);
        if (stat.size > MAX_NOTE_FILE) throw new Error(`${basename(path)} is larger than a note can be; it was left unchanged.`);
        try { return parseNoteFile(JSON.parse(await fs.readFile(path, 'utf8'))); }
        catch (error) { throw new Error(`${basename(path)} can’t be read as a note: ${error instanceof Error ? error.message : String(error)} It was left unchanged.`); }
    }
    /** Every readable note file, found by walking the workspace folder without following links. */
    private async scan(): Promise<{ path: string; note: NoteFile }[]> {
        if (!this.root) return [];
        await this.migrate();
        const cache = caches.get(this.workspaceId) ?? new Map<string, Indexed>(), seen = new Set<string>();
        caches.set(this.workspaceId, cache);
        let scanned = 0;
        const found: { path: string; note: NoteFile; born: number; file: string }[] = [];
        const walk = async (directory: string, depth: number): Promise<void> => {
            let entries;
            try { entries = await fs.readdir(directory, { withFileTypes: true }); } catch { return; }
            for (const entry of entries) {
                if (++scanned > MAX_SCANNED) return;
                const path = join(directory, entry.name);
                if (entry.isDirectory()) { if (depth < MAX_DEPTH && !entry.name.startsWith('.') && !SKIPPED.has(entry.name)) await walk(path, depth + 1); continue; }
                if (!entry.isFile() || !isNoteFile(entry.name)) continue;
                seen.add(path);
                try {
                    const stat = await fs.stat(path, { bigint: true }), cached = cache.get(path), mtimeMs = Number(stat.mtimeMs), size = Number(stat.size);
                    let note = cached && cached.mtimeMs === mtimeMs && cached.size === size ? cached.note : undefined;
                    if (note === undefined) { note = await this.load(path).catch(() => null); cache.set(path, { mtimeMs, size, note }); }
                    if (note) found.push({ path, note, born: Number(stat.birthtimeMs) || mtimeMs, file: fileIdentity(stat) });
                } catch { /* Removed while scanning. */ }
            }
        };
        await walk(this.root, 0);
        for (const path of cache.keys()) if (!seen.has(path)) cache.delete(path);
        // A copied file shares its original's ID. The file the note was last seen as keeps it: the same file (even
        // moved or renamed), else the same path, else the oldest. Each copy gets a new ID, making it a second note.
        const known = this.known(), byId = new Map<string, typeof found>();
        for (const item of found) byId.set(item.note.id, [...byId.get(item.note.id) ?? [], item]);
        for (const [id, items] of byId) {
            const last = known.get(id), rank = (item: typeof found[number]) => item.file === last?.file ? 2 : item.path === last?.path ? 1 : 0;
            items.sort((a, b) => rank(b) - rank(a) || a.born - b.born || a.path.localeCompare(b.path));
            known.set(id, { path: items[0]!.path, file: items[0]!.file });
            for (const copy of items.slice(1)) {
                const note: NoteFile = { ...copy.note, id: randomUUID(), revision: copy.note.revision + 1, updatedAt: new Date().toISOString() };
                try { await this.write(copy.path, note); copy.note = note; }
                catch { copy.note = { ...copy.note, id: '' }; }
            }
        }
        for (const id of known.keys()) if (!found.some(item => item.note.id === id)) known.delete(id);
        return found.filter(item => item.note.id).map(({ path, note }) => ({ path, note })).sort((a, b) => a.path.localeCompare(b.path));
    }
    /** The file holding a note. */
    private async locate(id: unknown): Promise<{ path: string; note: NoteFile }> {
        const noteId = noteResourceId(id), match = (await this.scan()).find(item => item.note.id === noteId);
        if (!match) throw new Error('This note’s file was not found in the workspace. It may have been deleted or moved outside the workspace folder.');
        // Read again rather than trust the cache: the file may have changed since the last scan.
        return { path: match.path, note: await this.load(match.path) };
    }
    private async write(path: string, note: NoteFile, create = false) {
        const text = JSON.stringify(note, null, 2);
        if (Buffer.byteLength(text, 'utf8') > MAX_NOTE_FILE) throw new Error('This note and its images exceed the 32 MiB limit for a note file.');
        if (create) await fs.writeFile(path, text, { flag: 'wx' });
        else {
            // Replace atomically, keeping the file's permissions; a reader never sees a partial note.
            const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`), mode = (await fs.stat(path)).mode & 0o777;
            try { await fs.writeFile(temporary, text, { flag: 'wx', mode }); await fs.rename(temporary, path); }
            catch (error) { await fs.rm(temporary, { force: true }); throw error; }
        }
        // Replacing makes a new file, so the note's file identity is recorded after every write.
        this.remember(note.id, path, fileIdentity(await fs.stat(path, { bigint: true })));
    }
    private async save(path: string, note: NoteFile) { await this.write(path, note); return this.record(note, path); }
    async list(): Promise<NoteSummary[]> {
        const seen = new Set<string>();
        return (await this.scan()).filter(({ note }) => !seen.has(note.id) && seen.add(note.id)).map(({ path, note }) => noteSummary(this.record(note, path)))
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    async search(query: unknown) {
        if (typeof query !== 'string' || !query.trim() || query.length > 200) throw new Error('Enter a search query of 1–200 characters.');
        return (await this.scan()).flatMap(({ path, note }) => { const record = this.record(note, path), excerpt = searchNote(record, query.trim()); return excerpt === null ? [] : [{ ...noteSummary(record), excerpt }]; }).slice(0, 100);
    }
    async read(id: unknown) { const { path, note } = await this.locate(id); return this.record(note, path); }
    /** The note in a `.vnote` file, for opening it from the file browser. */
    async open(value: unknown): Promise<NoteRecord> {
        if (typeof value !== 'string' || !isAbsolute(value) || value.includes('\0')) throw new Error('Choose a note file.');
        const root = this.requireRoot(), path = resolve(value);
        if (!within(await fs.realpath(root), await fs.realpath(dirname(path)).then(real => join(real, basename(path))))) throw new Error('Notes must be inside the workspace folder.');
        if (!isNoteFile(basename(path))) throw new Error('Choose a .vnote file.');
        await this.load(path);
        // Scanning gives a copy its own ID first, so the file is read again afterwards.
        await this.scan();
        return this.record(await this.load(path), path);
    }
    /** Creates a note file in `parent` (the workspace folder by default), named after the title. */
    async create(title: unknown, text?: unknown, id: unknown = randomUUID(), parent?: unknown) {
        const root = this.requireRoot(), noteId = noteResourceId(id), name = noteTitle(title);
        const notes = await this.scan();
        if (notes.some(item => item.note.id === noteId)) throw new Error('A note with this ID already exists.');
        let folder = root;
        if (parent !== undefined) {
            if (typeof parent !== 'string' || !isAbsolute(parent)) throw new Error('Choose a folder in the workspace.');
            // Containment is checked on real paths; the note keeps the folder's spelling (macOS /var, Windows short names).
            folder = resolve(parent);
            if (!within(await fs.realpath(root), await fs.realpath(folder)) || !(await fs.stat(folder)).isDirectory()) throw new Error('Choose a folder in the workspace.');
        }
        const now = new Date().toISOString();
        const note: NoteFile = { format: 'viffr-note', version: 1, id: noteId, title: name, revision: 1, createdAt: now, updatedAt: now, doc: text === undefined ? emptyNote() : validateNoteDoc(plainNote(text)), snippets: [], images: {} };
        for (let copy = 1; copy <= 1000; copy++) {
            const path = join(folder, noteFileName(name, copy));
            try { await this.write(path, note, true); return this.record(note, path); }
            catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
        }
        throw new Error('Too many notes share this title in that folder. Choose another title.');
    }
    async update(id: unknown, revision: unknown, title: unknown, doc: unknown) {
        const { path, note } = await this.locate(id);
        if (note.revision !== revision) throw new Error('Note changed in another view or by AI. Your edits were preserved; reload or save a copy.');
        const next = validateNoteDoc(doc);
        for (const asset of noteAssets(next)) if (!note.images[asset]) throw new Error('Upload images to this note before adding them.');
        const validRefs = new Set(note.snippets.map(s => s.id));
        function refs(node: NoteNode) {
            for (const mark of node.marks ?? []) if (mark.type === 'noteReference' && !validRefs.has(String(mark.attrs?.id))) throw new Error('Unknown snippet reference.');
            for (const child of node.content ?? []) refs(child);
        }
        refs(next);
        // Images no longer used are dropped, so the file doesn't keep growing.
        const used = new Set(noteAssets(next));
        const images = Object.fromEntries(Object.entries(note.images).filter(([asset]) => used.has(asset)));
        return this.save(path, { ...note, title: noteTitle(title), doc: next, images, revision: note.revision + 1, updatedAt: new Date().toISOString() });
    }
    async append(id: unknown, text: unknown, revision?: unknown) {
        const { note } = await this.locate(id);
        if (revision !== undefined && note.revision !== revision) throw new Error('Note revision conflict. Read the note again.');
        const appended = plainNote(text);
        return this.update(note.id, note.revision, note.title, { type: 'doc', content: [...(note.doc.content ?? []), ...appended.content!] });
    }
    async remove(id: unknown, revision: unknown) {
        const { path, note } = await this.locate(id);
        if (note.revision !== revision) throw new Error('Note changed. Refresh before deleting.');
        await fs.rm(path);
        return { deleted: true };
    }
    async reference(id: unknown, revision: unknown, selected: unknown) {
        const { path, note } = await this.locate(id);
        if (note.revision !== revision) throw new Error('Save the current note before creating a snippet.');
        if (typeof selected !== 'string' || !selected.trim() || selected.length > 64000) throw new Error('Select 1–64,000 characters for the snippet.');
        const text = noteText(note.doc), at = text.indexOf(selected);
        if (at < 0) throw new Error('Selection could not be matched to the saved note. Select text within paragraphs and try again.');
        if (note.snippets.length >= 500) throw new Error('This note already contains 500 snippets.');
        const snippet = { id: snippetId(this.workspaceId, note.id, randomUUID()), text: selected, revision: note.revision, createdAt: new Date().toISOString(), before: text.slice(Math.max(0, at - 80), at), after: text.slice(at + selected.length, at + selected.length + 80) };
        const saved = await this.save(path, { ...note, snippets: [...note.snippets, snippet], revision: note.revision + 1, updatedAt: new Date().toISOString() });
        return { note: saved, snippet };
    }
    /** Finds a snippet by its full ID in any note of this workspace, including notes copied from elsewhere. */
    async resolve(value: unknown) {
        const parsed = parseSnippetId(value);
        if (parsed.workspaceId !== this.workspaceId) throw new Error('Snippet belongs to another workspace.');
        const notes = await this.scan(), owner = notes.find(item => item.note.id === parsed.noteId && item.note.snippets.some(s => s.id === value)) ?? notes.find(item => item.note.snippets.some(s => s.id === value));
        const snippet = owner?.note.snippets.find(s => s.id === value);
        if (!owner || !snippet) throw new Error('Snippet not found.');
        return { ...snippet, title: owner.note.title, noteId: owner.note.id, path: owner.path, workspaceId: this.workspaceId, currentRevision: owner.note.revision, snapshot: true };
    }
    async upload(id: unknown, name: unknown, base64: unknown): Promise<NoteImage> {
        const { path, note } = await this.locate(id);
        if (typeof base64 !== 'string' || base64.length > 12 * 1024 * 1024 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new Error('Invalid image upload.');
        const bytes = Buffer.from(base64, 'base64');
        if (bytes.toString('base64') !== base64 || bytes.length > MAX_NOTE_IMAGE) throw new Error('Images are limited to 8 MiB.');
        let mime = '';
        if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) mime = 'image/png';
        else if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) mime = 'image/jpeg';
        else if (['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString())) mime = 'image/gif';
        else if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') mime = 'image/webp';
        if (!mime) throw new Error('Use a PNG, JPEG, GIF or WebP image.');
        if (Object.keys(note.images).length >= MAX_NOTE_IMAGES) throw new Error('This note has reached its image limit.');
        // The image is stored now and kept once the editor saves a document that shows it. The revision is unchanged,
        // so unsaved edits in the open editor can still be saved.
        const image = { id: randomUUID(), mime, data: base64, name: typeof name === 'string' ? name.slice(0, 200) : 'Image', size: bytes.length };
        const { id: asset, ...stored } = image;
        await this.write(path, { ...note, images: { ...note.images, [asset]: stored } });
        return image;
    }
    async image(id: unknown, asset: unknown): Promise<NoteImage> {
        const { note } = await this.locate(id), assetId = noteResourceId(asset), image = note.images[assetId];
        if (!image) throw new Error('Image not found in this note.');
        return { id: assetId, ...image };
    }
    /**
     * Moves notes from the host's old per-workspace store into `.vnote` files at the workspace root, once. The old
     * records are kept under notes-migrated/ in the host's data folder.
     */
    private async migrate() {
        if (!this.root || !existsSync(this.legacy)) return;
        const names = readdirSync(this.legacy).filter(name => name.endsWith('.json'));
        for (const name of names) {
            const legacy = JSON.parse(readFileSync(join(this.legacy, name), 'utf8')) as NoteRecord;
            const images: NoteFile['images'] = {};
            for (const asset of noteAssets(legacy.doc)) {
                try { const { id: _id, ...image } = JSON.parse(readFileSync(join(this.legacy, 'assets', legacy.id, `${noteResourceId(asset)}.json`), 'utf8')) as NoteImage; images[asset] = image; }
                catch { throw new Error(`Note “${legacy.title}” could not be moved to a file because an image is missing. It was left in the host’s data folder.`); }
            }
            const note = parseNoteFile({ format: 'viffr-note', version: 1, id: legacy.id, title: legacy.title, revision: legacy.revision, createdAt: legacy.createdAt, updatedAt: legacy.updatedAt, doc: legacy.doc, snippets: legacy.snippets, images });
            let written = false;
            for (let copy = 1; copy <= 1000 && !written; copy++) {
                try { await this.write(join(this.root, noteFileName(note.title, copy)), note, true); written = true; }
                catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
            }
            if (!written) throw new Error(`Note “${legacy.title}” could not be moved to a file. It was left in the host’s data folder.`);
        }
        ensureDirectory(this.migrated);
        renameSync(this.legacy, join(this.migrated, `${this.workspaceId}-${Date.now()}`));
    }
}
