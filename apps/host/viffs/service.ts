import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { userInfo } from 'node:os';
import { DESCRIPTION_FILE, ENTRY_FILE, MAX_DATA_DEPTH, MAX_DATA_FILE, MAX_NEW_ENTRY_BYTES, MAX_NEW_ENTRY_FILES, dataPath, isViffName, nameKey, parseEntryMeta, portableName, relativeViffPath,
  uniqueName, validAuthor, validSegment, validSummary, viffTitle } from '../../../packages/viffs/index.ts';
import type { DataFile, DataItem, EntryMeta, EntryRecord, EntrySummary, ViffAuthor, ViffRecord, ViffSummary } from '../../../packages/viffs/index.ts';

const MAX_FILE = MAX_DATA_FILE, MAX_META = 64 * 1024, MAX_ITEMS = 10_000;
const MAX_NEW_FILES = MAX_NEW_ENTRY_FILES, MAX_NEW_BYTES = MAX_NEW_ENTRY_BYTES;
/** Folders never searched for viffs, as for notes: hidden ones, and dependency or build output. */
const SKIPPED = new Set(['node_modules', 'target', 'dist', 'build', '__pycache__', 'venv', 'bower_components']);
const MAX_SCANNED = 100_000, MAX_SCAN_DEPTH = 16;
const RESERVED = new Set([ENTRY_FILE, DESCRIPTION_FILE].map(nameKey));
const within = (root: string, path: string) => { const distance = relative(root, path); return distance === '' || (!isAbsolute(distance) && distance !== '..' && !distance.startsWith('..' + sep)); };
const revision = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const hostUser = () => { try { return userInfo().username || 'User'; } catch { return 'User'; } };

/** Encoded content from a client: UTF-8 text, or canonical base64 for binary data. */
export function decodeContent(content: unknown, encoding: unknown = 'utf8'): Buffer {
  if (typeof content !== 'string') throw new Error('Give the file content as a string.');
  if (encoding === 'utf8') {
    if (content.length > MAX_FILE) throw new Error('Entry files can be at most 2 MiB.');
    const bytes = Buffer.from(content, 'utf8');
    if (bytes.length > MAX_FILE) throw new Error('Entry files can be at most 2 MiB.');
    return bytes;
  }
  if (encoding !== 'base64') throw new Error('Encoding must be utf8 or base64.');
  if (content.length > Math.ceil(MAX_FILE / 3) * 4 || content.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(content)) throw new Error('Invalid or oversized base64 content.');
  const bytes = Buffer.from(content, 'base64');
  if (bytes.toString('base64') !== content) throw new Error('Invalid base64 content.');
  return bytes;
}

/**
 * Viffs in and under a workspace folder (see `packages/viffs`). Viffs are addressed by an absolute host path, as the
 * file browser does, or by a path relative to the workspace folder, which must stay inside it. Links are never
 * followed inside a viff. All calls run in the host mutation queue.
 */
