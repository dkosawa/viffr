import { localStorage } from '../account.ts';
import type { LaunchHistory } from './launch-history.ts';

export const ITEM_HISTORY_CHANGED = 'viffr-item-history-changed';
export const MAX_HISTORY_ITEMS = 100;
export const itemHistoryKey = (hostId: string, workspaceId: string) => `viffr.item-launches.v1:${JSON.stringify([hostId, workspaceId])}`;

/** A file association alone is not enough: start screens and unsaved documents cannot be reopened. */
export function isFileHistoryItem(app: { opensFiles?: boolean; windows?: { history?: { accepts(resourceId: string): boolean } } } | undefined, resourceId: string): boolean {
  return app?.opensFiles === true && app.windows?.history?.accepts(resourceId) === true;
}

/** Paths are opaque host-owned identifiers: preserve case, separators and Unicode. */
export function parseItemHistory(raw: string | null): LaunchHistory {
  try {
    const value = JSON.parse(raw ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const entries = Object.entries(value).filter(([id, entry]) => {
      const item = entry as LaunchHistory[string] | null;
      return id.length > 0 && id.length <= 1024 && id.includes(':') && item
        && Number.isSafeInteger(item.count) && item.count > 0 && Number.isSafeInteger(item.last) && item.last >= 0;
    }) as [string, LaunchHistory[string]][];
    return Object.fromEntries(entries.sort((a, b) => b[1].last - a[1].last).slice(0, MAX_HISTORY_ITEMS));
  } catch { return {}; }
}

const snapshots = new Map<string, { history: LaunchHistory; unsaved: boolean }>();
export function readItemHistory(key: string) {
  let snapshot = snapshots.get(key) ?? { history: {}, unsaved: false };
  try { if (!snapshot.unsaved) snapshot = { history: parseItemHistory(localStorage.getItem(key)), unsaved: false }; }
  catch { snapshot = { ...snapshot, unsaved: true }; }
  snapshots.set(key, snapshot);
  return snapshot;
}

function save(key: string, history: LaunchHistory) {
  let unsaved = false;
  try { localStorage.setItem(key, JSON.stringify(history)); } catch { unsaved = true; }
  snapshots.set(key, { history, unsaved });
  window.dispatchEvent(new CustomEvent(ITEM_HISTORY_CHANGED, { detail: key }));
}

export function recordItemLaunch(key: string, resourceId: string) {
  const { history } = readItemHistory(key);
  const next = { ...history, [resourceId]: { count: Math.min(Number.MAX_SAFE_INTEGER, (history[resourceId]?.count ?? 0) + 1), last: Date.now() } };
  save(key, parseItemHistory(JSON.stringify(next)));
}

/** Removes only a shortcut, never the underlying file, terminal or window. */
export function forgetHistoryItem(key: string, resourceId: string) {
  const { [resourceId]: _removed, ...remaining } = readItemHistory(key).history;
  save(key, remaining);
}
