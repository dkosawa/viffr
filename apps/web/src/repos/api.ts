import type { RepositoryLibrary, GitHistory, GitCommitDetail, GitDiff, RepositoryInspection } from "../../../../packages/repositories/index.ts";
import { workspaceFetch } from '../connections/request.ts';
export async function repoRequest<T>(workspaceId: string, action: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await workspaceFetch(workspaceId, `/api/repos/${action}?${new URLSearchParams({ workspaceId })}`, { method: data === undefined ? "GET" : "POST", signal,
    headers: { "x-workspace-client": "1", ...(data === undefined ? {} : { "content-type": "application/json" }) }, body: data === undefined ? undefined : JSON.stringify(data) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Repository request failed.");
  return result as T;
}
export const repoApi = {
  inspect: (id: string, repoId: string, signal?: AbortSignal) => repoRequest<RepositoryInspection>(id, "inspect", { repoId }, signal),
  library: (id: string, signal?: AbortSignal) => repoRequest<RepositoryLibrary>(id, "library", undefined, signal),
  history: (id: string, repoId: string, skip: number, tips?: string[], signal?: AbortSignal) => repoRequest<GitHistory>(id, "history", { repoId, skip, tips }, signal),
  commit: (id: string, repoId: string, commit: string, parent: number, signal?: AbortSignal) => repoRequest<GitCommitDetail>(id, "commit", { repoId, commit, parent }, signal),
  diff: (id: string, repoId: string, commit: string, parent: number, fileIndex: number, signal?: AbortSignal) => repoRequest<GitDiff>(id, "diff", { repoId, commit, parent, fileIndex }, signal),
};
