import { useCallback, useEffect, useState } from "react";
import { defaultRepositoryLibrary } from "../../../../packages/repositories/index.ts";
import type { RepositoryLibrary } from "../../../../packages/repositories/index.ts";
import { repoApi, repoRequest } from "./api.ts";

/** Dispatched after a change made elsewhere, such as saving tool settings, so open views reload. */
export const REPOSITORIES_CHANGED = 'workspace-repositories-changed';
export function useRepositories(workspaceId: string, pollInterval = 0) {
  const [library, setLibrary] = useState(defaultRepositoryLibrary);
  const [loading, setLoading] = useState(true), [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try { setLibrary(await repoApi.library(workspaceId)); setError(""); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setLoading(false); }
  }, [workspaceId]);
  useEffect(() => {
    const controller = new AbortController();
    let running = false;
    async function run() {
      if (running || controller.signal.aborted || document.hidden) return;
      running = true;
      try { const next = await repoApi.library(workspaceId, controller.signal); if (!controller.signal.aborted) { setLibrary(next); setError(''); } }
      catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : String(error)); }
      finally { running = false; if (!controller.signal.aborted) setLoading(false); }
    }
    const wake = () => { void run(); };
    void run();
    const timer = pollInterval > 0 ? setInterval(wake, pollInterval) : undefined;
    window.addEventListener('focus', wake); document.addEventListener('visibilitychange', wake);
    window.addEventListener(REPOSITORIES_CHANGED, wake);
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake); window.removeEventListener(REPOSITORIES_CHANGED, wake); };
  }, [workspaceId, pollInterval]);
  async function update(action: string, data: Record<string, unknown>, revision = library.revision) {
    try {
      const next = await repoRequest<RepositoryLibrary>(workspaceId, action, { ...data, revision });
      setLibrary({ ...next, repositories: next.repositories.map(repo => ({ ...repo, name: library.repositories.find(current => current.id === repo.id)?.name ?? repo.name })) });
      setError(""); return next;
    } catch (error) { await refresh(); throw error; }
  }
  return { library, loading, error, refresh, update };
}
