import { machineApiPath, workspaceScope } from '../../../../packages/connections/index.ts';

/** UI/cache identities include machine + host; wire requests retain the owning host's IDs. */
export function workspaceRequestTarget(workspace: string, path: string, data?: Record<string, unknown>) {
  const scope = workspaceScope(workspace);
  if (!scope.connectionId) return { path, data };
  const url = new URL(path, 'http://workspace');
  if (!path.startsWith('/api/')) throw new Error('Invalid workspace API path.');
  if (url.searchParams.has('workspaceId')) {
    if (url.searchParams.get('workspaceId') !== workspace) throw new Error('Workspace request identity mismatch.');
    url.searchParams.set('workspaceId', scope.workspaceId);
  }
  if (url.pathname === `/api/workspaces/${encodeURIComponent(workspace)}/delete`) url.pathname = `/api/workspaces/${scope.workspaceId}/delete`;
  const input = data === undefined ? undefined : { ...data };
  for (const key of ['workspaceId', 'confirmWorkspaceId']) if (input && key in input) {
    if (input[key] !== workspace) throw new Error('Workspace request identity mismatch.');
    input[key] = scope.workspaceId;
  }
  return { path: machineApiPath(scope.connectionId, scope.hostId!, url.pathname + url.search), data: input };
}
export function workspaceFetch(workspace: string | undefined, path: string, init: RequestInit = {}) {
  if (!workspace) return fetch(path, init);
  const body = typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : undefined;
  const target = workspaceRequestTarget(workspace, path, body);
  return fetch(target.path, { ...init, ...(target.data === undefined ? {} : { body: JSON.stringify(target.data) }) });
}
