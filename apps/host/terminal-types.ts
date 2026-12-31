import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJson } from "./storage.ts";
import { defaultTerminalTypes, parseTerminalTypes } from "../../packages/sessions/index.ts";
import type { TerminalType, TerminalTypeList } from "../../packages/sessions/index.ts";
import { WorkspaceStateError } from "./workspaces/store.ts";

/** The host's terminal types, shared by every workspace on this host. Without a saved file, the built-in defaults apply. */
export class TerminalTypeStore {
  private readonly path: string;
  constructor(dataRoot: string) { this.path = join(dataRoot, "terminal-types.json"); }
  list(): TerminalTypeList {
    let saved: TerminalTypeList | null;
    try { saved = readJson<TerminalTypeList>(this.path); }
    catch { throw new Error("Terminal types could not be read. Existing data has been preserved; restore terminal-types.json from a backup."); }
    if (!saved && existsSync(this.path)) throw new Error("Terminal types could not be read. Existing data has been preserved; restore terminal-types.json from a backup.");
    if (!saved) return { version: 1, revision: 0, types: defaultTerminalTypes() };
    try {
      if (saved.version !== 1 || !Number.isSafeInteger(saved.revision) || saved.revision < 1) throw new Error("Invalid format");
      return { version: 1, revision: saved.revision, types: parseTerminalTypes(saved.types) };
    } catch { throw new Error("Terminal types use an unsupported or invalid format. Existing data has been preserved; restore terminal-types.json from a backup."); }
  }
  find(id: string): TerminalType | undefined { return this.list().types.find(type => type.id === id); }
  /** Call inside the host mutation queue. A stale revision fails instead of overwriting another client's changes. */
  save(value: Record<string, unknown>): TerminalTypeList {
    const current = this.list();
    if (value.revision !== current.revision) throw new WorkspaceStateError("Terminal types changed on another connection. The latest types are shown; try again.", 409);
    const next: TerminalTypeList = { version: 1, revision: current.revision + 1, types: value.reset === true ? defaultTerminalTypes() : parseTerminalTypes(value.types) };
    writeJson(this.path, next); return next;
  }
}
