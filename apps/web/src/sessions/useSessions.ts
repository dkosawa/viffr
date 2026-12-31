import { useEffect, useSyncExternalStore } from "react";
import { sessionApi } from "./api.ts";
import { SessionStore } from './session-store.ts';

const stores = new Map<string, SessionStore>();

/** Pass `telemetry: false` when the view shows no graphs; it then re-renders only on meaningful changes. */
export function useSessions(workspaceId: string, { telemetry = true }: { telemetry?: boolean } = {}) {
  let store = stores.get(workspaceId);
  if (!store) {
    for (const [key, value] of stores) if (stores.size >= 64 && !value.subscribed) stores.delete(key);
    store = new SessionStore(signal => sessionApi.list(workspaceId, signal), () => !document.hidden);
    stores.set(workspaceId, store);
  }
  const current = store;
  const snapshot = telemetry ? current.snapshot : current.quietSnapshot;
  const state = useSyncExternalStore(current.subscribe, snapshot, snapshot);
  useEffect(() => {
    const wake = () => { if (!document.hidden) void current.refresh(); };
    window.addEventListener('focus', wake); document.addEventListener('visibilitychange', wake);
    return () => { window.removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake); };
  }, [current]);
  return { ...state, refresh: current.refresh };
}
