import { useEffect, useRef } from "react";
import { monaco } from "./monaco.ts";

export function DiffView({ original, modified, language, sideBySide = true, ariaLabel = "Compare disk version with your unsaved edits" }: { original: string; modified: string; language: string; sideBySide?: boolean; ariaLabel?: string }) {
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  useEffect(() => {
    if (!container.current) return;
    const instance = monaco.editor.createDiffEditor(container.current, {
      theme: "workspace-dark", automaticLayout: true, readOnly: true, originalEditable: false,
      renderSideBySide: sideBySide, useInlineViewWhenSpaceIsLimited: true, minimap: { enabled: false },
      scrollBeyondLastLine: false, fontSize: 13, ariaLabel,
    });
    const left = monaco.editor.createModel(original, language), right = monaco.editor.createModel(modified, language);
    instance.setModel({ original: left, modified: right }); editor.current = instance;
    return () => { instance.dispose(); left.dispose(); right.dispose(); editor.current = null; };
  }, []);
  useEffect(() => {
    const model = editor.current?.getModel();
    if (!model) return;
    if (model.original.getValue() !== original) model.original.setValue(original);
    if (model.modified.getValue() !== modified) model.modified.setValue(modified);
    monaco.editor.setModelLanguage(model.original, language); monaco.editor.setModelLanguage(model.modified, language);
  }, [original, modified, language]);
  useEffect(() => { editor.current?.updateOptions({ renderSideBySide: sideBySide, ariaLabel }); }, [sideBySide, ariaLabel]);
  return <div className="monaco-surface" ref={container}/>;
}
