import type { FileAccess, FileDescriptor } from "../../../../packages/contracts/index.ts";
import type { DirectoryListing, FileLibrary, WorkspaceAttachment } from "../../../../packages/files/index.ts";
import { workspaceFetch } from '../connections/request.ts';

export async function fileRequest<T>(workspaceId: string, action: string, data?: unknown, path?: string, signal?: AbortSignal): Promise<T> {
  const query = new URLSearchParams({ workspaceId, ...(path === undefined ? {} : { path }) });
  const response = await workspaceFetch(workspaceId, `/api/files/${action}?${query}`, { method: data === undefined ? "GET" : "POST", signal,
    headers: { "x-workspace-client": "1", ...(data === undefined ? {} : { "content-type": "application/json" }) }, body: data === undefined ? undefined : JSON.stringify(data) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "File request failed.");
  return result as T;
}
export const fileApi = {
  async attach(workspaceId: string, file: File, signal: AbortSignal): Promise<WorkspaceAttachment> {
    const query = new URLSearchParams({ workspaceId, name: file.name, size: String(file.size) });
    const response = await workspaceFetch(workspaceId, '/api/files/attach?' + query, {
      method: 'POST', signal, body: file, headers: { 'x-workspace-client': '1', 'content-type': 'application/octet-stream' },
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.path || result.size !== file.size)
      throw new Error(result?.error || 'Attachment upload failed. Check the workspace connection and try again.');
    return result;
  },
  init: (id: string, workspaceName: string) => fileRequest<{ root: string; library: FileLibrary }>(id, "init", { workspaceName }),
  library: (id: string) => fileRequest<{ root: string; library: FileLibrary }>(id, "library"),
  list: (id: string, path?: string, signal?: AbortSignal) => fileRequest<DirectoryListing>(id, "list", undefined, path, signal),
  open: (id: string, path: string) => fileRequest<FileDescriptor>(id, "open", { path }),
};
export function hostFileAccess(workspaceId: string): FileAccess {
  return {
    persistence: "disk",
    async read(id, signal) {
      const result = await fileRequest<{ file: FileDescriptor; content: string }>(workspaceId, "read", undefined, id, signal);
      return { file: result.file, bytes: Uint8Array.from(atob(result.content), char => char.charCodeAt(0)) };
    },
    async write(id, bytes, expectedRevision) {
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      return fileRequest<FileDescriptor>(workspaceId, "write", { path: id, content: btoa(binary), revision: expectedRevision });
    },
  };
}
