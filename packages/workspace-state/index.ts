import { WorkspaceCatalog, WORKSPACE_STORAGE_KEY } from '../workspaces/index.ts';
import type { WorkspaceRecord } from '../workspaces/index.ts';
import { LayoutStore, layoutKey } from '../window-state/index.ts';
import type { SavedLayout } from '../window-state/index.ts';

export interface WorkspaceIndex { version: 1; hostId: string; revision: number; workspaces: WorkspaceRecord[] }
export interface BrowserImport { importId: string; workspaces: WorkspaceRecord[]; layouts: { workspaceId: string; layout: SavedLayout }[] }
export interface ImportResult extends WorkspaceIndex { imported: number; retained: number; skipped: number }
export function parseWorkspaces(value: unknown): WorkspaceRecord[] {
  return new WorkspaceCatalog({ getItem: () => JSON.stringify({ version: 1, workspaces: value }), setItem: () => {} }, [], () => '', () => '').list();
}
export function parseLayout(value: unknown): SavedLayout {
  const saved = value as SavedLayout;
  // Revision zero is the explicit, unmodified empty layout on a new host workspace.
  if (saved?.version === 1 && saved.revision === 0 && Array.isArray(saved.windows) && saved.windows.length === 0) return { version: 1, revision: 0, windows: [] };
  return new LayoutStore({ getItem: () => JSON.stringify(value), setItem: () => {} }).load('', '');
}
/** Read-only legacy adapter: never removes or rewrites the user's browser backup. */
export function browserImport(getItem: (key: string) => string | null, importId: string): BrowserImport | null {
  const raw = getItem(WORKSPACE_STORAGE_KEY);
  const welcome: WorkspaceRecord = { id: 'getting-started', name: 'Getting started', hostId: 'browser-local', rootPath: '',
    description: 'Explore editors, Markdown, and floating windows with a few sample files.', createdAt: '2026-10-15T00:00:00.000Z', template: 'demo' };
  const workspaces = new WorkspaceCatalog({ getItem, setItem: () => {} }, raw === null && getItem(layoutKey(welcome.hostId, welcome.id)) !== null ? [welcome] : [], () => '', () => '').list();
  if (raw === null && workspaces.length === 0) return null;
  const store = new LayoutStore({ getItem, setItem: () => {} });
  return { importId, workspaces, layouts: workspaces.flatMap(workspace => {
    const layout = store.load(workspace.hostId, workspace.id);
    return layout.revision ? [{ workspaceId: workspace.id, layout }] : [];
  }) };
}
