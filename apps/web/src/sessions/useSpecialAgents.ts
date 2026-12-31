import { useEffect, useSyncExternalStore } from 'react';
import type { SpecialAgent, SpecialAgentList } from '../../../../packages/sessions/index.ts';
import { workspaceScope } from '../../../../packages/connections/index.ts';
import { workspaceFetch } from '../connections/request.ts';

class AgentError extends Error { readonly status: number; constructor(message: string, status: number) { super(message); this.status = status; } }
async function request(workspaceId: string | null, data?: unknown): Promise<SpecialAgentList> {
  const response = await workspaceFetch(workspaceId ?? undefined, '/api/special-agents', {
    method: data === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(15000),
    headers: { 'x-workspace-client': '1', ...(data === undefined ? {} : { 'content-type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const value = await response.json();
  if (!response.ok) throw new AgentError(response.status === 404 ? 'Update and restart this host to use special agents.' : value.error ?? 'Could not load special agents', response.status);
  return value;
}
class SpecialAgentStore {
  state = { index: { version: 1, revision: 0, agents: [] } as SpecialAgentList, loaded: false, error: '', unsupported: false };
  private listeners = new Set<() => void>();
  private loading: Promise<void> | undefined;
  private readonly workspaceId: string | null;
  constructor(workspaceId: string | null) { this.workspaceId = workspaceId; }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private set(next: Partial<typeof this.state>) { this.state = { ...this.state, ...next }; for (const listener of this.listeners) listener(); }
  refresh = () => {
    if (this.loading) return this.loading;
    this.loading = request(this.workspaceId).then(index => this.set({ index, loaded: true, error: '', unsupported: false }), error => {
      this.set({ loaded: true, error: error instanceof Error ? error.message : String(error), unsupported: error instanceof AgentError && error.status === 404 });
    }).finally(() => { this.loading = undefined; });
    return this.loading;
  };
  async save(agents: SpecialAgent[], revision: number) {
    try { this.set({ index: await request(this.workspaceId, { agents, revision }), loaded: true, error: '' }); }
    catch (error) { await this.refresh(); throw error; }
  }
}
const stores = new Map<string, SpecialAgentStore>();
export function useSpecialAgents(workspaceId: string | null) {
  const key = workspaceId === null ? '' : workspaceScope(workspaceId).connectionId ?? '';
  let store = stores.get(key);
  if (!store) stores.set(key, store = new SpecialAgentStore(key ? workspaceId : null));
  const current = store;
  const state = useSyncExternalStore(current.subscribe, current.snapshot, current.snapshot);
  useEffect(() => { void current.refresh(); }, [current]);
  return { ...state, refresh: current.refresh, save: (agents: SpecialAgent[], revision: number) => current.save(agents, revision) };
}
