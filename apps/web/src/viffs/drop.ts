import type { DirectoryListing } from '../../../../packages/files/index.ts';
import { carriesFileDrag, readFileDrag } from '../files/file-drag.ts';
import type { DraggedEntry, DraggedFiles } from '../files/file-drag.ts';
import { fileRequest } from '../files/api.ts';
import { localSource } from './upload.ts';
import type { DataSource } from './upload.ts';

/** More than this in one drop is almost certainly a mistake, such as a folder with its dependencies. */
export const MAX_DROP_FILES = 1000;
export interface Dropped { sources: DataSource[]; skipped: number }
const tooMany = () => new Error(`That’s more than ${MAX_DROP_FILES.toLocaleString()} files. Drop fewer at a time.`);

export const skippedNote = (skipped: number) => skipped ? `${skipped} ${skipped === 1 ? 'link or special file wasn’t' : 'links or special files weren’t'} added.` : '';
/**
 * Says the drop will be taken. Asking for an operation the source doesn't offer makes the browser cancel the drop with no
 * event at all, and file managers may offer only a move, so this picks one it does offer. Either way a viff only ever reads the file.
 */
export function acceptDrop(transfer: Pick<DataTransfer, 'effectAllowed' | 'dropEffect'>) {
  const allowed = transfer.effectAllowed;
  transfer.dropEffect = /copy|all|uninitialized/i.test(allowed) ? 'copy' : /move/i.test(allowed) ? 'move' : /link/i.test(allowed) ? 'link' : 'none';
}
export const hasDroppedFiles = (transfer: Pick<DataTransfer, 'types'>) => transfer.types.includes('Files') || carriesFileDrag(transfer);

export interface HostFiles {
  list: (workspaceId: string, path: string) => Promise<Pick<DirectoryListing, 'entries' | 'truncated'>>;
  read: (workspaceId: string, path: string) => Promise<string>;
}
const hostFiles: HostFiles = {
  list: (workspaceId, path) => fileRequest<DirectoryListing>(workspaceId, 'list', undefined, path),
  read: async (workspaceId, path) => (await fileRequest<{ content: string }>(workspaceId, 'read', undefined, path)).content,
};
/** Files from a file browser, on this host or another. Relative paths are built from names, as the source's separators may differ. Links aren't followed, as in a viff. */
export async function hostSources({ workspaceId, entries }: DraggedFiles, api: HostFiles = hostFiles): Promise<Dropped> {
  const sources: DataSource[] = [];
  let skipped = 0;
  const visit = async (entry: DraggedEntry, prefix: string): Promise<void> => {
    const path = `${prefix}${entry.name}`;
    if (entry.kind === 'file') {
      if (sources.length === MAX_DROP_FILES) throw tooMany();
      sources.push({ path, size: entry.size, content: () => api.read(workspaceId, entry.path) });
    } else if (entry.kind === 'directory') {
      const listing = await api.list(workspaceId, entry.path);
      if (listing.truncated) throw tooMany();
      for (const child of listing.entries) await visit(child, `${path}/`);
    } else skipped++;
  };
  for (const entry of entries) await visit(entry, '');
  return { sources, skipped };
}

const fileOf = (entry: FileSystemFileEntry) => new Promise<File>((resolve, reject) => entry.file(resolve, reject));
/** A directory reader returns its children in batches until one comes back empty. */
async function childrenOf(entry: FileSystemDirectoryEntry) {
  const reader = entry.createReader(), children: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return children;
    children.push(...batch);
  }
}
/** Files and folders from the computer's own file manager, keeping folder structure. */
export async function localSources(roots: readonly (FileSystemEntry | File)[]): Promise<Dropped> {
  const sources: DataSource[] = [];
  const visit = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    const path = `${prefix}${entry.name}`;
    if (entry.isFile) {
      if (sources.length === MAX_DROP_FILES) throw tooMany();
      sources.push(localSource(await fileOf(entry as FileSystemFileEntry), path));
    } else if (entry.isDirectory) for (const child of await childrenOf(entry as FileSystemDirectoryEntry)) await visit(child, `${path}/`);
  };
  for (const root of roots) {
    if (root instanceof File) { if (sources.length === MAX_DROP_FILES) throw tooMany(); sources.push(localSource(root, root.name)); }
    else await visit(root, '');
  }
  return { sources, skipped: 0 };
}

/** What a drop holds. The browser empties `transfer` when the drop event ends, so call this straight away; everything it needs is taken before it waits. */
export function readDrop(transfer: DataTransfer): Promise<Dropped> {
  if (carriesFileDrag(transfer)) {
    const dragged = readFileDrag(transfer);
    return dragged ? hostSources(dragged) : Promise.reject(new Error('Those files can’t be added: the drag didn’t come from Viffr’s file browser.'));
  }
  const roots: (FileSystemEntry | File)[] = [];
  for (const item of transfer.items) {
    if (item.kind !== 'file') continue;
    const root = item.webkitGetAsEntry?.() ?? item.getAsFile();
    if (root) roots.push(root);
  }
  if (!roots.length) return Promise.reject(new Error('The browser didn’t receive any files from that drop.'));
  return localSources(roots);
}
