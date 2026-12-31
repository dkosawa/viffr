import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { defaultAppSettings } from '../../../../packages/apps/index.ts';
import type { AppPreference, AppSettings } from '../../../../packages/apps/index.ts';
import { workspaceFetch } from '../connections/request.ts';
import { fileHandlers } from '../extensions/index.ts';
import { appRules } from './rules.ts';
import type { AppInfo, AppRules } from './rules.ts';

export interface AppSettingsState {
  settings: AppSettings; loaded: boolean; error: string;
  /** The host predates app settings: built-in defaults apply and nothing can be saved until it is updated and restarted. */
  unsupported: boolean; saving: boolean;
}
class AppSettingsError extends Error { readonly status: number; constructor(message: string, status: number) { super(message); this.status = status; } }
async function request(data?: unknown): Promise<AppSettings> {
  const response = await workspaceFetch(undefined, '/api/app-settings', { method: data === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(30000),
    headers: { 'x-workspace-client': '1', ...(data === undefined ? {} : { 'content-type': 'application/json' }) }, body: data === undefined ? undefined : JSON.stringify(data) });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new AppSettingsError(value.error ?? 'Host request failed', response.status);
  return value as AppSettings;
}

/** One shared copy from this computer's host; it applies to every workspace on the dashboard, remote ones included. */
class AppSettingsStore {
  state: AppSettingsState = { settings: defaultAppSettings(), loaded: false, error: '', unsupported: false, saving: false };
  private readonly listeners = new Set<() => void>();
  private loading: Promise<void> | undefined;
  private loadedAt = 0;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private set(next: Partial<AppSettingsState>) {
    const state = { ...this.state, ...next };
    if (JSON.stringify(state) === JSON.stringify(this.state)) return;
    this.state = state; for (const listener of this.listeners) listener();
  }
  refresh = (maxAge = 0) => {
    if (this.loading || this.state.saving || Date.now() - this.loadedAt < maxAge) return this.loading ?? Promise.resolve();
    const previous = this.state.settings;
    this.loading = request().then(settings => { if (!this.state.saving && this.state.settings === previous) this.set({ settings, loaded: true, error: '', unsupported: false }); }, error => {
      const unsupported = error instanceof AppSettingsError && error.status === 404;
      this.set({ loaded: true, unsupported, error: unsupported ? '' : error instanceof Error ? error.message : String(error) });
    }).finally(() => { this.loading = undefined; this.loadedAt = Date.now(); });
    return this.loading;
  };
  async save(change: { apps?: Record<string, AppPreference>; associations?: Record<string, string> }) {
    if (this.state.saving) throw new Error('Another app setting is being saved. Try again in a moment.');
    this.set({ saving: true });
    const { apps, associations, revision } = this.state.settings;
    try { this.set({ settings: await request({ apps: change.apps ?? apps, associations: change.associations ?? associations, revision }), error: '', saving: false }); }
    catch (error) { this.set({ saving: false }); if (this.loading) await this.loading; await this.refresh(); throw error; }
  }
}
const store = new AppSettingsStore();
export function useAppSettings() {
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  useEffect(() => {
    void store.refresh(5000);
    const wake = () => { if (!document.hidden) void store.refresh(2000); };
    const timer = setInterval(wake, 30000);
    window.addEventListener('focus', wake); document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(timer); window.removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake); };
  }, []);
  return { ...state,
    /** Changes one app's preference in the latest settings, however old the caller's copy is. */
    prefer: (id: string, change: (current: AppPreference) => AppPreference) => {
      const { [id]: current = {}, ...others } = store.state.settings.apps, next = change(current);
      return store.save({ apps: Object.keys(next).length ? { ...others, [id]: next } : others });
    },
    save: (change: Parameters<AppSettingsStore['save']>[0]) => store.save(change) };
}

let registered: readonly AppInfo[] = [];
/** Called once by the app registry, so the rules know the built-in apps without importing their React modules. */
export function registerAppInfo(apps: readonly AppInfo[]) { registered = apps; }
const handlersForName = (name: string) => fileHandlers.forName(name).map(handler => handler.id);
/** App settings resolved against the registered apps; the same object while the settings are unchanged. */
export function useAppRules(): AppRules {
  const { settings } = useAppSettings();
  return useMemo(() => appRules(registered, settings, handlersForName), [settings]);
}
