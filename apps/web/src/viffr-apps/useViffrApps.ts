import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { maxAppBytes, parseViffrApp } from '../../../../packages/viffr-apps/index.ts';
import type { ViffrApp } from '../../../../packages/viffr-apps/index.ts';
import { fileApi, hostFileAccess } from '../files/api.ts';

export interface HostedAppEntry { path: string; name: string; app?: ViffrApp; error?: string }
/** Discover descriptors using host-returned paths, independent of the browser OS. */
export async function listViffrApps(workspaceId: string, root: string, signal?: AbortSignal) {
  const listing = await fileApi.list(workspaceId, root, signal);
  const candidates = listing.entries.filter(file => file.kind === 'file' && file.name.toLowerCase().endsWith('.vapp'));
  const entries: HostedAppEntry[] = [];
  for (const file of candidates.slice(0, 100)) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
      if (file.size > maxAppBytes) throw new Error('App file exceeds 16 KB.');
      const content = await hostFileAccess(workspaceId).read(file.path, signal);
      const app = parseViffrApp(new TextDecoder('utf-8', { fatal: true }).decode(content.bytes));
      entries.push({ path: file.path, name: app.name, app });
    } catch (error) {
      if (signal?.aborted) throw error;
      entries.push({ path: file.path, name: file.name, error: (error as Error).message });
    }
  }
  return { entries: entries.sort((a,b) => a.name.localeCompare(b.name)), truncated: listing.truncated || candidates.length > 100 };
}
export function useViffrApps(workspaceId: string, root: string) {
  const [entries, setEntries] = useState<HostedAppEntry[]>([]), [error, setError] = useState(''), [loading, setLoading] = useState(true);
  const active = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    active.current?.abort();
    const controller = new AbortController(); active.current = controller;
    if (!root) return;
    try {
      const result = await listViffrApps(workspaceId, root, controller.signal);
      if (controller.signal.aborted) return;
      setEntries(result.entries); setError(result.truncated ? 'Some files are not listed. Use File browser to open additional .vapp files.' : '');
    } catch (failure) { if (!controller.signal.aborted) setError((failure as Error).message); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }, [workspaceId, root]);
  useEffect(() => {
    setEntries([]); setLoading(true); setError(''); void refresh();
    const focused = () => { void refresh(); };
    window.addEventListener('focus', focused);
    return () => { active.current?.abort(); window.removeEventListener('focus', focused); };
  }, [refresh]);
  return useMemo(() => ({ entries, error, loading, refresh }), [entries, error, loading, refresh]);
}
