import { useCallback, useEffect, useState } from "react";
import { defaultFileLibrary } from "../../../../packages/files/index.ts";
import { fileApi, fileRequest } from "./api.ts";
import type { FileLibrary } from "../../../../packages/files/index.ts";

export function useFileLibrary(workspaceId: string, workspaceName: string) {
  const [state, setState] = useState({ root: "", library: defaultFileLibrary() });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    const result = await fileApi.init(workspaceId, workspaceName); setState(result); setError(""); setLoading(false);
  }, [workspaceId, workspaceName]);
  useEffect(() => {
    let active = true;
    void fileApi.init(workspaceId, workspaceName).then(result => { if (active) { setState(result); setError(""); } })
      .catch(error => { if (active) setError(String(error.message)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [workspaceId, workspaceName]);
  const update = useCallback(async (action: string, data: unknown) => {
    const library = await fileRequest<FileLibrary>(workspaceId, action, data);
    setState(current => ({ ...current, library })); return library;
  }, [workspaceId]);
  return { ...state, error, loading, refresh, update };
}
