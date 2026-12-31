import { workspaceFetch } from '../connections/request.ts';
export async function localAppRequest(workspaceId: string, appId: string, action: string, input?: unknown) {
  const response = await workspaceFetch(workspaceId, `/api/workspace-apps/${action}?${new URLSearchParams({workspaceId, appId})}`, {
    method: input === undefined ? 'GET' : 'POST', headers: { 'x-workspace-client': '1', ...(input === undefined ? {} : {'content-type':'application/json'}) },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error ?? 'Local app request failed.'), { status: response.status });
  return result;
}
