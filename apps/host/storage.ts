import { mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readJson, writeJson } from './json-storage.ts';
export { readJson, writeJson } from './json-storage.ts';
import type { SessionRecord, TerminalRecord } from "../../packages/sessions/index.ts";
import { consolidateSessions } from "../../packages/sessions/index.ts";

export const dataRoot = resolve(process.env.WORKSPACE_DATA_DIR ?? fileURLToPath(new URL("../../.local/host", import.meta.url)));
export interface WorkspaceDeletion { workspaceId: string; phase: "stopping" | "removing" | "deleted" }
export interface TerminalDeletion { terminalId: string; workspaceId: string; runtimeId: string; phase: "stopping" | "removing" | "deleted" }
export interface Catalog { version: 1; sessions: SessionRecord[]; terminals: TerminalRecord[]; requests: Record<string, { fingerprint: string; terminalId: string }>; workspaceDeletions?: WorkspaceDeletion[]; terminalDeletions?: TerminalDeletion[] }
export function ensureDirectory(path: string) { mkdirSync(path, { recursive: true, mode: 0o700 }); }
export function loadCatalog(): Catalog {
  ensureDirectory(dataRoot);
  const catalog = readJson<Catalog>(join(dataRoot, "catalog.json"));
  if (!catalog) return { version: 1, sessions: [], terminals: [], requests: {} };
  if (catalog.version !== 1 || !Array.isArray(catalog.sessions) || !Array.isArray(catalog.terminals) || !catalog.requests || typeof catalog.requests !== "object") throw new Error("Invalid host catalog; data was preserved");
  if (catalog.workspaceDeletions !== undefined && (!Array.isArray(catalog.workspaceDeletions) || catalog.workspaceDeletions.some(item => !item || typeof item.workspaceId !== "string" || !["stopping", "removing", "deleted"].includes(item.phase)))) throw new Error("Invalid workspace deletion journal; data was preserved");
  if (catalog.terminalDeletions !== undefined && (!Array.isArray(catalog.terminalDeletions) || catalog.terminalDeletions.some(item => !item
      || [item.terminalId, item.workspaceId, item.runtimeId].some(id => typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(id))
      || !['stopping', 'removing', 'deleted'].includes(item.phase)))) throw new Error('Invalid terminal deletion journal; data was preserved');
  const consolidated = consolidateSessions(catalog.sessions, catalog.terminals);
  const next = { ...catalog, ...consolidated };
  if (JSON.stringify(next) !== JSON.stringify(catalog)) saveCatalog(next);
  return next;
}
export function saveCatalog(catalog: Catalog) { writeJson(join(dataRoot, "catalog.json"), catalog); }
