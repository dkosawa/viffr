import { existsSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJson } from "./storage.ts";
import { parseSpecialAgents } from "../../packages/sessions/index.ts";
import type { SpecialAgent, SpecialAgentList } from "../../packages/sessions/index.ts";
import { WorkspaceStateError } from "./workspaces/store.ts";

/** The host's special agents, shared by every workspace on this host. New hosts start with an empty library. */
export class SpecialAgentStore {
  private readonly path: string;
  constructor(dataRoot: string) { this.path = join(dataRoot, "special-agents.json"); }
  list(): SpecialAgentList {
    let saved: SpecialAgentList | null;
    try { saved = readJson<SpecialAgentList>(this.path); }
    catch { throw new Error("Special agents could not be read. Existing data has been preserved; restore special-agents.json from a backup."); }
    if (!saved && existsSync(this.path)) throw new Error("Special agents could not be read. Existing data has been preserved; restore special-agents.json from a backup.");
    if (!saved) return { version: 1, revision: 0, agents: [] };
    try {
      if (saved.version !== 1 || !Number.isSafeInteger(saved.revision) || saved.revision < 1) throw new Error("Invalid format");
      return { version: 1, revision: saved.revision, agents: parseSpecialAgents(saved.agents) };
    } catch { throw new Error("Special agents use an unsupported or invalid format. Existing data has been preserved; restore special-agents.json from a backup."); }
  }
  find(id: string): SpecialAgent | undefined { return this.list().agents.find(agent => agent.id === id); }
  /** Call inside the host mutation queue. A stale revision fails instead of overwriting another client's changes. */
  save(value: Record<string, unknown>): SpecialAgentList {
    const current = this.list();
    if (value.revision !== current.revision) throw new WorkspaceStateError("Special agents changed on another connection. Reopen the editor to use the latest agents.", 409);
    const next: SpecialAgentList = { version: 1, revision: current.revision + 1, agents: parseSpecialAgents(value.agents) };
    writeJson(this.path, next); return next;
  }
}
