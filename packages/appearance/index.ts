/** Backdrops behind the dashboard and workspace desktops. Built-in scenes are drawn by the client; images are stored by the host. */
export const BACKDROP_SCENES = ["horizon", "starfield", "circuit", "aurora", "hexgrid", "dots", "plain", "image"] as const;
export type BackdropScene = typeof BACKDROP_SCENES[number];
export interface Backdrop {
  scene: BackdropScene;
  /** Accent hue for built-in scenes, 0–359. */
  hue: number;
  /** How much the scene is darkened behind content, 0–90 percent. */
  dim: number;
  /** Slow drift of the scene's light; reduced-motion settings always stop it. */
  motion: boolean;
  /** For the `image` scene: the ID of an image stored on the same host. */
  imageId?: string;
}
export interface AppearanceSettings {
  version: 1; revision: number;
  dashboard: Backdrop;
  /** A workspace's own backdrop. Absent: it uses the dashboard's. */
  workspaces: Record<string, Backdrop>;
}
export const MAX_BACKDROP_IMAGE = 2_800_000;
export const defaultBackdrop = (): Backdrop => ({ scene: "aurora", hue: 186, dim: 0, motion: true });
export const defaultAppearance = (): AppearanceSettings => ({ version: 1, revision: 0, dashboard: defaultBackdrop(), workspaces: {} });

/** Image IDs are content hashes, so the same image is stored once. */
export function backdropImageId(value: unknown): string {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw new Error("Invalid backdrop image ID.");
  return value;
}
export function parseBackdrop(value: unknown): Backdrop {
  const input = value as Backdrop;
  if (!input || typeof input !== "object" || !BACKDROP_SCENES.includes(input.scene)
      || !Number.isInteger(input.hue) || input.hue < 0 || input.hue > 359
      || !Number.isInteger(input.dim) || input.dim < 0 || input.dim > 90 || typeof input.motion !== "boolean") throw new Error("Invalid backdrop.");
  if (input.scene === "image" ? input.imageId === undefined : input.imageId !== undefined) throw new Error("Only an image backdrop has an image.");
  return { scene: input.scene, hue: input.hue, dim: input.dim, motion: input.motion, ...(input.imageId === undefined ? {} : { imageId: backdropImageId(input.imageId) }) };
}
export function parseAppearance(value: unknown): AppearanceSettings {
  const input = value as AppearanceSettings;
  if (input?.version !== 1 || !Number.isSafeInteger(input.revision) || input.revision < 0 || !input.workspaces || typeof input.workspaces !== "object" || Array.isArray(input.workspaces)) throw new Error("Invalid appearance settings.");
  const workspaces: Record<string, Backdrop> = {};
  for (const [id, backdrop] of Object.entries(input.workspaces)) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(id)) throw new Error("Invalid appearance settings.");
    workspaces[id] = parseBackdrop(backdrop);
  }
  return { version: 1, revision: input.revision, dashboard: parseBackdrop(input.dashboard), workspaces };
}
/** Accepts only base64 raster or SVG data URLs; the client shows them as CSS images, where SVG scripts never run. */
export function parseBackdropImage(value: unknown): string {
  if (typeof value !== "string" || value.length > MAX_BACKDROP_IMAGE || !/^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/.test(value)) {
    throw new Error("Choose a PNG, JPEG, GIF, WebP or SVG image under 2 MB.");
  }
  return value;
}
