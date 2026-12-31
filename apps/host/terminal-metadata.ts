import { label, resourceId } from '../../packages/sessions/index.ts';
import type { Catalog } from './storage.ts';

/** Catalog-only mutation, serialized with terminal creation and deletion by the host. */
export function renameTerminal(terminalId: string, workspaceId: string, runtimeId: unknown,
  name: unknown, expectedName: unknown, catalog: Catalog, save: (next: Catalog) => void) {
  resourceId(terminalId); resourceId(workspaceId); resourceId(runtimeId);
  if (typeof name !== 'string' || typeof expectedName !== 'string') throw new Error('A terminal name and its previous name are required');
  const nextName = label(name, '');
  const terminal = catalog.terminals.find(item => item.id === terminalId);
  if (!terminal || terminal.workspaceId !== workspaceId || terminal.runtimeId !== runtimeId) throw new Error('Terminal identity does not match this workspace and runtime');
  if (catalog.workspaceDeletions?.some(item => item.workspaceId === workspaceId)
      || catalog.terminalDeletions?.some(item => item.terminalId === terminalId)) throw new Error('Deletion is in progress; this terminal cannot be renamed');
  if (terminal.name === nextName) return terminal;
  if (terminal.name !== expectedName) throw new Error('This terminal was renamed elsewhere. Close this dialog and try again.');
  const renamed = { ...terminal, name: nextName };
  save({ ...catalog, terminals: catalog.terminals.map(item => item.id === terminalId ? renamed : item) });
  return renamed;
}
