import { lstatSync, rmSync } from "node:fs";
import { join } from "node:path";
import { resourceId } from "../../packages/sessions/index.ts";
import type { Catalog, WorkspaceDeletion } from "./storage.ts";
import { WorkspaceDirectories } from "./workspace-directories.ts";
import { prepareRuntimeCleanup } from "./runtime-cleanup.ts";

interface Dependencies {
  dataRoot: string;
  directories: WorkspaceDirectories;
  save: (catalog: Catalog) => void;
  prepareStop?: (runtimeId: string) => () => Promise<void>;
}

/** Runs under the same mutation queue as terminal creation. A durable journal makes retries safe. */
export async function deleteWorkspace(workspaceId: string, confirmation: unknown, catalog: Catalog, dependencies: Dependencies): Promise<void> {
  resourceId(workspaceId);
  if (confirmation !== workspaceId) throw new Error("Explicit workspace deletion confirmation is required");
  const { dataRoot, directories, save } = dependencies;
  const previous = catalog.workspaceDeletions?.find(item => item.workspaceId === workspaceId);
  if (previous?.phase === "deleted") return;
  const terminals = catalog.terminals.filter(item => item.workspaceId === workspaceId);
  const runtimeDirectories = terminals.map(terminal => join(dataRoot, "runtimes", resourceId(terminal.runtimeId)));
  // Validate paths before stopping work. rm does not follow symlinks within the directory tree.
  directories.deletionPath(workspaceId);
  for (const path of [join(dataRoot, "runtimes"), join(dataRoot, "file-state"), join(dataRoot, "repo-state"), join(dataRoot, "notes"), join(dataRoot, "workspace-apps"), ...runtimeDirectories]) {
    try { if (!lstatSync(path).isDirectory()) throw new Error("Workspace state directory is a file or symlink; deletion was stopped"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  const phase = (value: WorkspaceDeletion["phase"]) => {
    catalog = { ...catalog, workspaceDeletions: [...(catalog.workspaceDeletions ?? []).filter(item => item.workspaceId !== workspaceId), { workspaceId, phase: value }] };
    save(catalog);
  };
  if (previous?.phase !== "removing") {
    const prepare = dependencies.prepareStop ?? (id => prepareRuntimeCleanup(dataRoot, id, catalog));
    const stops = terminals.filter(terminal => !catalog.terminalDeletions?.some(item => item.terminalId === terminal.id
      && item.runtimeId === terminal.runtimeId && item.phase === 'removing')).map(terminal => prepare(terminal.runtimeId));
    phase("stopping");
    const results = await Promise.allSettled(stops.map(stop => stop()));
    const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failure) throw new Error(`Deletion paused while stopping terminals. Some terminals may already be stopped; retry to finish. ${String(failure.reason)}`);
    phase("removing");
  }
  directories.remove(workspaceId);
  for (const path of runtimeDirectories) rmSync(path, { recursive: true, force: true });
  rmSync(join(dataRoot, "file-state", `${workspaceId}.json`), { force: true });
  rmSync(join(dataRoot, "repo-state", `${workspaceId}.json`), { force: true });
  rmSync(join(dataRoot, "notes", workspaceId), { recursive: true, force: true });
  rmSync(join(dataRoot, "workspace-apps", workspaceId), { recursive: true, force: true });
  const removed = new Set(terminals.map(item => item.id));
  catalog = { ...catalog, sessions: catalog.sessions.filter(item => item.workspaceId !== workspaceId),
    terminalDeletions: catalog.terminalDeletions?.map(item => item.workspaceId === workspaceId ? { ...item, phase: 'deleted' } : item),
    terminals: catalog.terminals.filter(item => item.workspaceId !== workspaceId),
    requests: Object.fromEntries(Object.entries(catalog.requests).filter(([, request]) => !removed.has(request.terminalId))) };
  phase("deleted");
}
