import { useEffect, useSyncExternalStore } from 'react';
import { defaultTerminalTypes } from '../../../../packages/sessions/index.ts';
import type { LaunchProfile, TerminalRecord, TerminalType, TerminalTypeIndex, TerminalTypeView } from '../../../../packages/sessions/index.ts';
import { workspaceScope } from '../../../../packages/connections/index.ts';
import { workspaceFetch } from '../connections/request.ts';

export interface TerminalTypesState {
  index: TerminalTypeIndex; loaded: boolean; error: string;
  /** The host predates configurable types: the built-in three are shown read-only until it is updated and restarted. */
  unsupported: boolean;
}
class TerminalTypeError extends Error { readonly status: number; constructor(message: string, status: number) { super(message); this.status = status; } }
async function request<T>(workspaceId: string | null, path: string, data?: unknown): Promise<T> {
  const response = await workspaceFetch(workspaceId ?? undefined, path, { method: data === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(15000),
    headers: { 'x-workspace-client': '1', ...(data === undefined ? {} : { 'content-type': 'application/json' }) }, body: data === undefined ? undefined : JSON.stringify(data) });
  const value = await response.json();
  if (!response.ok) throw new TerminalTypeError(value.error ?? 'Host request failed', response.status);
  return value as T;
}
/** Older hosts only report their three fixed profiles. */
async function legacyIndex(workspaceId: string | null): Promise<TerminalTypeIndex> {
  const { profiles } = await request<{ profiles: LaunchProfile[] }>(workspaceId, '/api/host');
  return { version: 1, revision: 0, types: defaultTerminalTypes().flatMap(type => {
    const profile = profiles.find(item => item.id === type.id);
    return profile ? [{ ...type, available: profile.available, reason: profile.reason }] : [];
  }) };
}

/** One shared copy per host, so icons on cards, sidebars and settings agree without extra requests. */
class TerminalTypeStore {
  state: TerminalTypesState = { index: { version: 1, revision: 0, types: [] }, loaded: false, error: '', unsupported: false };
  private readonly listeners = new Set<() => void>();
  private loading: Promise<void> | undefined;
  private loadedAt = 0;
  private readonly workspaceId: string | null;
  constructor(workspaceId: string | null) { this.workspaceId = workspaceId; }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private set(next: Partial<TerminalTypesState>) {
    const state = { ...this.state, ...next };
    if (JSON.stringify(state) === JSON.stringify(this.state)) return;
    this.state = state; for (const listener of this.listeners) listener();
  }
  refresh = (maxAge = 0) => {
    if (this.loading || Date.now() - this.loadedAt < maxAge) return this.loading ?? Promise.resolve();
    this.loading = request<TerminalTypeIndex>(this.workspaceId, '/api/terminal-types')
      .then(index => this.set({ index, loaded: true, error: '', unsupported: false }), async error => {
        if (!(error instanceof TerminalTypeError && error.status === 404)) { this.set({ loaded: true, error: error instanceof Error ? error.message : String(error) }); return; }
        try { this.set({ index: await legacyIndex(this.workspaceId), loaded: true, error: '', unsupported: true }); }
        catch (fallback) { this.set({ loaded: true, error: fallback instanceof Error ? fallback.message : String(fallback) }); }
      }).finally(() => { this.loading = undefined; this.loadedAt = Date.now(); });
    return this.loading;
  };
  /** Saves the whole list, or restores the defaults. A stale revision fails and reloads the latest list. */
  async save(change: { types: TerminalType[] } | { reset: true }) {
    try { this.set({ index: await request<TerminalTypeIndex>(this.workspaceId, '/api/terminal-types', { ...change, revision: this.state.index.revision }), error: '' }); }
    catch (error) { await this.refresh(); throw error; }
  }
}
const stores = new Map<string, TerminalTypeStore>();
/** Terminal types belong to a host: pass a workspace on that host, or `null` for this computer's host. */
export function terminalTypeStore(workspaceId: string | null) {
  const key = workspaceId === null ? '' : workspaceScope(workspaceId).connectionId ?? '';
  let store = stores.get(key);
  if (!store) stores.set(key, store = new TerminalTypeStore(key ? workspaceId : null));
  return store;
}
export function useTerminalTypes(workspaceId: string | null) {
  const store = terminalTypeStore(workspaceId);
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  useEffect(() => {
    void store.refresh(30000);
    const wake = () => { if (!document.hidden) void store.refresh(10000); };
    window.addEventListener('focus', wake);
    return () => window.removeEventListener('focus', wake);
  }, [store]);
  return { ...state, refresh: store.refresh, save: (change: Parameters<TerminalTypeStore['save']>[0]) => store.save(change) };
}
/** The type a terminal was started from, or the built-in type matching its profile for older terminals. */
export function terminalTypeOf(terminal: Pick<TerminalRecord, 'typeId' | 'profile'>, types: readonly TerminalTypeView[]): TerminalType | undefined {
  return types.find(type => type.id === (terminal.typeId ?? terminal.profile)) ?? defaultTerminalTypes().find(type => type.id === terminal.profile);
}
