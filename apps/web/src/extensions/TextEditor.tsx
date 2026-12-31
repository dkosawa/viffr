import { useState } from "react";
import Markdown from "react-markdown";
import type { ViewerProps } from "./types.ts";
import { useDocument } from "./useDocument.ts";
import { MonacoSurface } from "./MonacoSurface.tsx";
import { DiffView } from "./DiffView.tsx";
import { monaco } from "./monaco.ts";
import { languageForPath } from "./language.ts";

const languages = monaco.languages.getLanguages().map(item => ({ id: item.id, name: item.aliases?.[0] ?? item.id })).sort((a, b) => a.name.localeCompare(b.name));
export function TextEditor(props: ViewerProps & { markdown?: boolean }) {
  const doc = useDocument(props);
  const [language, setLanguage] = useState(() => languageForPath(props.file.path));
  const [wrap, setWrap] = useState(!!props.markdown);
  // A new document starts where it can be written; existing Markdown opens as a preview.
  const [mode, setMode] = useState<"source" | "split" | "preview">(props.actions?.untitled ? "split" : "preview");
  const [compare, setCompare] = useState(false);
  const [position, setPosition] = useState("Ln 1, Col 1");
  const [warning, setWarning] = useState("");
  function downloadDraft() {
    const url = URL.createObjectURL(new Blob([(doc.bom ? "\ufeff" : "") + doc.text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = props.file.name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const actions = props.actions;
  // The view moves to the new file; drop this document's edits so they don't return as a recovery draft.
  async function saveAs() { if (actions && await actions.saveAs(doc.text, doc.bom)) doc.session.discardEdits(); }
  const save = () => { if (actions?.untitled) void saveAs(); else void doc.save(); };
  return <div className="viewer code-viewer" onKeyDown={event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); if (event.shiftKey && actions) void saveAs(); else save(); }
  }}>
    <div className="editor-tools">
      {actions && <div className="editor-file-actions">
        <select aria-label="New file" title="New file" value="" onChange={event => { if (event.target.value) actions.newFile(event.target.value); }}>
          <option value="">New…</option>{actions.creators.map(creator => <option key={creator.id} value={creator.id}>{creator.title}</option>)}
        </select>
        <button className="editor-tool" title="Open a file" onClick={actions.open}>Open…</button>
        <button className="editor-tool" title="Save a copy under another name (Ctrl+Shift+S / ⇧⌘S)" disabled={!doc.ready || doc.saving} onClick={() => void saveAs()}>Save as…</button>
      </div>}
      <span className={`document-state ${doc.dirty || actions?.untitled ? "is-dirty" : ""}`} title={actions?.untitled ? "Not saved to a file yet · recovery stays in this browser" : doc.dirty ? "Unsaved edits · recovery stays in this browser" : "No unsaved edits"}><i/>{!doc.ready ? "Opening" : actions?.untitled ? "New file" : doc.dirty ? "Unsaved" : "Saved"}</span>
      <select aria-label="Editor language" value={language} onChange={event => setLanguage(event.target.value)}>{languages.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
      <button className="editor-tool" aria-pressed={wrap} title="Toggle word wrap" onClick={() => setWrap(value => !value)}>Wrap</button>
      {props.markdown && <div className="editor-modes" aria-label="Markdown view">{(["source", "split", "preview"] as const).map(value => <button key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>{value}</button>)}</div>}
      <span className="editor-spacer"/>
      {!actions?.untitled && <button className="editor-tool" title="Check for changes on disk" disabled={doc.saving} onClick={() => void (doc.ready ? doc.session.refresh() : doc.session.load())}>↻ <span>Reload</span></button>}
      <button className="editor-save" title={actions?.untitled ? "Choose where to save (Ctrl+S / ⌘S)" : "Save file (Ctrl+S / ⌘S)"} disabled={!doc.ready || doc.saving || (!actions?.untitled && (!doc.dirty || !!doc.conflict || !doc.file.writable))} onClick={save}>{doc.saving ? "Saving…" : actions?.untitled ? "Save…" : "Save"}</button>
    </div>
    {doc.conflict && <div className="editor-conflict" role="alert"><div><strong>Changed on disk</strong><span>Your edits are safe. Compare both versions before saving.</span></div><div className="editor-conflict-actions">
      <button onClick={() => setCompare(value => !value)}>{compare ? "Back to editor" : "Compare"}</button>
      <button onClick={() => { if (window.confirm("Discard your unsaved edits and use the current disk version?")) { doc.session.resolveConflict(false); setCompare(false); } }}>Use disk</button>
      <button onClick={() => { if (window.confirm("Keep your edits as the full replacement for the disk version? Nothing is written until you press Save.")) { doc.session.resolveConflict(true); setCompare(false); } }}>Keep my edits</button>
    </div></div>}
    {(doc.error || doc.recoveryError || warning) && <div className="editor-error" role="alert"><span>{[doc.error, doc.recoveryError, warning].filter(Boolean).join(" · ")}</span>{doc.ready && <button onClick={downloadDraft}>Download edits</button>}</div>}
    <div className="editor-body">
      {!doc.ready ? <div className="saved-window-placeholder">{doc.error ? "Unable to open this file. Use Reload to retry." : "Opening editor…"}</div> : <>
        <div className={`editor-work ${props.markdown ? `markdown-${mode}` : ""}`} hidden={compare && !!doc.conflict}>
          <div className="editor-source" hidden={props.markdown && mode === "preview"}><MonacoSurface text={doc.text} path={props.file.path} scope={props.scope ?? "demo"} viewKey={props.viewKey ?? props.file.id} language={language} readOnly={!doc.file.writable} wrap={wrap}
            onChange={doc.setText} onSave={save} onPosition={setPosition} onWarning={setWarning}/></div>
          {props.markdown && mode !== "source" && <article className="markdown editor-preview" aria-label="Markdown preview"><Markdown skipHtml components={{ img: ({ alt }) => <span>[Image: {alt}]</span>, a: ({ children, href }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> }}>{doc.text}</Markdown></article>}
        </div>
        {compare && doc.conflict && <div className="editor-comparison"><div className="diff-labels"><span>On disk</span><span>Your edits</span></div><DiffView original={doc.conflict.text} modified={doc.text} language={language}/></div>}
      </>}
    </div>
    <footer className="editor-status"><span role="status">{doc.saving ? "Saving…" : !doc.ready ? "Opening…" : actions?.untitled ? "Not saved to a file yet · recovery in this browser" : doc.dirty ? "Unsaved edits · recovery in this browser" : doc.status}</span><span>{!doc.file.writable && "Read-only · "}{position} <b>·</b> UTF-8{doc.bom ? " BOM" : ""} <b>·</b> {doc.text.includes("\r\n") ? "CRLF" : "LF"}</span></footer>
  </div>;
}
