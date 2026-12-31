import type { Bounds, SavedLayout, WindowState } from '../../../packages/window-state/index.ts';
import type { HostCall } from './transport.ts';

export interface WindowPlacement { terminalId: string; bounds?: Bounds; minimized?: boolean; visible?: boolean }
/** Patch only selected terminal views, retaining other apps and their stacking order. */
export function placeTerminalWindows(layout: SavedLayout, placements: WindowPlacement[]): WindowState[] {
  let windows = [...layout.windows];
  for (const [index, placement] of placements.entries()) {
    const resourceId = `terminal:${placement.terminalId}`;
    if (placement.visible === false) { windows = windows.filter(window => window.resourceId !== resourceId); continue; }
    const existing = windows.find(window => window.resourceId === resourceId);
    const offset = 24 * (index % 8);
    const bounds = placement.bounds ?? existing?.bounds ?? { x: 28 + offset, y: 24 + offset, width: 680, height: 440 };
    const window: WindowState = { id: existing?.id ?? resourceId, resourceId,
      bounds, floatingBounds: placement.bounds ? bounds : existing?.floatingBounds ?? bounds,
      mode: placement.bounds ? 'floating' : existing?.mode ?? 'floating', minimized: placement.minimized ?? existing?.minimized ?? false };
    if (existing) windows = windows.map(item => item.resourceId === resourceId ? window : item);
    else windows.push(window);
  }
  if (windows.length > 256) throw new Error('A workspace can have at most 256 windows.');
  return windows;
}
export function gridPlacements(ids: string[], columns: number, bounds: Bounds, gap: number, minimized = false): WindowPlacement[] {
  const rows = Math.ceil(ids.length / columns);
  const width = (bounds.width - gap * (columns - 1)) / columns, height = (bounds.height - gap * (rows - 1)) / rows;
  if (width < 240 || height < 180) throw new Error('Grid cells must be at least 240 × 180 desktop pixels. Increase the grid bounds or reduce its size/gap.');
  return ids.map((terminalId, index) => ({ terminalId, minimized, bounds: {
    x: bounds.x + (index % columns) * (width + gap), y: bounds.y + Math.floor(index / columns) * (height + gap), width, height,
  } }));
}
export async function saveWindows(call: HostCall, workspaceId: string, placements: WindowPlacement[], operationId: string, revision?: number) {
  const path = `/api/workspace-state/layout?workspaceId=${workspaceId}`;
  const layout = await call<SavedLayout>(path);
  const windows = placeTerminalWindows(layout, placements);
  // A retry that already has the requested arrangement needs no new mutation.
  if (JSON.stringify(windows) === JSON.stringify(layout.windows)) return layout;
  return call<SavedLayout>(path, { windows, operationId, revision: revision ?? layout.revision });
}
