export interface Bounds { x: number; y: number; width: number; height: number }
export interface Viewport { width: number; height: number }
export type WindowMode = "floating" | "left" | "right" | "maximized";
/** Title-bar double clicks use equal left, center, and right thirds. */
export function titleBarSnapMode(offset: number, width: number): WindowMode {
  if (!Number.isFinite(offset) || !Number.isFinite(width) || width <= 0) throw new Error("Invalid title bar dimensions");
  return offset < width / 3 ? "left" : offset < width * 2 / 3 ? "maximized" : "right";
}
export interface WindowState {
  id: string;
  resourceId: string;
  bounds: Bounds;
  floatingBounds: Bounds;
  mode: WindowMode;
  /** Preferred divider position as a fraction of desktop width for left/right snaps. */
  snapRatio?: number;
  /** Hidden from the desktop and shown in its app's sidebar block. Older clients ignore it and show the window. */
  minimized?: boolean;
}
export interface LayoutStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
const restored = (window: WindowState): WindowState => { if (!window.minimized) return window; const { minimized: _, ...rest } = window; return rest; };
/** Change stacking order without reopening a view or changing its saved geometry. Raising a minimized window restores it. */
export function raiseWindow(windows: WindowState[], id: string): WindowState[] {
  const target = windows.find(window => window.id === id);
  return !target || (windows.at(-1)?.id === id && !target.minimized) ? windows : [...windows.filter(window => window.id !== id), restored(target)];
}
/** Hides a window without closing it; it keeps its geometry and place in the saved layout. */
export function minimizeWindow(windows: WindowState[], id: string): WindowState[] {
  return windows.some(window => window.id === id && !window.minimized) ? windows.map(window => window.id === id ? { ...window, minimized: true } : window) : windows;
}
/** The window the user sees on top: the last one that isn't minimized. */
export const frontWindow = (windows: readonly WindowState[]) => windows.findLast(window => !window.minimized);
export interface SavedLayout { version: 1; revision: number; windows: WindowState[] }
export function layoutKey(hostId: string, workspaceId: string): string {
  return `workspace-framework.layout.v1:${JSON.stringify([hostId, workspaceId])}`;
}
function validBounds(value: unknown): value is Bounds {
  if (!value || typeof value !== "object") return false;
  const bounds = value as Bounds;
  return [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)
    && bounds.x >= 0 && bounds.y >= 0 && bounds.width > 0 && bounds.height > 0;
}
function validateWindows(value: unknown): asserts value is WindowState[] {
  if (!Array.isArray(value) || value.length > 256) throw new Error("Invalid saved window list.");
  const ids = new Set<string>(), resources = new Set<string>();
  for (const window of value) {
    if (!window || typeof window !== "object" || typeof window.id !== "string" || !window.id || window.id.length > 256
      || typeof window.resourceId !== "string" || !window.resourceId || window.resourceId.length > 1024
      || ids.has(window.id) || resources.has(window.resourceId)
      || !["floating", "left", "right", "maximized"].includes(window.mode) || (window.minimized !== undefined && typeof window.minimized !== "boolean")
      || (window.snapRatio !== undefined && (!Number.isFinite(window.snapRatio) || window.snapRatio <= 0 || window.snapRatio >= 1))
      || !validBounds(window.bounds) || !validBounds(window.floatingBounds)) throw new Error("Invalid saved window state.");
    ids.add(window.id); resources.add(window.resourceId);
  }
}
/** Per-workspace storage avoids overwriting layouts belonging to other workspaces. */
export class LayoutStore {
  private readonly storage: LayoutStorage;
  constructor(storage: LayoutStorage) { this.storage = storage; }
  load(hostId: string, workspaceId: string): SavedLayout {
    const raw = this.storage.getItem(layoutKey(hostId, workspaceId));
    if (raw === null) return { version: 1, revision: 0, windows: [] };
    try {
      const saved = JSON.parse(raw) as SavedLayout;
      if (!saved || saved.version !== 1 || !Number.isSafeInteger(saved.revision) || saved.revision < 1) throw new Error("Unsupported layout format");
      validateWindows(saved.windows);
      return saved;
    } catch { throw new Error("Saved layout could not be read. Existing data has been preserved."); }
  }
  save(hostId: string, workspaceId: string, windows: readonly WindowState[], expectedRevision: number): SavedLayout {
    validateWindows(windows);
    const previous = this.load(hostId, workspaceId);
    if (previous.revision !== expectedRevision) throw new Error("This layout changed in another tab. Reopen the workspace before changing its layout.");
    const saved: SavedLayout = { version: 1, revision: previous.revision + 1, windows: [...windows] };
    // Serialization also detaches returned bounds from mutable caller objects.
    const encoded = JSON.stringify(saved);
    try { this.storage.setItem(layoutKey(hostId, workspaceId), encoded); }
    catch { throw new Error("Could not save the layout. Check browser storage; the last saved arrangement has been kept."); }
    return JSON.parse(encoded) as SavedLayout;
  }
}
function validate(viewport: Viewport): void {
  if (!Number.isFinite(viewport.width) || !Number.isFinite(viewport.height)
      || viewport.width <= 0 || viewport.height <= 0) throw new Error("Invalid viewport");
}
export function clampBounds(bounds: Bounds, viewport: Viewport): Bounds {
  validate(viewport);
  if (!Object.values(bounds).every(Number.isFinite)) throw new Error("Invalid window bounds");
  const width = Math.min(Math.max(bounds.width, 240), viewport.width);
  const height = Math.min(Math.max(bounds.height, 180), viewport.height);
  return { x: Math.max(0, Math.min(bounds.x, viewport.width - width)),
    y: Math.max(0, Math.min(bounds.y, viewport.height - height)), width, height };
}
export function arrange(window: WindowState, mode: WindowMode, viewport: Viewport): WindowState {
  validate(viewport);
  const floatingBounds = window.mode === "floating" ? { ...window.bounds } : { ...window.floatingBounds };
  let bounds: Bounds;
  if (mode === "floating") bounds = clampBounds(floatingBounds, viewport);
  else {
    const ratio = mode === window.mode ? window.snapRatio ?? 0.5 : 0.5;
    const minimum = Math.min(240, viewport.width / 2);
    const preferred = window.snapRatio !== undefined && mode === window.mode ? Math.round(viewport.width * ratio) : Math.floor(viewport.width / 2);
    const leftWidth = Math.floor(Math.max(minimum, Math.min(viewport.width - minimum, preferred)));
    bounds = { x: mode === "right" ? leftWidth : 0, y: 0,
      width: mode === "maximized" ? viewport.width : mode === "left" ? leftWidth : viewport.width - leftWidth,
      height: viewport.height };
  }
  const { snapRatio, ...rest } = window;
  return { ...rest, floatingBounds, bounds, mode, ...(mode === window.mode && snapRatio !== undefined ? { snapRatio } : {}) };
}
/** Drag coordinates are relative to the desktop; keep the grabbed title point under the pointer when restoring. */
export function moveWindow(window: WindowState, start: { x: number; y: number }, pointer: { x: number; y: number }, viewport: Viewport): WindowState {
  const restored = arrange(window, "floating", viewport);
  const fraction = Math.max(0, Math.min(1, (start.x - window.bounds.x) / window.bounds.width));
  const bounds = clampBounds({ ...restored.bounds,
    x: window.mode === "floating" ? window.bounds.x + pointer.x - start.x : pointer.x - restored.bounds.width * fraction,
    y: window.mode === "floating" ? window.bounds.y + pointer.y - start.y : pointer.y - (start.y - window.bounds.y),
  }, viewport);
  return { ...restored, bounds, floatingBounds: { ...bounds } };
}
export function openWindow(windows: readonly WindowState[], resourceId: string, id: string, viewport: Viewport): WindowState[] {
  const existing = windows.find(window => window.resourceId === resourceId);
  if (existing) return [...windows.filter(window => window.id !== existing.id), restored(existing)];
  if (windows.some(window => window.id === id)) throw new Error("Duplicate window ID");
  const bounds = clampBounds({ x: 28 + windows.length * 24, y: 24 + windows.length * 24, width: 680, height: 440 }, viewport);
  return [...windows, { id, resourceId, bounds, floatingBounds: bounds, mode: "floating" }];
}

