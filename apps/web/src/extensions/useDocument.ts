import type { ViewerProps } from "./types.ts";
import { useDocumentState } from "./documents.ts";

export function useDocument({ document }: ViewerProps) {
  if (!document) throw new Error("This editor requires a text document session.");
  return { ...useDocumentState(document), setText: document.edit, save: document.save, session: document };
}
