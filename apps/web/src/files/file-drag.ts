import { localStorage } from '../account.ts';
import type { FileEntry } from '../../../../packages/files/index.ts';

/** Items dragged out of a file browser. Paths belong to `workspaceId`'s host, which may be another machine, so they stay opaque here. */
export interface DraggedFiles { workspaceId: string; entries: Pick<FileEntry, 'path' | 'name' | 'kind' | 'size'>[] }
export type DraggedEntry = DraggedFiles['entries'][number];

const FILE_DRAG_TYPE = 'application/x-viffr-files', KEY_STORE = 'viffr.file-drag-key';
const randomKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
let pageKey: string | null = null;
/**
 * Any web page can start a drag with this type, naming any host path. Only this origin can read the
 * stored key, so a drag without it is ignored. Shared through storage so other tabs and windows can drop.
 */
function dragKey() {
  try {
    const stored = localStorage.getItem(KEY_STORE);
    if (stored) return stored;
    const created = randomKey();
    localStorage.setItem(KEY_STORE, created);
    return created;
  } catch { return pageKey ??= randomKey(); }
}
export const carriesFileDrag = (transfer: Pick<DataTransfer, 'types'>) => transfer.types.includes(FILE_DRAG_TYPE);
export function writeFileDrag(transfer: Pick<DataTransfer, 'setData' | 'effectAllowed'>, workspaceId: string, entries: readonly DraggedEntry[]) {
  transfer.effectAllowed = 'copy';
  transfer.setData(FILE_DRAG_TYPE, JSON.stringify({ key: dragKey(), workspaceId, entries: entries.map(({ path, name, kind, size }) => ({ path, name, kind, size })) }));
  transfer.setData('text/plain', entries.map(entry => entry.path).join('\n'));
}
/** The dragged items, or null if this drag didn't come from one of Viffr's file browsers. */
export function readFileDrag(transfer: Pick<DataTransfer, 'getData'>): DraggedFiles | null {
  try {
    const value = JSON.parse(transfer.getData(FILE_DRAG_TYPE)) as Partial<DraggedFiles> & { key?: unknown };
    if (value.key !== dragKey() || typeof value.workspaceId !== 'string' || !Array.isArray(value.entries)) return null;
    return { workspaceId: value.workspaceId, entries: value.entries };
  } catch { return null; }
}
