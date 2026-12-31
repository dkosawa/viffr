import { useEffect, useState } from "react";
import type { RepositoryLink, RepositoryStatus } from "../../../../packages/repositories/index.ts";
import { repoApi } from "./api.ts";

interface StatusResult { status?: RepositoryStatus; error?: string }
/** Bounded polling, paused in background tabs, with no overlapping refresh rounds. */
export function useRepositoryStatus(workspaceId: string, repositories: readonly RepositoryLink[]) {
  const idsKey = JSON.stringify(repositories.map(repo => repo.id));
  const [results, setResults] = useState<Record<string, StatusResult>>({});
  useEffect(() => {
    const ids = JSON.parse(idsKey) as string[];
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined, running = false;
    setResults({});
    async function refresh() {
      if (running || controller.signal.aborted) return;
      clearTimeout(timer);
      if (document.hidden || !ids.length) return;
      running = true;
      let next = 0;
      async function worker() {
        while (next < ids.length && !controller.signal.aborted && !document.hidden) {
          const id = ids[next++]!;
          let result: StatusResult;
          try { result = { status: (await repoApi.inspect(workspaceId, id, controller.signal)).status }; }
          catch (error) { result = { error: error instanceof Error ? error.message : String(error) }; }
          if (!controller.signal.aborted) setResults(current => ({ ...current, [id]: result }));
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
      running = false;
      if (!controller.signal.aborted && !document.hidden) timer = setTimeout(() => void refresh(), 15000);
    }
    const wake = () => { void refresh(); };
    void refresh(); document.addEventListener("visibilitychange", wake); window.addEventListener("focus", wake);
    return () => { controller.abort(); clearTimeout(timer); document.removeEventListener("visibilitychange", wake); window.removeEventListener("focus", wake); };
  }, [workspaceId, idsKey]);
  return results;
}