export interface WindowDivider {
  id: string;
  axis: 'x' | 'y';
  position: number;
  segments: { start: number; end: number }[];
  before: string[];
  after: string[];
}
const gapLimit = 12;
/** Find shared edges in displayed geometry, including grids and T junctions. */
export function windowDividers(windows: readonly WindowState[]): WindowDivider[] {
  const visible = windows.filter(window => !window.minimized);
  const result: WindowDivider[] = [];
  for (const axis of ['x', 'y'] as const) {
    const size = axis === 'x' ? 'width' : 'height', cross = axis === 'x' ? 'y' : 'x', crossSize = axis === 'x' ? 'height' : 'width';
    const edges: WindowDivider[] = [];
    visible.forEach((a, ai) => visible.forEach((b, bi) => {
      if (ai === bi) return;
      const gap = b.bounds[axis] - (a.bounds[axis] + a.bounds[size]);
      const start = Math.max(a.bounds[cross], b.bounds[cross]);
      const end = Math.min(a.bounds[cross] + a.bounds[crossSize], b.bounds[cross] + b.bounds[crossSize]);
      if (gap < 0 || gap > gapLimit || end - start < 24) return;
      const position = b.bounds[axis] - gap / 2;
      let segments = [{ start, end }];
      // A divider must never steal pointer input from a window covering the seam.
      visible.forEach((cover, ci) => {
        if (ci <= Math.min(ai, bi) || cover === a || cover === b
          || cover.bounds[axis] >= position + 4 || cover.bounds[axis] + cover.bounds[size] <= position - 4) return;
        const from = cover.bounds[cross], to = from + cover.bounds[crossSize];
        segments = segments.flatMap(segment => to <= segment.start || from >= segment.end ? [segment]
          : [{ start: segment.start, end: Math.min(segment.end, from) }, { start: Math.max(segment.start, to), end: segment.end }].filter(part => part.end - part.start >= 24));
      });
      if (segments.length) edges.push({ id: '', axis, position, segments, before: [a.id], after: [b.id] });
    }));
    // Connected collinear edges form one divider, so stacked neighbors move together.
    while (edges.length) {
      const group = edges.shift()!;
      let joined = true;
      while (joined) {
        joined = false;
        for (let i = edges.length - 1; i >= 0; i--) {
          const edge = edges[i]!;
          if (Math.abs(group.position - edge.position) > 0.5) continue;
          if (![...edge.before, ...edge.after].some(id => [...group.before, ...group.after].includes(id))
            && !edge.segments.some(a => group.segments.some(b => a.start <= b.end + gapLimit && b.start <= a.end + gapLimit))) continue;
          group.before = [...new Set([...group.before, ...edge.before])];
          group.after = [...new Set([...group.after, ...edge.after])];
          group.segments.push(...edge.segments);
          edges.splice(i, 1); joined = true;
        }
      }
      group.segments.sort((a, b) => a.start - b.start);
      group.segments = group.segments.reduce<typeof group.segments>((parts, part) => {
        const last = parts.at(-1);
        if (last && part.start <= last.end) last.end = Math.max(last.end, part.end);
        else parts.push({ ...part });
        return parts;
      }, []);
      group.id = `${axis}:${group.before.sort().join(',')}:${group.after.sort().join(',')}`;
      result.push(group);
    }
  }
  return result;
}

