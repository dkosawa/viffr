import { useEffect, useState, useSyncExternalStore } from 'react';
import { defaultAppearance } from '../../../../packages/appearance/index.ts';
import type { AppearanceSettings, Backdrop } from '../../../../packages/appearance/index.ts';
import { workspaceScope } from '../../../../packages/connections/index.ts';
import { workspaceFetch } from '../connections/request.ts';

export interface AppearanceState {
  settings: AppearanceSettings; loaded: boolean; error: string;
  /** The host predates backdrops: defaults are shown and nothing can be saved until it is updated and restarted. */
  unsupported: boolean;
}
class AppearanceError extends Error { readonly status: number; constructor(message: string, status: number) { super(message); this.status = status; } }
async function request<T>(workspaceId: string | null, path: string, data?: unknown): Promise<T> {
  const response = await workspaceFetch(workspaceId ?? undefined, path, { method: data === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(30000),
    headers: { 'x-workspace-client': '1', ...(data === undefined ? {} : { 'content-type': 'application/json' }) }, body: data === undefined ? undefined : JSON.stringify(data) });
  const value = await response.json();
  if (!response.ok) throw new AppearanceError(value.error ?? 'Host request failed', response.status);
  return value as T;
}

/** One shared copy per host. Workspace entries are keyed by the owning host's workspace ID. */
class AppearanceStore {
  state: AppearanceState = { settings: defaultAppearance(), loaded: false, error: '', unsupported: false };
  private readonly listeners = new Set<() => void>();
  private loading: Promise<void> | undefined;
  private loadedAt = 0;
  readonly images = new Map<string, Promise<string>>();
  readonly workspaceId: string | null;
  constructor(workspaceId: string | null) { this.workspaceId = workspaceId; }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private set(next: Partial<AppearanceState>) {
    const state = { ...this.state, ...next };
    if (JSON.stringify(state) === JSON.stringify(this.state)) return;
    this.state = state; for (const listener of this.listeners) listener();
  }
  refresh = (maxAge = 0) => {
    if (this.loading || Date.now() - this.loadedAt < maxAge) return this.loading ?? Promise.resolve();
    this.loading = request<AppearanceSettings>(this.workspaceId, '/api/appearance')
      .then(settings => this.set({ settings, loaded: true, error: '', unsupported: false }),
        error => this.set({ loaded: true, unsupported: error instanceof AppearanceError && error.status === 404, error: error instanceof AppearanceError && error.status === 404 ? '' : error instanceof Error ? error.message : String(error) }))
      .finally(() => { this.loading = undefined; this.loadedAt = Date.now(); });
    return this.loading;
  };
  /** `workspaceId` is the UI identity; requests carry it so remote hosts receive their own ID. */
  async save(change: { backdrop: Backdrop } | { workspaceId: string; backdrop: Backdrop | null }) {
    try { this.set({ settings: await request<AppearanceSettings>('workspaceId' in change ? change.workspaceId : this.workspaceId, '/api/appearance', { ...change, revision: this.state.settings.revision }), error: '' }); }
    catch (error) { await this.refresh(); throw error; }
  }
  upload(src: string) { return request<{ id: string }>(this.workspaceId, '/api/appearance/image', { src }).then(result => { this.images.set(result.id, Promise.resolve(src)); return result.id; }); }
  image(id: string) {
    let image = this.images.get(id);
    if (!image) { image = request<{ src: string }>(this.workspaceId, `/api/appearance/image?id=${id}`).then(result => result.src); image.catch(() => this.images.delete(id)); this.images.set(id, image); }
    return image;
  }
}
const stores = new Map<string, AppearanceStore>();
/** Backdrops belong to a host: pass a workspace on that host, or `null` for this computer's. */
function appearanceStore(workspaceId: string | null) {
  const key = workspaceId === null ? '' : workspaceScope(workspaceId).connectionId ?? '';
  let store = stores.get(key);
  if (!store) stores.set(key, store = new AppearanceStore(key ? workspaceId : null));
  return store;
}
export function useAppearance(workspaceId: string | null) {
  const store = appearanceStore(workspaceId);
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  useEffect(() => {
    void store.refresh(30000);
    const wake = () => { if (!document.hidden) void store.refresh(10000); };
    window.addEventListener('focus', wake);
    return () => window.removeEventListener('focus', wake);
  }, [store]);
  return { ...state, refresh: store.refresh, save: (change: Parameters<AppearanceStore['save']>[0]) => store.save(change), upload: (src: string) => store.upload(src) };
}
/** The host's key for a workspace: remote workspaces are stored under their own host's ID. */
export const hostWorkspaceId = (workspaceId: string) => workspaceScope(workspaceId).workspaceId;
/** Loads a stored backdrop image once per host; `undefined` while loading or when it is missing. */
export function useBackdropImage(workspaceId: string | null, imageId: string | undefined) {
  const [src, setSrc] = useState<{ id: string; src: string } | null>(null);
  useEffect(() => {
    if (!imageId) return;
    let active = true;
    appearanceStore(workspaceId).image(imageId).then(value => { if (active) setSrc({ id: imageId, src: value }); }, () => { if (active) setSrc(null); });
    return () => { active = false; };
  }, [workspaceId, imageId]);
  return imageId && src?.id === imageId ? src.src : undefined;
}
