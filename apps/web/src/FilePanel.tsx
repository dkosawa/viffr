import { Component, Suspense, lazy, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { FileDescriptor, FileAccess } from "../../../packages/contracts/index.ts";
import { fileHandlers } from "./extensions/index.ts";
import { fileAccess } from "./demo.ts";
import { useFileDocument } from "./extensions/documents.ts";
import type { EditorFileActions } from "./extensions/types.ts";
import { useAppRules } from "./apps/useAppSettings.ts";
import { associatedApp } from "../../../packages/apps/index.ts";
import "./extensions/editors.css";

class ViewerBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state: { error: string | null } = { error: null };
  static getDerivedStateFromError(error: unknown) { return { error: String(error) }; }
  render() { return this.state.error ? <p role="alert">Viewer failed: {this.state.error}</p> : this.props.children; }
}
export function FilePanel({ file, access = fileAccess, scope = "demo", actions, handler: initialHandler }: {
  file: FileDescriptor; access?: FileAccess; scope?: string; actions?: EditorFileActions;
  /** The editor to start with, such as the one that created an untitled document. Otherwise the file's associated app. */
  handler?: string;
}) {
  const document = useFileDocument(file, access, scope);
  const [preferred, setPreferred] = useState<string | undefined>(initialHandler);
  const rules = useAppRules();
  // Handlers are the file-opening apps' viewers, so an app that is off isn't offered. An app the user associated
  // with the extension is offered even when its own rules don't name it, as long as it handles this kind of content.
  const associated = fileHandlers.get(associatedApp(file.name, rules.settings.associations) ?? "");
  const compatible = associated && associated.capabilities.includes("view") && associated.matches.some(rule => !rule.kind || rule.kind === file.kind);
  const candidates = [...(compatible && !fileHandlers.candidates(file).includes(associated) ? [associated] : []), ...fileHandlers.candidates(file)].filter(candidate => rules.enabled(candidate.id));
  const handler = [preferred, rules.fileApp(file.name)].reduce<typeof candidates[number] | undefined>((found, id) => found ?? candidates.find(candidate => candidate.id === id), undefined) ?? candidates[0];
  const Viewer = useMemo(() => handler ? lazy(handler.load) : null, [handler]);
  return <div className="file-panel"><div className="file-toolbar"><span title={file.path}>{handler?.id === "viffr-app" ? "Web app" : file.path}</span>
    <label>Open with <select aria-label={`Open ${file.name} with`} value={handler?.id ?? ""}
      onChange={event => setPreferred(event.target.value)}>{candidates.map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.title}</option>)}</select></label></div>
    <ViewerBoundary key={handler?.id}><Suspense fallback={<p>Loading viewer…</p>}>
      {Viewer ? <Viewer file={file} access={access} document={document} scope={scope} viewKey={JSON.stringify([scope, file.id])} actions={actions} /> : <p>No compatible viewer.</p>}
    </Suspense></ViewerBoundary></div>;
}
