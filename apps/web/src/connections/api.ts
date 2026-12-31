import type { MachineConfig, MachineIndex } from '../../../../packages/connections/index.ts';
async function request(path = '', input?: unknown): Promise<MachineIndex> {
  const response = await fetch(`/api/connections${path}`, { method: input === undefined ? 'GET' : 'POST',
    headers: { 'x-workspace-client': '1', 'content-type': 'application/json' }, body: input === undefined ? undefined : JSON.stringify(input), signal: AbortSignal.timeout(30000) });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? 'Machine connections are unavailable. Restart the local service after updating.');
  return value;
}
export const connectionsApi = {
  list: () => request(), add: (config: MachineConfig) => request('/add', config),
  answer: (id: string, challengeId: string, answer: string) => request(`/${encodeURIComponent(id)}/answer`, { challengeId, answer }),
  workspaces: (id: string, hostId: string, workspaceIds: string[], revision: number) => request(`/${encodeURIComponent(id)}/workspaces`, { hostId, workspaceIds, revision }),
  action: (id: string, action: 'connect' | 'disconnect' | 'remove' | 'refresh') => request(`/${encodeURIComponent(id)}/${action}`, {}),
  order: (order: string[], revision: number) => request('/order', { order, revision }),
};
