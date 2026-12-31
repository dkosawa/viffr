import { useEffect, useSyncExternalStore } from 'react';
import { defaultWorkspaceToolSettings } from '../../../../packages/workspace-tools/index.ts';
import type { WorkspaceToolSettings, SidebarChange } from '../../../../packages/workspace-tools/index.ts';
import { workspaceApi, WorkspaceApiError } from './api.ts';

export interface SidebarSettingsState {
  settings: WorkspaceToolSettings; loaded: boolean; error: string;
  /** The host predates saved arrangements; the default order applies until it is restarted. */
  unsupported: boolean;
  saving: boolean;
}

/** One workspace's sidebar order and heights, saved with revision checks. */
class SidebarSettingsStore {
  state: SidebarSettingsState = { settings: defaultWorkspaceToolSettings(), loaded: false, error: '', unsupported: false, saving: false };
  private readonly listeners = new Set<() => void>();
  private loading: Promise<void> | undefined;
  private loadedAt = 0;
  private readonly workspaceId: string;
  constructor(workspaceId: string) { this.workspaceId = workspaceId; }
  get subscribed() { return this.listeners.size > 0; }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private set(next: Partial<SidebarSettingsState>) {
    const state = { ...this.state, ...next };
    if (JSON.stringify(state) === JSON.stringify(this.state)) return;
    this.state = state; for (const listener of this.listeners) listener();
  }
  refresh = (maxAge = 0) => {
    if (this.loading || this.state.saving || Date.now() - this.loadedAt < maxAge) return this.loading ?? Promise.resolve();
    const previous = this.state.settings;
    this.loading = workspaceApi.tools(this.workspaceId).then(settings => {
      if (!this.state.saving && this.state.settings === previous) this.set({ settings, loaded: true, error: '', unsupported: false });
    },
      error => this.set({ loaded: true, error: error instanceof Error ? error.message : String(error), unsupported: unsupported(error) }))
      .finally(() => { this.loading = undefined; this.loadedAt = Date.now(); });
    return this.loading;
  };
  private async persist(write: () => Promise<WorkspaceToolSettings>) {
    if (this.state.saving) throw new Error('Another sidebar change is being saved. Try again in a moment.');
    this.set({ saving: true });
    try { this.set({ settings: await write(), error: '', saving: false }); }
    catch (error) { this.set({ saving: false }); if (this.loading) await this.loading; await this.refresh(); throw error; }
  }
  saveSidebar = (change: SidebarChange) => this.persist(() => workspaceApi.saveSidebar(this.workspaceId, change, this.state.settings.revision));
}
// Hosts from before tool settings reject the request as an unknown action or method.
function unsupported(error: unknown) {
  return error instanceof WorkspaceApiError && error.status === 400 && /Unknown workspace action|Unsupported workspace request method/.test(error.message);
}

const stores = new Map<string, SidebarSettingsStore>();
function store(workspaceId: string) {
  let current = stores.get(workspaceId);
  if (!current) {
    for (const [id, value] of stores) if (stores.size >= 128 && !value.subscribed) stores.delete(id);
    current = new SidebarSettingsStore(workspaceId);
    stores.set(workspaceId, current);
  }
  return current;
}
export function useSidebarSettings(workspaceId: string) {
  const current = store(workspaceId);
  const state = useSyncExternalStore(current.subscribe, current.snapshot, current.snapshot);
  useEffect(() => {
    void current.refresh(5000);
    const wake = () => { if (!document.hidden) void current.refresh(2000); };
    const timer = setInterval(wake, 15000);
    window.addEventListener('focus', wake); document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(timer); window.removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake); };
  }, [current]);
  return { ...state, refresh: current.refresh, saveSidebar: current.saveSidebar };
}
