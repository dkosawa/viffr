import { unavailableDirectoryEntry } from '../platform/index.ts';
import * as fs from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep, extname, parse } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { FileDescriptor } from "../../../packages/contracts/index.ts";
import { mediaType, rememberFile, validFileName } from "../../../packages/files/index.ts";
import type { FileLibrary, FileEntry, DirectoryListing } from "../../../packages/files/index.ts";
import { FileLibraries } from "./library.ts";

const MAX_FILE = 2 * 1024 * 1024;
const within = (root: string, path: string) => {
  const distance = relative(root, path);
  return distance === "" || (!isAbsolute(distance) && distance !== ".." && !distance.startsWith(".." + sep));
};
const revision = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
export class WorkspaceFiles {
  readonly root: string;
  private readonly dataRoot: string;
  private readonly id: string;
  private readonly libraries: FileLibraries;
  constructor(dataRoot: string, id: string, root: string) {
    this.dataRoot = resolve(dataRoot); this.id = id; this.root = resolve(root); this.libraries = new FileLibraries(dataRoot);
  }
  library() { return this.libraries.load(this.id); }
  private save(value: FileLibrary) { return this.libraries.save(this.id, value); }
  private path(value: unknown): string {
    if (typeof value !== "string" || !isAbsolute(value) || value.includes("\0") || value.length > 1000) throw new Error("Choose an absolute path of at most 1,000 characters.");
    return resolve(value);
  }
  /** Resolve parent links for normal filesystem navigation; mutations still act on a final link itself. */
  private async checked(value: unknown, mutate = false): Promise<string> {
    const input = this.path(value);
    const path = join(await fs.realpath(dirname(input)), basename(input));
    if (mutate) {
      // Navigation resolves parent aliases, so protected roots must be compared
      // in that same namespace (including macOS /var -> /private/var).
      // Keep lexical roots protected too: removing the configured alias itself
      // would still break the active workspace. Missing roots fail closed.
      const roots = [this.root, this.dataRoot, await fs.realpath(this.root), await fs.realpath(this.dataRoot)];
      if (roots.some(root => within(path, root))) throw new Error("Workspace roots and folders containing host service data cannot be renamed, moved, or deleted.");
    }
    return path;
  }
  private async directory(value: unknown): Promise<string> {
    const path = await fs.realpath(await this.checked(value));
    if (!(await fs.stat(path)).isDirectory()) throw new Error("Choose a folder.");
    return path;
  }
  private async destination(parent: unknown, name: unknown) {
    const path = join(await this.directory(parent), validFileName(name));
    await this.checked(path, true);
    try { await fs.lstat(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return path; throw error; }
    throw new Error("An item with that name already exists. Choose another name; nothing was overwritten.");
  }
  async list(value?: unknown): Promise<DirectoryListing> {
    const path = await this.directory(value ?? this.root);
    const entries: FileEntry[] = [];
    const directory = await fs.opendir(path); let truncated = false;
    for await (const entry of directory) {
      if (entries.length >= 10000) { truncated = true; break; }
      const child = join(path, entry.name);
      try {
        const stat = await fs.lstat(child);
        let targetKind: "directory" | "file" | undefined;
        if (stat.isSymbolicLink()) {
          try { const target = await fs.stat(child); targetKind = target.isDirectory() ? "directory" : target.isFile() ? "file" : undefined; }
          catch { /* Keep broken or inaccessible links visible and manageable. */ }
        }
        entries.push({ path: child, name: entry.name, kind: stat.isDirectory() ? "directory" : stat.isFile() ? "file" : stat.isSymbolicLink() ? "symlink" : "special", ...(targetKind ? { targetKind } : {}), size: stat.size, modifiedAt: stat.mtime.toISOString() });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
        if (!unavailableDirectoryEntry(error)) throw error;
        entries.push({ path: child, name: entry.name, kind: entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'special',
          size: 0, modifiedAt: '', unavailable: 'This item is locked or inaccessible.' });
      }
    }
    return { root: this.root, path, parent: dirname(path), scope: parse(path).root, entries, truncated };
  }
  async bookmark(value: unknown) {
    // Bookmarks are shortcuts; operating-system permissions govern access.
    const path = this.path(await fs.realpath(this.path(value)));
    const stat = await fs.stat(path);
    if (!stat.isDirectory() && !stat.isFile()) throw new Error("Only regular files and folders can be bookmarked.");
    const library = this.library();
    if (library.bookmarks.some(b => b.path === path)) return library;
    if (library.bookmarks.length >= 200) throw new Error("This workspace already has 200 bookmarks.");
    return this.save({ ...library, bookmarks: [...library.bookmarks, { path, name: basename(path) || path, kind: stat.isDirectory() ? "directory" : "file" }] });
  }
  unbookmark(value: unknown) { const path = this.path(value), library = this.library(); return this.save({ ...library, bookmarks: library.bookmarks.filter(b => b.path !== path) }); }
  preferences(value: unknown) {
    const p = value as FileLibrary["preferences"];
    if (!p || !["list", "details", "icons"].includes(p.view) || typeof p.showHidden !== "boolean" || !Number.isInteger(p.historyLimit) || p.historyLimit < 0 || p.historyLimit > 100) throw new Error("Invalid file preferences. History may contain 0–100 files.");
    const library = this.library();
    return this.save({ ...library, preferences: { view: p.view, showHidden: p.showHidden, historyLimit: p.historyLimit }, recent: library.recent.slice(0, p.historyLimit) });
  }
  clearHistory() { return this.save({ ...this.library(), recent: [] }); }
  private async regularPath(value: unknown, allowRelative: boolean) {
    const local = allowRelative && typeof value === 'string' && value && !isAbsolute(value);
    const path = await fs.realpath(await this.checked(local ? resolve(this.root, value) : value));
    if (local && !within(await fs.realpath(this.root), path)) throw new Error('Relative links must stay in the workspace. Use a full path for other files.');
    if (!(await fs.stat(path)).isFile()) throw new Error("Only regular files can be opened.");
    return path;
  }
  /** Check terminal suggestions without reading contents, recording history or granting downloads. */
  async sessionFiles(candidates: unknown) {
    if (!Array.isArray(candidates) || candidates.length > 100) throw new Error("Expected up to 100 file paths.");
    const confirmed = new Map<string, string>();
    for (const value of candidates) {
      // Terminal text is untrusted. Never follow a network path from a suggestion.
      if (typeof value !== 'string' || !value || value.length > 1000 || /^[\\/]{2}|[\x00-\x1f\x7f]/.test(value)) continue;
      try {
        const path = await this.regularPath(value, true);
        if (confirmed.has(path)) continue;
        await fs.access(path, constants.R_OK);
        confirmed.set(path, value);
      } catch { /* Missing, inaccessible or not a file. Keep checking the other candidates. */ }
    }
    return { paths: [...confirmed.values()] };
  }
  async openRegular(value: unknown, allowRelative = false) {
    const path = await this.regularPath(value, allowRelative);
    const handle = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw new Error("Only regular files can be opened.");
      return { handle, path, stat, version: [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':') };
    } catch (error) { await handle.close(); throw error; }
  }
  private async readBytes(value: unknown) {
    const { handle, path, stat } = await this.openRegular(value);
    try {
      if (stat.size > MAX_FILE) throw new Error("This viewer supports files up to 2 MiB. The file can still be managed in the browser.");
      const buffer = Buffer.alloc(MAX_FILE + 1); let length = 0;
      while (length < buffer.length) { const read = await handle.read(buffer, length, buffer.length - length, length); if (!read.bytesRead) break; length += read.bytesRead; }
      if (length > MAX_FILE) throw new Error("File grew beyond the 2 MiB viewer limit.");
      const bytes = buffer.subarray(0, length);
      let text = !bytes.includes(0);
      try { new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { text = false; }
      let writable = true; try { await fs.access(path, constants.W_OK); } catch { writable = false; }
      const file: FileDescriptor = { id: path, name: basename(path), path, kind: text ? "text" : "binary", mime: text ? [".md", ".markdown"].includes(extname(path).toLowerCase()) ? "text/markdown" : "text/plain" : "application/octet-stream", size: length, revision: revision(bytes), writable: writable && text };
      return { file, bytes, mode: stat.mode };
    } finally { await handle.close(); }
  }
  async read(value: unknown) { const { file, bytes } = await this.readBytes(value); return { file, content: bytes.toString("base64") }; }
  async open(value: unknown): Promise<FileDescriptor> {
    let file: FileDescriptor;
    if (typeof value === 'string' && mediaType(value)) {
      const { handle, path, stat, version } = await this.openRegular(value);
      await handle.close();
      file = { id: path, name: basename(path), path, kind: 'binary', mime: mediaType(path) ?? 'application/octet-stream', size: stat.size, revision: version, writable: false };
    } else ({ file } = await this.readBytes(value));
    this.save(rememberFile(this.library(), file.path, file.name, new Date().toISOString()));
    return file;
  }
  async write(value: unknown, content: unknown, expectedRevision: unknown) {
    if (typeof content !== "string" || content.length > Math.ceil(MAX_FILE / 3) * 4 || content.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(content)) throw new Error("Invalid or oversized file content.");
    const previous = await this.readBytes(value);
    if (!previous.file.writable) throw new Error("This file is read-only.");
    if (previous.file.revision !== expectedRevision) throw new Error("File changed on disk. Reopen it to review changes before saving.");
    const bytes = Buffer.from(content, "base64");
    if (bytes.toString("base64") !== content) throw new Error("Invalid file content encoding.");
    if (bytes.length > MAX_FILE) throw new Error("File exceeds the 2 MiB limit.");
    const path = previous.file.path, temp = join(dirname(path), `.workspace-save-${randomUUID()}`);
    try {
      await fs.writeFile(temp, bytes, { flag: "wx", mode: previous.mode & 0o777 });
      const current = await this.readBytes(path);
      if (current.file.revision !== expectedRevision) throw new Error("File changed while saving. Your edit was not written.");
      await fs.rename(temp, path);
    } finally { await fs.rm(temp, { force: true }); }
    return { ...previous.file, size: bytes.length, revision: revision(bytes) };
  }
  async create(parent: unknown, name: unknown, kind: unknown) {
    const target = await this.destination(parent, name);
    if (kind === "directory") await fs.mkdir(target);
    else if (kind === "file") await fs.writeFile(target, "", { flag: "wx" });
    else throw new Error("Unknown item type.");
    return { path: target };
  }
  private updatePaths(from: string, to?: string) {
    const state = this.library();
    const remap = (path: string) => to && within(from, path) ? join(to, relative(from, path)) : path;
    return this.save({ ...state,
      bookmarks: state.bookmarks.filter(b => to || !within(from, b.path)).map(b => ({ ...b, path: remap(b.path), name: basename(remap(b.path)) })),
      recent: state.recent.filter(r => to || !within(from, r.path)).map(r => ({ ...r, path: remap(r.path), name: basename(remap(r.path)) })) });
  }
  async transfer(value: unknown, parent: unknown, name: unknown, move: boolean) {
    // Validate persisted path references before a mutation that needs to update them.
    if (move) this.library();
    const source = await this.checked(value, move), target = await this.destination(parent, name);
    if (within(source, target)) throw new Error("A folder cannot be copied or moved into itself.");
    // Preflight before changing anything. Never traverse symlinks or copy special files.
    let count = 0, bytes = 0;
    const inspect = async (path: string): Promise<void> => {
      await this.checked(path);
      const s = await fs.lstat(path);
      if (++count > 10000 || (bytes += s.size) > 256 * 1024 * 1024) throw new Error("This operation exceeds 10,000 items or 256 MiB. Use a terminal for larger transfers.");
      if (s.isDirectory()) { for (const name of await fs.readdir(path)) await inspect(join(path, name)); }
      else if (!s.isFile() && !s.isSymbolicLink()) throw new Error("Special files cannot be copied or moved.");
    };
    await inspect(source);
    if (move) {
      // Node's rename cannot promise no-replace against other programs; check immediately before it.
      await this.destination(parent, name);
      try { await fs.rename(source, target); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "EXDEV") throw new Error("Moving between filesystems is not supported yet. Copy the item, verify it, then delete the original."); throw error; }
      try { this.updatePaths(source, target); }
      catch (error) { throw new Error(`The item was moved to ${target}, but its bookmarks/history could not be updated. Refresh before doing anything else. ${error instanceof Error ? error.message : String(error)}`); }
    } else {
      const copy = async (from: string, to: string): Promise<void> => {
        await this.checked(from);
        const s = await fs.lstat(from);
        if (s.isDirectory()) { await fs.mkdir(to, { mode: s.mode & 0o777 }); for (const name of await fs.readdir(from)) await copy(join(from, name), join(to, name)); }
        else if (s.isSymbolicLink()) await fs.symlink(await fs.readlink(from), to);
        else if (s.isFile()) await fs.copyFile(from, to, constants.COPYFILE_EXCL);
        else throw new Error("Special files cannot be copied.");
      };
      try { await copy(source, target); }
      catch (error) { throw new Error(`Copy did not finish. Inspect ${target} for partial contents. ${error instanceof Error ? error.message : String(error)}`); }
    }
    return { path: target };
  }
  async remove(value: unknown, confirmation: unknown) {
    this.library();
    const path = await this.checked(value, true);
    if (confirmation !== path) throw new Error("Confirm the exact path before deleting.");
    await fs.rm(path, { recursive: true });
    try { this.updatePaths(path); }
    catch (error) { throw new Error(`The item was deleted, but its bookmarks/history could not be updated. Refresh before doing anything else. ${error instanceof Error ? error.message : String(error)}`); }
    return { deleted: true };
  }
}
