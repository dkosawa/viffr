import type { ViewerProps } from "./types.ts";
import { TextEditor } from "./TextEditor.tsx";

export default function MarkdownViewer(props: ViewerProps) {
  return <TextEditor {...props} markdown/>;
}
