import { ContextMenu } from "../ui/ContextMenu.tsx";
import type { ContextMenuItem } from "../ui/ContextMenu.tsx";
export type FileMenuItem = ContextMenuItem;
export function FileContextMenu(props: { point: { x: number; y: number }; items: FileMenuItem[]; onClose: () => void }) {
  return <ContextMenu {...props} label="File actions"/>;
}
