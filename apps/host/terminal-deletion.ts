import { lstatSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { resourceId } from '../../packages/sessions/index.ts';
import type { Catalog, TerminalDeletion } from './storage.ts';
import { prepareRuntimeCleanup } from './runtime-cleanup.ts';

interface Dependencies {
  dataRoot: string;
  save: (catalog: Catalog) => void;
  prepareStop?: (runtimeId: string) => () => Promise<void>;
}

/** Serialized with creation/workspace deletion. Retain proof of stopped processes across retries. */
export async function killTerminal(terminalId: string, workspaceId: string, runtimeId: unknown,
  confirmation: unknown, catalog: Catalog, dependencies: Dependencies): Promise<void> {
  resourceId(terminalId); resourceId(workspaceId); resourceId(runtimeId);
  if (confirmation !== terminalId) throw new Error('Explicit terminal kill confirmation is required');
  const previous = catalog.terminalDeletions?.find(item => item.terminalId === terminalId);
  if (previous && (previous.workspaceId !== workspaceId || previous.runtimeId !== runtimeId)) throw new Error('Terminal cleanup identity does not match');
  const terminal = catalog.terminals.find(item => item.id === terminalId);
  const identity = terminal ?? previous;
  if (!identity || identity.workspaceId !== workspaceId || identity.runtimeId !== runtimeId) throw new Error('Terminal identity does not match this workspace and runtime');
  if (previous?.phase === 'deleted') return;
  if (catalog.workspaceDeletions?.some(item => item.workspaceId === workspaceId)) throw new Error('Workspace deletion is in progress; finish deleting the workspace');
  if (!terminal) throw new Error('Terminal record is missing; cleanup was preserved for inspection');
  const { dataRoot, save } = dependencies;
  const directory = join(dataRoot, 'runtimes', terminal.runtimeId);
  for (const path of [join(dataRoot, 'runtimes'), directory]) {
    try { if (!lstatSync(path).isDirectory()) throw new Error('Runtime directory is a file or symlink; terminal was preserved'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  const phase = (value: TerminalDeletion['phase']) => {
    const next: Catalog = { ...catalog, terminalDeletions: [
      ...(catalog.terminalDeletions ?? []).filter(item => item.terminalId !== terminalId),
      { terminalId, workspaceId, runtimeId: terminal.runtimeId, phase: value },
    ] };
    save(next); catalog = next;
  };
  if (previous?.phase !== 'removing') {
    const stop = (dependencies.prepareStop ?? (id => prepareRuntimeCleanup(dataRoot, id, catalog)))(terminal.runtimeId);
    phase('stopping');
    try { await stop(); }
    catch (error) { throw new Error(`Kill could not finish. The terminal entry was retained; retry Kill to finish cleanup. ${String(error)}`); }
    phase('removing');
  }
  rmSync(directory, { recursive: true, force: true });
  catalog = { ...catalog, terminals: catalog.terminals.filter(item => item.id !== terminalId) };
  // Creation request IDs remain reserved: retrying an old create cannot resurrect killed work.
  phase('deleted');
}
