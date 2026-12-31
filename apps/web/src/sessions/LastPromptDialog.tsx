import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { TerminalPrompt, TerminalRecord } from "../../../../packages/sessions/index.ts";
import { sessionApi } from "./api.ts";

export function LastPromptDialog({ terminal, onClose }: { terminal: TerminalRecord; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [prompt, setPrompt] = useState<TerminalPrompt | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  useEffect(() => {
    const element = dialog.current; element?.showModal();
    const controller = new AbortController();
    void sessionApi.prompt(terminal, controller.signal).then(result => {
      if (!controller.signal.aborted) setPrompt(result.prompt);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not load the last prompt.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); element?.close(); };
  }, [terminal.id, terminal.workspaceId]);
  async function copy() {
    if (!prompt) return;
    try { await navigator.clipboard.writeText(prompt.text); setCopyStatus("Copied"); }
    catch { setCopyStatus("Copy was unavailable. Select the prompt text to copy it manually."); }
  }
  // Outside the row that opened it, so clicks here never act on the row.
  return createPortal(<dialog className="create-dialog last-prompt-dialog" ref={dialog} onClick={event => event.stopPropagation()}
    onContextMenu={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()} aria-labelledby="last-prompt-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="dialog-heading"><h2 id="last-prompt-title">Last prompt</h2><button type="button" className="quiet-button" onClick={onClose} aria-label="Close last prompt">×</button></div>
    <p className="last-prompt-terminal">{terminal.name}</p>
    {loading ? <p role="status">Loading prompt…</p> : error ? <p role="alert" className="form-error">{error}</p> : prompt ? <>
      <p>Submitted <time dateTime={prompt.submittedAt}>{new Date(prompt.submittedAt).toLocaleString()}</time></p>
      <pre className="last-prompt-text" tabIndex={0}>{prompt.text}</pre>
      <p className="storage-note">Last captured visible input before Enter. Hidden input is not recorded. Custom prompts, collapsed pastes, or text outside the terminal screen may not be captured completely.</p>
      {prompt.truncated && <p className="form-error">This capture may be incomplete.</p>}
    </> : <p>No prompt captured yet. Submit a visible prompt with Enter in this app. Viffr recognizes Shell, Codex, Claude Code, Antigravity and Grok CLI prompts.</p>}
    <div className="dialog-buttons"><span role="status" className="prompt-copy-status">{copyStatus}</span>{prompt && <button type="button" onClick={() => void copy()}>Copy prompt</button>}<button type="button" onClick={onClose}>Close</button></div>
  </dialog>, document.body);
}
