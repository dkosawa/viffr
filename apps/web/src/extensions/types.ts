import type { FileAccess, FileDescriptor } from "../../../../packages/contracts/index.ts";
import type { DocumentSession } from "../../../../packages/documents/index.ts";
export interface ViewerProps { file: FileDescriptor; access: FileAccess; document?: DocumentSession; viewKey?: string; scope?: string; actions?: EditorFileActions }
/** File commands a workspace offers its editors. Absent where documents can't be created, such as dashboard previews. */
export interface EditorFileActions {
  /** Never saved: Save asks where to put it. */
  untitled: boolean;
  /** Editors that can start a blank document, for New. */
  creators: readonly { id: string; title: string }[];
  newFile(handlerId: string): void;
  open(): void;
  /** Asks where to save the text; resolves true once it is written and this view has moved to the new file. */
  saveAs(text: string, bom: boolean): Promise<boolean>;
}
