import type { DescribedItem } from '../workspaces/open-items.ts';
import { parseUntitledWindowId } from './untitled.ts';

export const FILE_BROWSER_WINDOW = 'file-browser';
export const hostFileWindowId = (path: string) => `host-file:${path}`;
/** Explicit app choice is part of the saved window, without changing extension associations. */
export const appFileWindowId = (appId: string, path: string) => `app-file:${appId}:${path}`;
export const fileWindowApp = (resourceId: string) => /^app-file:([a-z][a-z0-9-]*):/.exec(resourceId)?.[1] ?? null;
export const hostFilePath = (resourceId: string) => resourceId.startsWith('host-file:') ? resourceId.slice('host-file:'.length)
  : fileWindowApp(resourceId) ? resourceId.slice(`app-file:${fileWindowApp(resourceId)}:`.length) : null;
/** Demo workspaces' sample files use their bare IDs as resource IDs. */
export function ownsFileWindow(resourceId: string, demoFiles: readonly { id: string }[]) {
  return resourceId === FILE_BROWSER_WINDOW || hostFilePath(resourceId) !== null || parseUntitledWindowId(resourceId) !== null || demoFiles.some(file => file.id === resourceId);
}
export function describeFileWindow(resourceId: string, demoFiles: readonly { id: string; name: string; path: string }[]): DescribedItem {
  if (resourceId === FILE_BROWSER_WINDOW) return { kind: 'browser', title: 'Files', detail: 'File browser' };
  const untitled = parseUntitledWindowId(resourceId);
  if (untitled) return { kind: 'file', title: untitled.name, detail: 'New file · not saved yet' };
  const path = hostFilePath(resourceId);
  if (path !== null) {
    // Remote hosts may use Windows paths regardless of this browser's platform.
    const windowsPath = /^(?:[a-z]:[\\/]|\\\\)/i.test(path);
    return { kind: 'file', title: path.split(windowsPath ? /[\\/]/ : '/').at(-1) || path, detail: path };
  }
  const file = demoFiles.find(item => item.id === resourceId);
  return { kind: file ? 'file' : 'unknown', title: file?.name ?? 'Unavailable item', detail: file?.path ?? resourceId };
}
