import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { workspaceDirectoryName } from "../../packages/workspaces/index.ts";
import { label, resourceId } from "../../packages/sessions/index.ts";
import { ensureDirectory, writeJson } from "./storage.ts";

interface DirectoryRecord { workspaceId: string; directory: string }
interface DirectoryCatalog { version: 1; directories: DirectoryRecord[] }

/** Host-owned path allocation. Call mutations through the host's serialized queue. */
export class WorkspaceDirectories {
  private readonly root: string;
  private readonly catalogPath: string;
  constructor(dataRoot: string) {
    this.root = join(dataRoot, "workspaces");
    this.catalogPath = join(dataRoot, "workspace-directories.json");
  }
  private load(): DirectoryCatalog {
    const invalid = () => new Error("Invalid workspace directory catalog; existing data was preserved");
    let data: DirectoryCatalog;
    try { data = JSON.parse(readFileSync(this.catalogPath, "utf8")) as DirectoryCatalog; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, directories: [] };
      if (error instanceof SyntaxError) throw invalid();
      throw error;
    }
    if (!data || data.version !== 1 || !Array.isArray(data.directories)) throw invalid();
    const ids = new Set<string>(), paths = new Set<string>();
    for (const entry of data.directories) {
      if (!entry || typeof entry.workspaceId !== "string" || typeof entry.directory !== "string"
          || !/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(entry.directory) || Buffer.byteLength(entry.directory) > 255
          || ids.has(entry.workspaceId) || paths.has(entry.directory)) throw invalid();
      resourceId(entry.workspaceId);
      ids.add(entry.workspaceId); paths.add(entry.directory);
    }
    return data;
  }
  private directoryExists(path: string): boolean {
    try {
      // Do not silently adopt links to unrelated directories or non-directory files.
      if (!lstatSync(path).isDirectory()) throw new Error("Workspace root must be a directory, not a file or symbolic link");
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }
  private lookup(workspaceId: string, catalog: DirectoryCatalog): string {
    const entry = catalog.directories.find(item => item.workspaceId === workspaceId);
    if (entry) {
      const path = join(this.root, entry.directory);
      if (!this.directoryExists(path)) throw new Error("Saved workspace directory is missing; restore it before starting another terminal");
      return path;
    }
    // Preserve pre-upgrade roots and running processes. Never claim another workspace's slug.
    if (catalog.directories.some(item => item.directory === workspaceId)) return "";
    const legacy = join(this.root, workspaceId);
    return this.directoryExists(legacy) ? legacy : "";
  }
  find(workspaceId: string): string {
    resourceId(workspaceId);
    return this.lookup(workspaceId, this.load());
  }
  /** The workspace whose folder is, or holds, a path on this host. */
  containing(path: string): string | undefined {
    const real = (value: string) => { try { return realpathSync(value); } catch { return undefined; } };
    const target = isAbsolute(path) ? real(path) : undefined;
    if (!target) return undefined;
    return this.load().directories.find(item => {
      const root = real(join(this.root, item.directory)), distance = root && relative(root, target);
      return distance !== undefined && !isAbsolute(distance) && distance !== ".." && !distance.startsWith(".." + sep);
    })?.workspaceId;
  }
  deletionPath(workspaceId: string): string {
    resourceId(workspaceId);
    const catalog = this.load();
    const entry = catalog.directories.find(item => item.workspaceId === workspaceId);
    if (!entry && catalog.directories.some(item => item.directory === workspaceId)) return "";
    const path = join(this.root, entry?.directory ?? workspaceId);
    // Missing roots are allowed when retrying a deletion; symlink roots never are.
    if (!this.directoryExists(this.root)) return "";
    return this.directoryExists(path) ? path : "";
  }
  remove(workspaceId: string): void {
    const path = this.deletionPath(workspaceId);
    if (path) rmSync(path, { recursive: true });
    const catalog = this.load();
    writeJson(this.catalogPath, { version: 1, directories: catalog.directories.filter(item => item.workspaceId !== workspaceId) });
  }
  ensure(workspaceId: string, workspaceName?: string): string {
    resourceId(workspaceId);
    const catalog = this.load();
    const existing = this.lookup(workspaceId, catalog);
    if (existing) return existing;
    if (workspaceName === undefined) throw new Error("Refresh the app to provide a workspace name before creating its directory");
    const basename = workspaceDirectoryName(label(workspaceName, ""));
    ensureDirectory(this.root);
    const reserved = new Set(catalog.directories.map(item => item.directory));
    for (let suffix = 1; suffix <= 10000; suffix++) {
      const directory = suffix === 1 ? basename : `${basename}-${suffix}`;
      if (reserved.has(directory)) continue;
      const path = join(this.root, directory);
      try { mkdirSync(path, { mode: 0o700 }); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
        throw error;
      }
      // A failed save leaves the newly allocated folder intact; a retry safely skips it.
      writeJson(this.catalogPath, { version: 1, directories: [...catalog.directories, { workspaceId, directory }] });
      return path;
    }
    throw new Error("Could not allocate a unique workspace directory; choose a different workspace name");
  }
}
