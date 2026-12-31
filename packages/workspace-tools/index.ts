/**
 * Each workspace's sidebar arrangement. The tool states, views and active tab belong to AppHubs, which older versions
 * had: hosts still store them, so a client that hasn't been reloaded keeps working, but nothing reads them now.
 */
export type AppHubMode = 'stacked' | 'tabs' | 'ungrouped';
/** New choices store one mode; legacy visibility entries remain readable. */
export type WorkspaceToolState = { mode: AppHubMode; enabled?: never } | { enabled: boolean; mode?: never };
export type AppHubView = 'stacked' | 'tabs';
export interface SidebarLayout {
  order: string[]; heights: Record<string, number>;
  /** Legacy workspace-wide default; individual choices override it. */
  view?: AppHubView;
  views?: Record<string, AppHubView>;
  activeHub?: string;
}
export interface WorkspaceToolSettings { version: 1; revision: number; tools: Record<string, WorkspaceToolState>; sidebar?: SidebarLayout }
export const MIN_SIDEBAR_HEIGHT = 96;
export const MAX_SIDEBAR_HEIGHT = 4000;
export const MAX_SIDEBAR_ITEMS = 512;
/** Resource identities are separate from hub/plugin IDs and survive closing/reopening a view. */
export function sidebarItemId(resourceId: string): string {
  if (!resourceId || resourceId.length > 1024) throw new Error('Invalid sidebar resource ID.');
  return `item:${resourceId}`;
}
function sidebarSectionId(value: unknown): string {
  if (typeof value === 'string' && value.startsWith('item:')) return sidebarItemId(value.slice(5));
  return workspaceToolId(value);
}
export const emptySidebarLayout = (): SidebarLayout => ({ order: [], heights: {} });
export function parseSidebarLayout(value: unknown): SidebarLayout {
  const layout = value as SidebarLayout;
  if (!layout || !Array.isArray(layout.order) || layout.order.length > MAX_SIDEBAR_ITEMS || new Set(layout.order).size !== layout.order.length
    || !layout.heights || typeof layout.heights !== 'object' || Array.isArray(layout.heights) || Object.keys(layout.heights).length > 128) throw new Error('Invalid sidebar layout.');
  const heights: Record<string, number> = {};
  for (const [id, height] of Object.entries(layout.heights)) {
    if (!Number.isInteger(height) || height < MIN_SIDEBAR_HEIGHT || height > MAX_SIDEBAR_HEIGHT) throw new Error('Invalid sidebar height.');
    heights[workspaceToolId(id)] = height;
  }
  if (layout.view !== undefined && layout.view !== 'stacked' && layout.view !== 'tabs') throw new Error('Invalid AppHub view.');
  const views: Record<string, AppHubView> = {};
  if (layout.views !== undefined) {
    if (!layout.views || typeof layout.views !== 'object' || Array.isArray(layout.views) || Object.keys(layout.views).length > 128) throw new Error('Invalid AppHub views.');
    for (const [id, view] of Object.entries(layout.views)) {
      if (view !== 'stacked' && view !== 'tabs') throw new Error('Invalid AppHub view.');
      views[workspaceToolId(id)] = view;
    }
  }
  return { order: layout.order.map(sidebarSectionId), heights,
    ...(layout.views === undefined ? {} : { views }),
    ...(layout.view === undefined ? {} : { view: layout.view }),
    ...(layout.activeHub === undefined ? {} : { activeHub: workspaceToolId(layout.activeHub) }) };

}
/** Keep hidden/unknown sections in storage; append newly installed sections in registry order. */
export function sidebarOrder(ids: readonly string[], layout: SidebarLayout): string[] {
  return [...layout.order.filter(id => ids.includes(id)), ...ids.filter(id => !layout.order.includes(id))];
}
export type SidebarChange = { kind: 'hub-view'; id: string; view: AppHubView } | { kind: 'view'; view: 'stacked' | 'tabs' } | { kind: 'select'; id: string } | { kind: 'resize'; id: string; height: number | null }
  | { kind: 'move'; id: string; targetId: string; placement: 'before' | 'after'; ids: string[] };
export function changeSidebar(layout: SidebarLayout, change: SidebarChange): SidebarLayout {
  if (change.kind === 'hub-view') return parseSidebarLayout({ ...layout, views: { ...layout.views, [workspaceToolId(change.id)]: change.view } });
  if (change.kind === 'view') return parseSidebarLayout({ ...layout, view: change.view });
  if (change.kind === 'select') return parseSidebarLayout({ ...layout, activeHub: workspaceToolId(change.id) });
  const id = sidebarSectionId(change.id);
  if (change.kind === 'resize') {
    const heights = { ...layout.heights };
    if (change.height === null) delete heights[id]; else heights[id] = change.height;
    return parseSidebarLayout({ ...layout, heights });
  }
  if (change.kind !== 'move' || !['before', 'after'].includes(change.placement) || !Array.isArray(change.ids)
    || change.ids.length > MAX_SIDEBAR_ITEMS || new Set(change.ids).size !== change.ids.length) throw new Error('Invalid sidebar move.');
  const ids = change.ids.map(sidebarSectionId), targetId = sidebarSectionId(change.targetId);
  if (!ids.includes(id) || !ids.includes(targetId)) throw new Error('Sidebar section is unavailable.');
  if (id === targetId) return layout;
  const order = [...layout.order, ...ids.filter(id => !layout.order.includes(id))].filter(other => other !== id);
  order.splice(order.indexOf(targetId) + (change.placement === 'after' ? 1 : 0), 0, id);
  return parseSidebarLayout({ ...layout, order });
}
export const MAX_WORKSPACE_TOOLS = 64;
export const defaultWorkspaceToolSettings = (): WorkspaceToolSettings => ({ version: 1, revision: 0, tools: {} });
/** Tool IDs are stored in settings and window layouts; never rename one without a migration. */
export function workspaceToolId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(value)) throw new Error('Invalid workspace tool ID.');
  return value;
}
/** Hosts keep IDs they don't know, so a client with newer plugins never loses another client's choices. */
export function parseWorkspaceToolStates(value: unknown): Record<string, WorkspaceToolState> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid workspace tool settings.');
  const entries = Object.entries(value);
  if (entries.length > MAX_WORKSPACE_TOOLS) throw new Error('Too many workspace tool settings.');
  const result: Record<string, WorkspaceToolState> = {};
  for (const [id, state] of entries) {
    if (!state || typeof state !== 'object' || Array.isArray(state) || Object.keys(state).length !== 1) throw new Error('Invalid workspace tool settings.');
    const choice = state as WorkspaceToolState;
    if (choice.mode !== undefined) {
      if (!['stacked', 'tabs', 'ungrouped'].includes(choice.mode)) throw new Error('Invalid AppHub mode.');
      result[workspaceToolId(id)] = { mode: choice.mode };
    } else {
      if (typeof choice.enabled !== 'boolean') throw new Error('Invalid workspace tool settings.');
      result[workspaceToolId(id)] = { enabled: choice.enabled };
    }
  }
  return result;
}
export function parseWorkspaceToolSettings(value: unknown): WorkspaceToolSettings {
  const saved = value as WorkspaceToolSettings;
  if (saved?.version !== 1 || !Number.isSafeInteger(saved.revision) || saved.revision < 0) throw new Error('Invalid workspace tool settings.');
  return { version: 1, revision: saved.revision, tools: parseWorkspaceToolStates(saved.tools),
    ...(saved.sidebar === undefined ? {} : { sidebar: parseSidebarLayout(saved.sidebar) }) };
}
