import { viffTitle } from '../../../../packages/viffs/index.ts';
import type { DescribedItem } from '../workspaces/open-items.ts';

/** Viff windows are `viff:<absolute host path>`; saved in layouts, so keep the format stable. */
export const viffWindowId = (path: string) => `viff:${path}`;
export const viffWindowPath = (resourceId: string) => resourceId.startsWith('viff:') && resourceId.length > 5 ? resourceId.slice(5) : null;
/** The app's start window: create a viff or open one. Saved in layouts like the others. */
export const VIFF_START_WINDOW = 'viff-start';
/** The folder name of a host path. Remote hosts may use Windows paths regardless of this browser's platform. */
export const hostBaseName = (path: string) => path.split(/^(?:[a-z]:[\\/]|\\\\)/i.test(path) ? /[\\/]/ : '/').filter(Boolean).at(-1) ?? path;
export function describeViffWindow(resourceId: string): DescribedItem {
  if (resourceId === VIFF_START_WINDOW) return { kind: 'tool', title: 'Viff editor', detail: 'New or open a viff' };
  const path = viffWindowPath(resourceId);
  return path === null ? { kind: 'unknown', title: 'Unavailable item', detail: resourceId } : { kind: 'tool', title: viffTitle(hostBaseName(path)), detail: path };
}
