import { useEffect, useSyncExternalStore } from 'react';
import { LayoutController } from './layout-controller.ts';
import { workspaceApi } from './api.ts';

const layouts = new Map<string, LayoutController>();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const errors = () => JSON.stringify([...layouts.entries()].flatMap(([key, controller]) => controller.snapshot().pending && controller.snapshot().error ? [(JSON.parse(key) as string[])[1]] : []));
export function useLayoutSaveErrors(): string[] { return JSON.parse(useSyncExternalStore(subscribe, errors, () => '[]')) as string[]; }
export function forgetWorkspaceLayout(workspaceId: string) {
  for (const key of layouts.keys()) if ((JSON.parse(key) as string[])[1] === workspaceId) layouts.delete(key);
  notify();
}
export function hasUnsavedLayouts() { return [...layouts.values()].some(controller => controller.snapshot().pending); }
export function flushLayouts() { for (const controller of layouts.values()) if (!controller.snapshot().error) void controller.flush(); }
export function useWorkspaceLayout(hostId: string, workspaceId: string) {
  const key = JSON.stringify([hostId, workspaceId]);
  let controller = layouts.get(key);
  if (!controller) {
    controller = new LayoutController({ load: () => workspaceApi.layout(workspaceId),
      save: (windows, revision, operationId) => workspaceApi.saveLayout(workspaceId, windows, revision, operationId) }, () => crypto.randomUUID());
    layouts.set(key, controller);
    controller.subscribe(notify);
  }
  const store = controller;
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  useEffect(() => {
    void store.load();
    // Pick up changes made by MCP/other clients. load preserves pending local edits.
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void store.load(); }, 2000);
    const refresh = () => { if (document.visibilityState === 'visible') void store.load(); };
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); if (!store.snapshot().error) void store.flush(); };
  }, [store]);
  return { windows: state.windows, setWindows: store.update, error: state.error, ready: state.ready,
    pending: state.pending, conflict: state.conflict, retry: state.ready ? store.flush : store.load, reload: store.reload };
}