export class ViffService {
  private readonly root: string;
  /** `root` is the workspace folder, or empty when it hasn't been created yet. */
  constructor(root: string) { this.root = root ? resolve(root) : ''; }
  private requireRoot() {
    if (!this.root) throw new Error('Open the workspace file browser first to initialize its folder; viffs are saved there.');
    return this.root;
  }
  private async relativePath(path: string) {
    if (!this.root) return null;
    let root: string;
    try { root = await fs.realpath(this.root); }
    catch (error) { if (missing(error)) return null; throw error; }
    const canonical = await fs.realpath(path);
    return within(root, canonical) ? relative(root, canonical).split(sep).join('/') : null;
  }
  private async viff(value: unknown): Promise<string> {
    let path: string;
    if (typeof value === 'string' && isAbsolute(value) && !value.includes('\0')) path = resolve(value);
    else {
      const root = await fs.realpath(this.requireRoot());
      path = join(root, ...relativeViffPath(value));
      let real: string;
      try { real = await fs.realpath(path); } catch (error) { if (missing(error)) throw new Error('No viff at that path.'); throw error; }
      if (!within(root, real)) throw new Error('That viff is outside the workspace folder.');
    }
    let stat;
    try { stat = await fs.lstat(path); } catch (error) { if (missing(error)) throw new Error('No viff at that path.'); throw error; }
    if (!stat.isDirectory() || !isViffName(basename(path))) throw new Error('A viff is a folder whose name ends in .viff.');
    return path;
  }
  private async entryDirectory(viff: string, name: unknown): Promise<string> {
    if (typeof name !== 'string') throw new Error('Give the entry’s folder name.');
    const path = join(viff, validSegment(name));
    try { if ((await fs.lstat(path)).isDirectory()) return path; } catch (error) { if (!missing(error)) throw error; }
    throw new Error(`No entry named “${name}” in this viff.`);
  }
  /** The folder holding a data path's last segment, refusing links; missing folders are created when asked. */
  private async dataFolder(entry: string, segments: readonly string[], create: boolean): Promise<string> {
    let path = entry;
    for (const segment of segments) {
      path = join(path, segment);
      try {
        const stat = await fs.lstat(path);
        if (!stat.isDirectory()) throw new Error(`${segment} is ${stat.isSymbolicLink() ? 'a link' : 'a file'}, not a folder.`);
      } catch (error) {
        if (!missing(error) || !create) throw missing(error) ? new Error('No such file in this entry.') : error;
        await fs.mkdir(path);
      }
    }
    return path;
  }
  private async readBytes(path: string) {
    const handle = await fs.open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)).catch(error => {
      throw missing(error) ? new Error('No such file in this entry.') : error;
    });
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw new Error('Only regular files can be read.');
      if (stat.size > MAX_FILE) throw new Error('Entry files over 2 MiB can’t be read here yet; use the file browser or a terminal.');
      const bytes = await handle.readFile();
      if (bytes.length > MAX_FILE) throw new Error('The file grew beyond 2 MiB while reading.');
      return bytes;
    } finally { await handle.close(); }
  }
  private async meta(entry: string): Promise<EntryMeta> {
    const path = join(entry, ENTRY_FILE), stat = await fs.lstat(path);
    if (!stat.isFile() || stat.size > MAX_META) throw new Error('entry.json is not a small regular file.');
    return parseEntryMeta(JSON.parse(await fs.readFile(path, 'utf8')));
  }
  private async summary(viff: string, name: string): Promise<EntrySummary> {
    const path = join(viff, name);
    let hasDescription = false;
    try { hasDescription = (await fs.lstat(join(path, DESCRIPTION_FILE))).isFile(); } catch (error) { if (!missing(error)) throw error; }
    try { return { name, path, meta: await this.meta(path), hasDescription }; }
    catch (error) { return { name, path, meta: null, hasDescription, problem: missing(error) ? 'No entry.json' : error instanceof Error ? error.message : String(error) }; }
  }
  private async entryNames(viff: string) {
    return (await fs.readdir(viff, { withFileTypes: true })).filter(item => item.isDirectory() && !item.name.startsWith('.')).map(item => item.name);
  }

  /** Every viff in the workspace folder, found without following links. Viffs aren't searched inside. */
  async list(): Promise<ViffSummary[]> {
    if (!this.root) return [];
    const found: ViffSummary[] = [];
    let scanned = 0;
    const walk = async (directory: string, depth: number): Promise<void> => {
      let entries;
      try { entries = await fs.readdir(directory, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (++scanned > MAX_SCANNED || !entry.isDirectory() || entry.name.startsWith('.') || SKIPPED.has(entry.name)) continue;
        const path = join(directory, entry.name);
        if (isViffName(entry.name)) {
          let count = 0; try { count = (await this.entryNames(path)).length; } catch { /* Listed; reading it reports the problem. */ }
          found.push({ path, relativePath: await this.relativePath(path), name: entry.name, entries: count });
        } else if (depth < MAX_SCAN_DEPTH) await walk(path, depth + 1);
      }
    };
    await walk(this.root, 0);
    return found.sort((a, b) => (a.relativePath ?? a.path).localeCompare(b.relativePath ?? b.path));
  }
  async read(value: unknown): Promise<ViffRecord> {
    const path = await this.viff(value);
    const entries = await Promise.all((await this.entryNames(path)).map(name => this.summary(path, name)));
    entries.sort((a, b) => (b.meta?.created ?? '').localeCompare(a.meta?.created ?? '') || a.name.localeCompare(b.name));
    return { path, relativePath: await this.relativePath(path), name: basename(path), entries };
  }
  async entry(value: unknown, name: unknown): Promise<EntryRecord> {
    const viff = await this.viff(value), path = await this.entryDirectory(viff, name);
    const summary = await this.summary(viff, basename(path));
    let description: EntryRecord['description'] = null;
    if (summary.hasDescription) {
      const bytes = await this.readBytes(join(path, DESCRIPTION_FILE));
      description = { text: bytes.toString('utf8'), revision: revision(bytes) };
    }
    const data: DataItem[] = [];
    let truncated = false;
    const walk = async (directory: string, prefix: string[], depth: number): Promise<void> => {
      const items = (await fs.readdir(directory)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
      for (const item of items) {
        if (!prefix.length && RESERVED.has(nameKey(item))) continue;
        if (data.length >= MAX_ITEMS) { truncated = true; return; }
        const child = join(directory, item), stat = await fs.lstat(child), relativeParts = [...prefix, item];
        const kind = stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'directory' : 'file';
        data.push({ path: child, relative: relativeParts.join('/'), kind, size: stat.size, modifiedAt: stat.mtime.toISOString() });
        if (kind === 'directory' && depth < MAX_DATA_DEPTH) await walk(child, relativeParts, depth + 1);
      }
    };
    await walk(path, [], 1);
    return { ...summary, description, data, truncated };
  }
  async readData(value: unknown, name: unknown, file: unknown): Promise<DataFile> {
    const segments = dataPath(file), entry = await this.entryDirectory(await this.viff(value), name);
    const bytes = await this.readBytes(join(await this.dataFolder(entry, segments.slice(0, -1), false), segments.at(-1)!));
    let text = !bytes.includes(0);
    try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = false; }
    return { relative: segments.join('/'), size: bytes.length, revision: revision(bytes), encoding: text ? 'utf8' : 'base64', content: bytes.toString(text ? 'utf8' : 'base64') };
  }
  /** Replaces a file at `expected` revision, or creates it exclusively when no revision is given. */
  private async put(path: string, bytes: Uint8Array, expected: unknown) {
    if (expected === undefined || expected === null) {
      try { await fs.writeFile(path, bytes, { flag: 'wx', mode: 0o644 }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('That file already exists. Read it and pass its revision to replace it.'); throw error; }
      return;
    }
    if (typeof expected !== 'string' || revision(await this.readBytes(path)) !== expected) throw new Error('The file changed since it was read. Read it again before replacing it.');
    const temporary = join(resolve(path, '..'), `.viff-save-${randomUUID()}`);
    try {
      await fs.writeFile(temporary, bytes, { flag: 'wx', mode: 0o644 });
      if (revision(await this.readBytes(path)) !== expected) throw new Error('The file changed while saving; nothing was written.');
      await fs.rename(temporary, path);
    } finally { await fs.rm(temporary, { force: true }); }
  }
  async writeData(value: unknown, name: unknown, file: unknown, content: unknown, encoding: unknown, expected: unknown) {
    const segments = dataPath(file), bytes = decodeContent(content, encoding), entry = await this.entryDirectory(await this.viff(value), name);
    await this.put(join(await this.dataFolder(entry, segments.slice(0, -1), true), segments.at(-1)!), bytes, expected);
    return { relative: segments.join('/'), size: bytes.length, revision: revision(bytes) };
  }
  async deleteData(value: unknown, name: unknown, file: unknown, expected: unknown) {
    const segments = dataPath(file), entry = await this.entryDirectory(await this.viff(value), name);
    const path = join(await this.dataFolder(entry, segments.slice(0, -1), false), segments.at(-1)!);
    if (typeof expected !== 'string' || revision(await this.readBytes(path)) !== expected) throw new Error('The file changed since it was read. Read it again before deleting it.');
    await fs.rm(path);
    return { deleted: segments.join('/') };
  }
  /** Sets the long description; an empty text removes it. Replacing one requires the revision it was read at. */
  async describe(value: unknown, name: unknown, text: unknown, expected: unknown) {
    if (typeof text !== 'string') throw new Error('Give the description as text.');
    const entry = await this.entryDirectory(await this.viff(value), name), path = join(entry, DESCRIPTION_FILE);
    let exists = false;
    try { const stat = await fs.lstat(path); if (!stat.isFile()) throw new Error('description.md is not a regular file.'); exists = true; }
    catch (error) { if (!missing(error)) throw error; }
    if (!text) {
      if (exists) { if (typeof expected !== 'string' || revision(await this.readBytes(path)) !== expected) throw new Error('The description changed since it was read.'); await fs.rm(path); }
      return { description: null };
    }
    const bytes = decodeContent(text, 'utf8');
    await this.put(path, bytes, exists ? expected ?? '' : undefined);
    return { description: { revision: revision(bytes) } };
  }
  /** Creates `<name>.viff` in a folder of the workspace (its root by default). */
  async create(name: unknown, folder: unknown = ''): Promise<ViffSummary> {
    if (typeof name !== 'string' || typeof folder !== 'string') throw new Error('Give the viff a name.');
    const root = await fs.realpath(this.requireRoot()), parts = folder.split(/[\\/]/).filter(Boolean);
    parts.forEach(validSegment);
    const parent = join(root, ...parts);
    if (!within(root, await fs.realpath(parent).catch(() => { throw new Error('That folder doesn’t exist in the workspace.'); }))) throw new Error('That folder is outside the workspace.');
    const title = portableName(viffTitle(name.trim()), 60), path = join(parent, `${title}.viff`);
    try { await fs.mkdir(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`${title}.viff already exists there.`); throw error; }
    return { path, relativePath: await this.relativePath(path), name: basename(path), entries: 0 };
  }
  /**
   * Adds an entry named after its summary, made unique within the viff. Files are written before `entry.json`, and a
   * failure removes the new folder, so a listed entry is never half written. People's entries name the host account.
   */
  async createEntry(value: unknown, input: { summary?: unknown; description?: unknown; author?: unknown; files?: unknown }): Promise<EntryRecord> {
    const viff = await this.viff(value), summary = validSummary(input.summary);
    const author: ViffAuthor = (input.author as ViffAuthor | undefined)?.kind === 'ai' ? validAuthor(input.author) : { kind: 'user', name: hostUser() };
    if (input.description !== undefined && typeof input.description !== 'string') throw new Error('Give the description as text.');
    const description = input.description ? decodeContent(input.description, 'utf8') : null;
    const raw = input.files ?? [];
    if (!Array.isArray(raw) || raw.length > MAX_NEW_FILES) throw new Error(`Add at most ${MAX_NEW_FILES} files with a new entry.`);
    const seen = new Set<string>(); let total = 0;
    const files = raw.map((item: { path?: unknown; content?: unknown; encoding?: unknown }) => {
      const segments = dataPath(item?.path), bytes = decodeContent(item?.content, item?.encoding ?? 'utf8'), key = segments.map(nameKey).join('/');
      if (seen.has(key)) throw new Error(`${segments.join('/')} is listed twice.`);
      seen.add(key); total += bytes.length;
      return { segments, bytes };
    });
    if (total > MAX_NEW_BYTES) throw new Error('A new entry’s files can total at most 8 MiB; add more with file writes.');
    const names = await this.entryNames(viff);
    let path = '';
    for (let attempt = 0; attempt < 100 && !path; attempt++) {
      const name = uniqueName(portableName(summary), names);
      try { await fs.mkdir(join(viff, name)); path = join(viff, name); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; names.push(name); }
    }
    if (!path) throw new Error('Could not find a free name for the entry.');
    try {
      for (const file of files) await fs.writeFile(join(await this.dataFolder(path, file.segments.slice(0, -1), true), file.segments.at(-1)!), file.bytes, { flag: 'wx', mode: 0o644 });
      if (description) await fs.writeFile(join(path, DESCRIPTION_FILE), description, { flag: 'wx', mode: 0o644 });
      const meta: EntryMeta = { version: 1, created: new Date().toISOString(), author, summary };
      await fs.writeFile(join(path, ENTRY_FILE), `${JSON.stringify(meta, null, 2)}\n`, { flag: 'wx', mode: 0o644 });
    } catch (error) { await fs.rm(path, { recursive: true, force: true }); throw error; }
    return this.entry(viff, basename(path));
  }
}
