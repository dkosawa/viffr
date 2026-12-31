import type { WorkspaceTheme, WorkspaceRecord } from '../../../../packages/workspaces/index.ts';
import type { BrowserImport, ImportResult, WorkspaceIndex } from '../../../../packages/workspace-state/index.ts';
import type { SavedLayout, WindowState } from '../../../../packages/window-state/index.ts';
import type { WorkspaceToolSettings, SidebarChange } from '../../../../packages/workspace-tools/index.ts';
import { workspaceFetch } from '../connections/request.ts';
export class WorkspaceApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
async function request<T>(action: string, input?: unknown, scope?: string): Promise<T> {
  const response = await workspaceFetch(scope, `/api/workspace-state/${action}`, { method: input === undefined ? 'GET' : 'POST',
    headers: { 'x-workspace-client': '1', ...(input === undefined ? {} : { 'content-type': 'application/json' }) },
    body: input === undefined ? undefined : JSON.stringify(input), signal: AbortSignal.timeout(30000) });
  const result = await response.json();
  if (!response.ok) throw new WorkspaceApiError(result.error ?? 'Workspace host request failed.', response.status);
  return result as T;
}
export const workspaceApi = {
  list: () => request<WorkspaceIndex>('catalog'),
  themeImage: (workspaceId: string, imageId: string) => request<{ src: string }>(`theme-image?workspaceId=${encodeURIComponent(workspaceId)}&imageId=${imageId}`, undefined, workspaceId),
  saveTheme: (workspaceId: string, src: string | null, opacity: number, revision: number) => request<WorkspaceTheme>(`theme?workspaceId=${encodeURIComponent(workspaceId)}`, { src, opacity, revision }, workspaceId),
  migrate: (input: BrowserImport) => request<ImportResult>('import', input),
  create: (id: string, name: string, description: string, scope?: string) => request<WorkspaceIndex & { created: WorkspaceRecord }>('create', { id, name, description }, scope),
  move: (id: string, targetId: string, placement: 'before' | 'after', revision: number) => request<WorkspaceIndex>('move', { id, targetId, placement, revision }),
  layout: (workspaceId: string) => request<SavedLayout>(`layout?workspaceId=${encodeURIComponent(workspaceId)}`, undefined, workspaceId),
  tools: (workspaceId: string) => request<WorkspaceToolSettings>(`tools?workspaceId=${encodeURIComponent(workspaceId)}`, undefined, workspaceId),
  saveSidebar: (workspaceId: string, change: SidebarChange, revision: number) => request<WorkspaceToolSettings>(`sidebar?workspaceId=${encodeURIComponent(workspaceId)}`, { change, revision }, workspaceId),
  saveLayout: (workspaceId: string, windows: WindowState[], revision: number, operationId: string) => request<SavedLayout>(`layout?workspaceId=${encodeURIComponent(workspaceId)}`, { windows, revision, operationId }, workspaceId),
};
