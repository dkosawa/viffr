import { join, isAbsolute, normalize } from "node:path";
import { readFileSync } from "node:fs";
import { resourceId } from "../../../packages/sessions/index.ts";
import { defaultRepositoryLibrary, validateTools } from "../../../packages/repositories/index.ts";
import type { RepositoryLibrary } from "../../../packages/repositories/index.ts";
import { ensureDirectory, writeJson } from "../storage.ts";

export class RepositoryLibraries {
  private readonly root: string;
  constructor(root: string) { this.root = join(root, "repo-state"); }
  load(id: string): RepositoryLibrary {
    let value: RepositoryLibrary;
    try { value = JSON.parse(readFileSync(join(this.root, `${resourceId(id)}.json`), "utf8")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return defaultRepositoryLibrary(); throw new Error("Repository settings could not be read; existing data was preserved."); }
    if (!value || value.version !== 1 || !Number.isSafeInteger(value.revision) || value.revision < 0 || !Array.isArray(value.repositories) || value.repositories.length > 100
      || value.repositories.some(repo => !repo || typeof repo.name !== "string" || !repo.name || typeof repo.path !== "string" || !isAbsolute(repo.path) || normalize(repo.path) !== repo.path || repo.path.includes("\0"))) throw new Error("Invalid repository library; existing data was preserved.");
    const ids = value.repositories.map(repo => resourceId(repo.id));
    if (new Set(ids).size !== ids.length || new Set(value.repositories.map(repo => repo.path)).size !== ids.length) throw new Error("Duplicate saved repository links; existing data was preserved.");
    return { ...value, tools: validateTools(value.tools) };
  }
  save(id: string, value: RepositoryLibrary, revision: unknown): RepositoryLibrary {
    const current = this.load(id);
    if (current.revision !== revision) throw new Error("Repository settings changed in another view. Refresh and try again.");
    const next = { ...value, revision: current.revision + 1 };
    ensureDirectory(this.root); writeJson(join(this.root, `${resourceId(id)}.json`), next); return next;
  }
}
