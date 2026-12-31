import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureDirectory, readJson, writeJson } from "./storage.ts";
import { backdropImageId, defaultAppearance, parseAppearance, parseBackdrop, parseBackdropImage } from "../../packages/appearance/index.ts";
import type { AppearanceSettings } from "../../packages/appearance/index.ts";
import { WorkspaceStateError } from "./workspaces/store.ts";

/** Unreferenced images are kept this long, so an upload survives until the settings that use it are saved. */
const IMAGE_GRACE_MS = 60 * 60 * 1000;

/** Dashboard and workspace backdrops for this host, in appearance.json, with images in backdrops/. Call mutations inside the host mutation queue. */
export class AppearanceStore {
  private readonly path: string;
  private readonly images: string;
  constructor(dataRoot: string) { this.path = join(dataRoot, "appearance.json"); this.images = join(dataRoot, "backdrops"); }
  list(): AppearanceSettings {
    let saved: unknown;
    try { saved = readJson(this.path); } catch { saved = undefined; }
    if (saved === null && !existsSync(this.path)) return defaultAppearance();
    // A file that exists but can't be parsed is reported, never replaced with defaults.
    try { return parseAppearance(saved); }
    catch { throw new Error("Appearance settings could not be read. Existing data has been preserved; restore appearance.json from a backup."); }
  }
  /** Sets the dashboard backdrop, or a workspace's own (`null` returns it to the dashboard's). Drops entries for workspaces that no longer exist. */
  save(value: Record<string, unknown>, existingWorkspaces: readonly string[]): AppearanceSettings {
    const current = this.list();
    if (value.revision !== current.revision) throw new WorkspaceStateError("Appearance changed on another connection. The latest settings are shown; try again.", 409);
    const next: AppearanceSettings = { ...current, revision: current.revision + 1, workspaces: Object.fromEntries(Object.entries(current.workspaces).filter(([id]) => existingWorkspaces.includes(id))) };
    if (value.workspaceId === undefined) next.dashboard = parseBackdrop(value.backdrop);
    else {
      const id = String(value.workspaceId);
      if (!existingWorkspaces.includes(id)) throw new WorkspaceStateError("Workspace no longer exists on this host.", 404);
      if (value.backdrop === null) delete next.workspaces[id]; else next.workspaces[id] = parseBackdrop(value.backdrop);
    }
    for (const backdrop of [next.dashboard, ...Object.values(next.workspaces)]) if (backdrop.imageId && !existsSync(this.imagePath(backdrop.imageId))) throw new Error("That backdrop image is no longer on this host. Choose it again.");
    writeJson(this.path, next);
    this.prune(next);
    return next;
  }
  private imagePath(id: string) { return join(this.images, `${backdropImageId(id)}.txt`); }
  image(id: string): { src: string } {
    try { return { src: readFileSync(this.imagePath(id), "utf8") }; }
    catch { throw new WorkspaceStateError("Backdrop image not found.", 404); }
  }
  storeImage(value: unknown): { id: string } {
    const src = parseBackdropImage(value), id = createHash("sha256").update(src).digest("hex");
    ensureDirectory(this.images);
    const path = this.imagePath(id);
    if (!existsSync(path)) { const temporary = `${path}.${randomUUID()}.tmp`; writeFileSync(temporary, src, { mode: 0o600 }); renameSync(temporary, path); }
    return { id };
  }
  private prune(settings: AppearanceSettings) {
    const used = new Set([settings.dashboard, ...Object.values(settings.workspaces)].flatMap(backdrop => backdrop.imageId ? [backdrop.imageId] : []));
    let names: string[] = [];
    try { names = readdirSync(this.images); } catch { return; }
    for (const name of names) {
      const match = /^([a-f0-9]{64})\.txt$/.exec(name), path = join(this.images, name);
      try { if (match && !used.has(match[1]!) && Date.now() - statSync(path).mtimeMs > IMAGE_GRACE_MS) rmSync(path, { force: true }); } catch { /* Retried on the next save. */ }
    }
  }
}
