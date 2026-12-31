import { hostFilePath, fileWindowApp, describeFileWindow } from '../files/file-windows.ts';
import type { DescribedItem } from '../workspaces/open-items.ts';
import type { AppRules } from '../apps/rules.ts';
export const WEB_APPS_START = 'web-apps';
export const webAppWindowId = (path: string) => `web-app:${path}`;
export const webAppPath = (id: string) => id.startsWith('web-app:') ? id.slice(8) || null : hostFilePath(id);
export function ownsWebAppWindow(id: string, rules: AppRules) {
  if (id === WEB_APPS_START || (id.startsWith('web-app:') && !!webAppPath(id))) return true;
  const explicit = fileWindowApp(id);
  if (explicit) return explicit === 'viffr-app';
  const path = hostFilePath(id);
  return path !== null && rules.fileApp(describeFileWindow(id, []).title) === 'viffr-app';
}
export function describeWebAppWindow(id: string, entries: readonly { path: string; name: string; app?: { description: string; url?: string }; error?: string }[] = []): DescribedItem {
  if (id === WEB_APPS_START) return { kind: 'tool', title: 'Web apps', detail: 'Local and hosted tools in this workspace' };
  const path = webAppPath(id), entry = entries.find(item => item.path === path);
  return { kind: 'tool', title: entry?.name ?? describeFileWindow(`host-file:${path ?? id}`, []).title.replace(/\.vapp$/i, ''), detail: entry?.error || entry?.app?.description || entry?.app?.url || path || id };
}
