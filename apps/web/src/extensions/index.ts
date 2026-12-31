import type { ComponentType } from "react";
import { FileHandlerRegistry } from "../../../../packages/file-handlers/index.ts";
import type { ViewerProps } from "./types.ts";

export const fileHandlers = new FileHandlerRegistry<{ default: ComponentType<ViewerProps> }>();
fileHandlers.register({ id: "text", title: "Text editor", matches: [{ kind: "text" }], priority: 10,
  capabilities: ["view", "edit"], creates: { title: "Text file", name: "untitled.txt", mime: "text/plain" }, load: () => import("./TextViewer.tsx") });
fileHandlers.register({ id: "markdown", title: "Markdown editor", matches: [{ extension: ".md", kind: "text" }, { mime: "text/markdown", kind: "text" }], priority: 20,
  capabilities: ["view", "edit"], creates: { title: "Markdown file", name: "untitled.md", mime: "text/markdown" }, load: () => import("./MarkdownViewer.tsx") });
// Notes are .vnote files; the viewer opens the note inside, by the ID the file holds.
fileHandlers.register({ id: "note-editor", title: "Note editor", matches: [{ extension: ".vnote" }], priority: 30,
  capabilities: ["view", "edit"], load: () => import("../notes/NoteFileViewer.tsx") });
// Viffs are .viff folders; the Viff editor app opens them, so this only covers a regular file with that name.
fileHandlers.register({ id: "viff-viewer", title: "Viff editor", matches: [{ extension: ".viff" }], priority: 30,
  capabilities: ["view"], load: () => import("../viffs/ViffFileNotice.tsx") });
fileHandlers.register({ id: "viffr-app", title: "Web app", matches: [{ extension: ".vapp", kind: "text" }], priority: 40,
  capabilities: ["view"], load: () => import("../viffr-apps/ViffrAppViewer.tsx") });
// A complete example contribution: no changes to file-opening or window code.
fileHandlers.register({ id: "hex", title: "Hex viewer", matches: [{}], priority: 0,
  capabilities: ["view"], load: () => import("./HexViewer.tsx") });