export function dividerLimits(windows: readonly WindowState[], divider: WindowDivider) {
  const size = divider.axis === 'x' ? 'width' : 'height', minimum = divider.axis === 'x' ? 240 : 180;
  const room = (ids: string[]) => Math.min(...windows.filter(window => ids.includes(window.id)).map(window => Math.max(0, window.bounds[size] - minimum)));
  return { min: -room(divider.before), max: room(divider.after) };
}

/** Resize both sides atomically, retaining gaps, outer edges and floating restore positions. */
export function resizeDivider(windows: readonly WindowState[], divider: WindowDivider, delta: number, viewport: Viewport): WindowState[] {
  if (!Number.isFinite(delta)) throw new Error('Invalid divider movement');
  const limits = dividerLimits(windows, divider);
  delta = Math.max(limits.min, Math.min(limits.max, Math.round(delta)));
  const axis = divider.axis, size = axis === 'x' ? 'width' : 'height';
  return windows.map(window => {
    const before = divider.before.includes(window.id), after = divider.after.includes(window.id);
    if ((!before && !after) || delta === 0) return window;
    const bounds = { ...window.bounds, [axis]: window.bounds[axis] + (after ? delta : 0), [size]: window.bounds[size] + (before ? delta : -delta) };
    if (axis === 'x' && (window.mode === 'left' || window.mode === 'right')) {
      return { ...window, bounds, snapRatio: (window.mode === 'left' ? bounds.width : bounds.x) / viewport.width };
    }
    return { ...window, bounds, floatingBounds: bounds };
  });
}
