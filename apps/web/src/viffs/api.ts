import type { DataFile, EntryRecord, ViffRecord, ViffSummary } from '../../../../packages/viffs/index.ts';
import { workspaceFetch } from '../connections/request.ts';
import type { NewDataFile } from './upload.ts';

async function request<T>(workspaceId: string, action: string, input?: unknown, query: Record<string, string> = {}): Promise<T> {
  const response = await workspaceFetch(workspaceId, `/api/viffs/${action}?${new URLSearchParams({ workspaceId, ...query })}`, {
    method: input === undefined ? 'GET' : 'POST',
    headers: { 'x-workspace-client': '1', ...(input === undefined ? {} : { 'content-type': 'application/json' }) },
    body: input === undefined ? undefined : JSON.stringify(input) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Viff request failed.');
  return result as T;
}
/** Viffs are addressed by their absolute host path, as the file browser shows it. */
export const viffApi = {
  list: (workspaceId: string) => request<{ viffs: ViffSummary[] }>(workspaceId, 'list'),
  read: (workspaceId: string, path: string) => request<ViffRecord>(workspaceId, 'read', undefined, { path }),
  entry: (workspaceId: string, path: string, entry: string) => request<EntryRecord>(workspaceId, 'entry', undefined, { path, entry }),
  create: (workspaceId: string, name: string) => request<ViffSummary>(workspaceId, 'create', { name }),
  createEntry: (workspaceId: string, path: string, summary: string, description: string, files: readonly NewDataFile[] = []) =>
    request<EntryRecord>(workspaceId, 'entry-create', { path, summary, ...(description ? { description } : {}), ...(files.length ? { files } : {}) }),
  /** An empty description removes it. `revision` is the one it was read at; the host refuses if it has changed since. */
  describe: (workspaceId: string, path: string, entry: string, description: string, revision?: string) =>
    request<{ description: { revision: string } | null }>(workspaceId, 'describe', { path, entry, description, revision }),
  /** Without a revision this only creates: the host refuses to replace an existing file. With one, it replaces that version. */
  writeFile: (workspaceId: string, path: string, entry: string, file: NewDataFile, revision?: string) =>
    request<{ revision: string }>(workspaceId, 'file-write', { path, entry, file: file.path, content: file.content, encoding: file.encoding, revision }),
  readFile: (workspaceId: string, path: string, entry: string, file: string) => request<DataFile>(workspaceId, 'file', undefined, { path, entry, file }),
  deleteFile: (workspaceId: string, path: string, entry: string, file: string, revision: string) =>
    request<unknown>(workspaceId, 'file-delete', { path, entry, file, revision }),
};
