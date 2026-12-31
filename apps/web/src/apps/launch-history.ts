import { localStorage } from '../account.ts';
export const LAUNCH_HISTORY_KEY = 'viffr.app-launches.v1';
export const LAUNCH_HISTORY_CHANGED = 'viffr-app-launches-changed';
export type LaunchHistory = Record<string, { count: number; last: number }>;

/** Ignore malformed or future data rather than making the launcher unavailable. */
export function parseLaunchHistory(raw: string | null): LaunchHistory {
  try {
    const value = JSON.parse(raw ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([id, entry]) => {
      const item = entry as LaunchHistory[string] | null;
      return /^[a-z][a-z0-9-]{0,63}$/.test(id) && item && Number.isSafeInteger(item.count) && item.count > 0
        && Number.isSafeInteger(item.last) && item.last >= 0;
    })) as LaunchHistory;
  } catch { return {}; }
}

export function frequentApps<T extends { id: string; title: string }>(apps: readonly T[], history: LaunchHistory): T[] {
  return [...apps].sort((a, b) => (history[b.id]?.count ?? 0) - (history[a.id]?.count ?? 0)
    || (history[b.id]?.last ?? 0) - (history[a.id]?.last ?? 0) || a.title.localeCompare(b.title));
}

let fallback: LaunchHistory = {};
let unsaved = false;
export function readLaunchHistory() {
  try { if (!unsaved) fallback = parseLaunchHistory(localStorage.getItem(LAUNCH_HISTORY_KEY)); }
  catch { unsaved = true; }
  return { history: fallback, unsaved };
}

/** Called on opening an app window, never on minimize/restore. */
export function recordAppLaunch(id: string) {
  const { history } = readLaunchHistory();
  fallback = { ...history, [id]: { count: Math.min(Number.MAX_SAFE_INTEGER, (history[id]?.count ?? 0) + 1), last: Date.now() } };
  try { localStorage.setItem(LAUNCH_HISTORY_KEY, JSON.stringify(fallback)); unsaved = false; }
  catch { unsaved = true; }
  window.dispatchEvent(new Event(LAUNCH_HISTORY_CHANGED));
}
