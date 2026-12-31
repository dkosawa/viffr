import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import CssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import HtmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import TsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";

self.MonacoEnvironment = { getWorker: (_id, label) => {
  if (label === "json") return new JsonWorker();
  if (["css", "scss", "less"].includes(label)) return new CssWorker();
  if (["html", "handlebars", "razor"].includes(label)) return new HtmlWorker();
  if (["typescript", "javascript"].includes(label)) return new TsWorker();
  return new EditorWorker();
} };
monaco.editor.defineTheme("workspace-dark", {
  base: "vs-dark", inherit: true, rules: [], colors: {
    "editor.background": "#151c26", "editor.foreground": "#d8e2ed", "editorLineNumber.foreground": "#536578",
    "editorLineNumber.activeForeground": "#b8d2cb", "editor.selectionBackground": "#31574d",
    "editor.lineHighlightBackground": "#1c2733", "editorCursor.foreground": "#a6e2cf",
    "editorWidget.background": "#1c2733", "editorIndentGuide.background1": "#273544",
    "editorGutter.background": "#151c26",
  },
});
export { monaco };
