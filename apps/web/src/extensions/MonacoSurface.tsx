import { localStorage } from '../account.ts';
import { useEffect, useRef } from "react";
import { monaco } from "./monaco.ts";
import { modelPath } from "./language.ts";

interface Props {
  text: string; path: string; scope: string; viewKey: string; language: string; readOnly: boolean; wrap: boolean;
  onChange: (text: string) => void; onSave: () => void; onPosition: (text: string) => void; onWarning: (text: string) => void;
}
export function MonacoSurface(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const latest = useRef(props); latest.current = props;
  useEffect(() => {
    if (!container.current) return;
    const p = latest.current;
    const key = `workspace-framework.editor-view.v1:${p.viewKey}`;
    const model = monaco.editor.createModel(p.text, p.language, monaco.Uri.from({ scheme: "workspace-file", path: modelPath(p.path, p.scope) }));
    const instance = monaco.editor.create(container.current, {
      model, theme: "workspace-dark", automaticLayout: true, minimap: { enabled: false }, readOnly: p.readOnly,
      fontSize: 13, lineHeight: 21, fontFamily: "'SFMono-Regular', Consolas, 'Liberation Mono', monospace",
      padding: { top: 14, bottom: 16 }, scrollBeyondLastLine: false, smoothScrolling: true,
      wordWrap: p.wrap ? "on" : "off", bracketPairColorization: { enabled: true },
      ariaLabel: `Edit ${p.path}`, fixedOverflowWidgets: true,
    });
    editor.current = instance;
    try { const saved = localStorage.getItem(key); if (saved) instance.restoreViewState(JSON.parse(saved)); }
    catch { p.onWarning("Cursor position could not be restored."); }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const persist = () => {
      try { localStorage.setItem(key, JSON.stringify(instance.saveViewState())); }
      catch { latest.current.onWarning("Cursor position could not be saved in this browser."); }
    };
    const schedule = () => { clearTimeout(timer); timer = setTimeout(persist, 300); };
    const position = () => {
      const point = instance.getPosition();
      if (point) latest.current.onPosition(`Ln ${point.lineNumber}, Col ${point.column}`);
      schedule();
    };
    const subscriptions = [
      instance.onDidChangeModelContent(() => latest.current.onChange(instance.getValue())),
      instance.onDidChangeCursorPosition(position), instance.onDidScrollChange(schedule),
    ];
    instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => latest.current.onSave());
    window.addEventListener("pagehide", persist);
    position();
    return () => {
      clearTimeout(timer); persist(); window.removeEventListener("pagehide", persist);
      for (const subscription of subscriptions) subscription.dispose();
      instance.dispose(); model.dispose(); editor.current = null;
    };
  }, [props.path, props.scope, props.viewKey]);
  useEffect(() => {
    const instance = editor.current;
    if (!instance || instance.getValue() === props.text) return;
    const view = instance.saveViewState();
    instance.setValue(props.text);
    instance.restoreViewState(view);
  }, [props.text]);
  useEffect(() => {
    const instance = editor.current;
    instance?.updateOptions({ readOnly: props.readOnly, wordWrap: props.wrap ? "on" : "off" });
    if (instance?.getModel()) monaco.editor.setModelLanguage(instance.getModel()!, props.language);
  }, [props.readOnly, props.language, props.wrap]);
  return <div className="monaco-surface" ref={container}/>;
}
