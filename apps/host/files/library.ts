import { join, isAbsolute, normalize } from "node:path";
import { resourceId } from "../../../packages/sessions/index.ts";
import { defaultFileLibrary } from "../../../packages/files/index.ts";
import type { FileLibrary } from "../../../packages/files/index.ts";
import { readFileSync } from "node:fs";
import { ensureDirectory, writeJson } from "../storage.ts";

/** Host-owned, per-workspace bookmarks/history. Call writes through the host mutation queue. */
export class FileLibraries {
  private root: string;
  constructor(root: string) { this.root = join(root, "file-state"); }
  load(id: string): FileLibrary {
    let value: FileLibrary;
    try { value = JSON.parse(readFileSync(join(this.root, `${resourceId(id)}.json`), "utf8")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return defaultFileLibrary(); throw error; }
    const pathOK = (p: unknown) => typeof p === "string" && isAbsolute(p) && normalize(p) === p && !p.includes("\0");
    if (!value || value.version !== 1 || !Array.isArray(value.bookmarks) || value.bookmarks.length > 200
      || value.bookmarks.some(b => !b || !pathOK(b.path) || typeof b.name !== "string" || !["file", "directory"].includes(b.kind))
      || !Array.isArray(value.recent) || value.recent.length > 100 || value.recent.some(r => !r || !pathOK(r.path) || typeof r.name !== "string" || !Number.isFinite(Date.parse(r.openedAt)))
      || !value.preferences || !["details", "list", "icons"].includes(value.preferences.view) || typeof value.preferences.showHidden !== "boolean"
      || !Number.isInteger(value.preferences.historyLimit) || value.preferences.historyLimit < 0 || value.preferences.historyLimit > 100) throw new Error("Saved file library is invalid; existing data was preserved.");
    return value;
  }
  save(id: string, value: FileLibrary) { ensureDirectory(this.root); writeJson(join(this.root, `${resourceId(id)}.json`), value); return value; }
}
