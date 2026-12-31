import { hostPathName, mediaType } from '../../../../packages/files/index.ts';
import { FileTransfer } from './FileTransfer.tsx';
import { useEffect, useMemo, useState } from "react";
import type { FileDescriptor } from "../../../../packages/contracts/index.ts";
import { FilePanel } from "../FilePanel.tsx";
import { hostFileAccess } from "./api.ts";
import { hasRecoveryDraft } from "../extensions/documents.ts";
import type { EditorFileActions } from "../extensions/types.ts";
export function HostFilePanel({ workspaceId, path, actions, handler }: { workspaceId: string; path: string; actions?: EditorFileActions; handler?: string }) {
  const access = useMemo(() => hostFileAccess(workspaceId), [workspaceId]);
  const [file, setFile] = useState<FileDescriptor | null>(null), [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const media = mediaType(path) && !handler && !hasRecoveryDraft(workspaceId, path);
  useEffect(() => {
    if (media) return;
    const controller = new AbortController(); setError(""); setFile(null);
    void access.read(path, controller.signal).then(snapshot => {
      if (controller.signal.aborted) return;
      // A binary replacement must not hide a user's previously saved text draft.
      setFile(snapshot.file.kind === "binary" && hasRecoveryDraft(workspaceId, path)
        ? { ...snapshot.file, kind: "text", writable: false } : snapshot.file);
    }).catch(e => {
      if (controller.signal.aborted) return;
      if (hasRecoveryDraft(workspaceId, path)) setFile({ id: path, path, name: hostPathName(path), kind: "text", mime: /\.(md|markdown)$/i.test(path) ? "text/markdown" : "text/plain", revision: "unavailable", size: 0, writable: false });
      else setError(e.message);
    });
    return () => controller.abort();
  }, [access, path, retry, media]);
  if (media) return <FileTransfer key={path} workspaceId={workspaceId} path={path}/>;
  return file ? <FilePanel file={file} access={access} scope={workspaceId} actions={actions} handler={handler}/> : <div className="saved-window-placeholder">{error ? <><p role="alert">{error}</p><button onClick={() => setRetry(n => n + 1)}>Retry</button></> : <p>Opening file…</p>}</div>;
}
