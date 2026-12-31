export type EntryKind = "directory" | "file" | "symlink" | "special";
export interface FileEntry { path: string; name: string; kind: EntryKind; targetKind?: "directory" | "file"; size: number; modifiedAt: string; unavailable?: string }
export interface Bookmark { path: string; name: string; kind: "directory" | "file" }
export interface RecentFile { path: string; name: string; openedAt: string }
export type FileViewMode = "details" | "list" | "icons";
export interface FilePreferences { view: FileViewMode; showHidden: boolean; historyLimit: number }
export interface FileLibrary {
  version: 1; bookmarks: Bookmark[]; recent: RecentFile[]; preferences: FilePreferences;
}
export interface DirectoryListing { root: string; path: string; parent: string; scope: string; entries: FileEntry[]; truncated: boolean }
export const defaultFileLibrary = (): FileLibrary => ({ version: 1, bookmarks: [], recent: [], preferences: { view: "details", showHidden: false, historyLimit: 20 } });
export function rememberFile(state: FileLibrary, path: string, name: string, openedAt: string): FileLibrary {
  return { ...state, recent: [{ path, name, openedAt }, ...state.recent.filter(item => item.path !== path)].slice(0, state.preferences.historyLimit) };
}
export function validFileName(name: unknown): string {
  if (typeof name !== "string" || !name.trim() || name === "." || name === ".." || /[/\\\x00-\x1f\x7f]/.test(name) || new TextEncoder().encode(name).length > 255) throw new Error("Use a name of 1–255 bytes without slashes or control characters.");
  return name;
}
export function sortEntries(entries: readonly FileEntry[], field: "name" | "size" | "modifiedAt", descending = false): FileEntry[] {
  return [...entries].sort((a, b) => {
    if ((a.kind === "directory") !== (b.kind === "directory")) return a.kind === "directory" ? -1 : 1;
    const order = field === "size" ? a.size - b.size : field === "modifiedAt" ? a.modifiedAt.localeCompare(b.modifiedAt) : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    return (order || a.path.localeCompare(b.path)) * (descending ? -1 : 1);
  });
}

/** Remote paths come from the host, never from the browser's operating system.
 * Matching is deliberately case-sensitive: Windows directories can opt into case
 * sensitivity, and the host returns canonical spelling for stored file identities.
 */
function windows(path: string) { return /^(?:[a-z]:[\\/]|\\\\)/i.test(path); }
export function hostPathName(path: string): string {
  return path.split(windows(path) ? /[\\/]/ : '/').filter(Boolean).at(-1) || path;
}
/** Parent of a host file path, retaining its native separator and root. */
export function hostFileParent(path: string): string | undefined {
  const separator = windows(path) ? Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) : path.lastIndexOf('/');
  return separator < 0 ? undefined : path.slice(0, separator + 1);
}
/** null means unrelated; an empty string means the same path. */
export function hostPathRelative(parent: string, path: string): string | null {
  const win = windows(parent);
  if (win !== windows(path)) return null;
  const normalize = (value: string) => (win ? value.replaceAll('\\', '/') : value).replace(/\/+$/, '');
  const base = normalize(parent), target = normalize(path);
  if (target === base) return '';
  return target.startsWith(base + '/') ? target.slice(base.length + 1) : null;
}
export function hostPathJoin(parent: string, relative: string): string {
  if (!relative) return parent;
  const separator = windows(parent) && parent.includes('\\') ? '\\' : '/';
  const suffix = windows(parent) ? relative.replaceAll('/', separator) : relative;
  const tail = windows(parent) ? /[\\/]+$/ : /\/+$/;
  return parent.replace(tail, '') + separator + suffix;
}
export function hostPathBreadcrumbs(scope: string, path: string): { name: string; path: string }[] {
  const relative = hostPathRelative(scope, path);
  if (!relative) return [];
  const parts = relative.split('/');
  return parts.map((name, index) => ({ name, path: hostPathJoin(scope, parts.slice(0, index + 1).join('/')) }));
}
/** Only passive audio/video formats may be served inline. */
export function mediaType(path: string) {
  switch (path.slice(path.lastIndexOf('.')).toLowerCase()) {
    case '.mp4': case '.m4v': return 'video/mp4';
    case '.mp3': return 'audio/mpeg';
    case '.m4a': return 'audio/mp4';
    case '.wav': return 'audio/wav';
    default: return undefined;
  }
}

export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export interface WorkspaceAttachment { path: string; size: number }
