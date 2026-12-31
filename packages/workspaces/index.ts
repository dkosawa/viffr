import type { Workspace } from "../contracts/index.ts";

export interface WorkspaceRecord extends Workspace {
  /** Optional dashboard card artwork, stored on this workspace’s host. */
  theme?: WorkspaceTheme;
  description: string;
  createdAt: string;
  template: "empty" | "demo";
}
export interface WorkspaceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export const WORKSPACE_STORAGE_KEY = "workspace-framework.workspaces.v1";
/** A readable basename, never a path or workspace identity. Collisions belong to the host. */
export function workspaceDirectoryName(name: string): string {
  const normalized = name.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  // At most 240 UTF-8 bytes before a numeric suffix, even for non-Latin names.
  const basename = Array.from(normalized).slice(0, 60).join("").replace(/-+$/, "") || "workspace";
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(basename) ? `${basename}-workspace` : basename;
}
/** Legacy browser catalog adapter, retained for migration/validation. Live clients use the host workspace API. */
export class WorkspaceCatalog {
  private readonly storage: WorkspaceStorage;
  private readonly seed: readonly WorkspaceRecord[];
  private readonly newId: () => string;
  private readonly now: () => string;
  constructor(storage: WorkspaceStorage, seed: readonly WorkspaceRecord[], newId: () => string, now: () => string) {
    this.storage = storage; this.seed = seed; this.newId = newId; this.now = now;
  }
  list(): WorkspaceRecord[] {
    const raw = this.storage.getItem(WORKSPACE_STORAGE_KEY);
    if (raw === null) return this.seed.map(item => ({ ...item }));
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { throw new Error("Saved workspaces could not be read. Existing data has been preserved."); }
    if (!parsed || typeof parsed !== "object" || !("version" in parsed) || parsed.version !== 1 || !("workspaces" in parsed) || !Array.isArray(parsed.workspaces)) {
      throw new Error("Saved workspaces use an unsupported format. Existing data has been preserved.");
    }
    const ids = new Set<string>();
    for (const item of parsed.workspaces) {
      if (!item || typeof item !== "object" || typeof item.id !== "string" || !item.id || ids.has(item.id)
          || typeof item.name !== "string" || !item.name.trim() || item.name.length > 80
          || typeof item.description !== "string" || item.description.length > 500
          || typeof item.hostId !== "string" || typeof item.rootPath !== "string"
          || typeof item.createdAt !== "string" || !Number.isFinite(Date.parse(item.createdAt))
          || !["empty", "demo"].includes(item.template)) {
        throw new Error("Saved workspace data is invalid. Existing data has been preserved.");
      }
      if (item.theme !== undefined) parseWorkspaceTheme(item.theme);
      ids.add(item.id);
    }
    return parsed.workspaces as WorkspaceRecord[];
  }
  create(name: string, description: string): WorkspaceRecord {
    const normalizedName = name.trim(), normalizedDescription = description.trim();
    if (!normalizedName || normalizedName.length > 80) throw new Error("Use a workspace name between 1 and 80 characters.");
    if (normalizedDescription.length > 500) throw new Error("Keep the description to 500 characters or fewer.");
    const current = this.list();
    if (current.some(item => item.name.toLowerCase() === normalizedName.toLowerCase())) throw new Error("A workspace with this name already exists.");
    const id = this.newId();
    if (!id || current.some(item => item.id === id)) throw new Error("Could not allocate a unique workspace ID. Please try again.");
    const workspace: WorkspaceRecord = { id, name: normalizedName, description: normalizedDescription,
      hostId: "browser-local", rootPath: "", createdAt: this.now(), template: "empty" };
    try { this.storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify({ version: 1, workspaces: [...current, workspace] })); }
    catch { throw new Error("Could not save this workspace. Check that browser storage is available and has space."); }
    return workspace;
  }
  remove(id: string): void {
    const current = this.list();
    try { this.storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify({ version: 1, workspaces: current.filter(item => item.id !== id) })); }
    catch { throw new Error("Host data was deleted, but this browser could not remove the workspace card. Retry deletion to finish."); }
  }
  move(id: string, targetId: string, placement: "before" | "after"): void {
    // Read the latest catalog: an older dashboard must not discard newly created workspaces.
    const current = this.list();
    const moving = current.find(item => item.id === id);
    if (!moving || !current.some(item => item.id === targetId)) throw new Error("The workspace list changed. Refresh the dashboard and try again.");
    if (placement !== "before" && placement !== "after") throw new Error("Invalid workspace position.");
    if (id === targetId) return;
    const next = current.filter(item => item.id !== id);
    const index = next.findIndex(item => item.id === targetId) + (placement === "after" ? 1 : 0);
    next.splice(index, 0, moving);
    if (next.every((item, position) => item.id === current[position]?.id)) return;
    try { this.storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify({ version: 1, workspaces: next })); }
    catch { throw new Error("Could not save the workspace order. The previous order has been kept."); }
  }
}

export interface WorkspaceTheme { revision: number; imageId?: string; opacity: number }
export const DEFAULT_THEME_OPACITY = 21;
export const MAX_THEME_IMAGE = 2_800_000;
export function parseWorkspaceTheme(value: unknown): WorkspaceTheme {
  const theme = value as WorkspaceTheme;
  if (!theme || !Number.isSafeInteger(theme.revision) || theme.revision < 0
    || !Number.isInteger(theme.opacity) || theme.opacity < 4 || theme.opacity > 28
    || (theme.imageId !== undefined && (typeof theme.imageId !== 'string' || !/^[a-f0-9]{64}$/.test(theme.imageId)))) throw new Error('Invalid workspace theme.');
  return { revision: theme.revision, opacity: theme.opacity, ...(theme.imageId === undefined ? {} : { imageId: theme.imageId }) };
}
/** Embedded raster images only: no remote requests or executable document formats. */
export function parseThemeImage(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_THEME_IMAGE
    || !/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
    || value.slice(value.indexOf(',') + 1).length % 4 !== 0) throw new Error('Choose a PNG, JPEG, WebP or GIF image under 2 MB.');
  return value;
}
