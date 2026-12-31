import { useRef, useState } from "react";
import type { DragEvent, KeyboardEvent } from "react";
import type { WorkspaceRecord } from "../../../../packages/workspaces/index.ts";

type Placement = "before" | "after";
export function useWorkspaceReorder(workspaces: readonly WorkspaceRecord[], disabled: boolean,
  onMove: (id: string, targetId: string, placement: Placement) => Promise<void>) {
  const source = useRef<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [target, setTarget] = useState<{ id: string; placement: Placement } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  function end() { source.current = null; setDragging(null); setTarget(null); }
  async function move(id: string, targetId: string, placement: Placement) {
    if (disabled || id === targetId) return;
    setError(null);
    try {
      await onMove(id, targetId, placement);
      setMessage(`${workspaces.find(item => item.id === id)?.name ?? "Workspace"} moved ${placement} ${workspaces.find(item => item.id === targetId)?.name ?? "workspace"}.`);
    } catch (error) { setError(error instanceof Error ? error.message : "Could not save workspace order."); }
  }
  function start(event: DragEvent, id: string) {
    if (disabled) { event.preventDefault(); return; }
    source.current = id; setDragging(id); setError(null); setMessage("");
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", id);
    const card = event.currentTarget.closest(".workspace-card");
    if (card) event.dataTransfer.setDragImage(card, 30, 30);
  }
  function position(event: DragEvent<HTMLElement>): Placement {
    const card = event.currentTarget.getBoundingClientRect();
    const grid = event.currentTarget.parentElement!;
    // Use vertical halves on a single-column dashboard, horizontal halves on a grid.
    const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
    return (columns === 1 ? event.clientY < card.top + card.height / 2 : event.clientX < card.left + card.width / 2) ? "before" : "after";
  }
  function over(event: DragEvent<HTMLElement>, id: string, placement?: Placement) {
    if (!source.current || disabled) return;
    event.preventDefault(); event.dataTransfer.dropEffect = "move";
    setTarget(source.current === id ? null : { id, placement: placement ?? position(event) });
  }
  function drop(event: DragEvent<HTMLElement>, id: string, placement?: Placement) {
    const moving = source.current;
    if (!moving || disabled) return;
    event.preventDefault(); event.stopPropagation();
    const side = placement ?? position(event);
    end(); move(moving, id, side);
  }
  function keyboard(event: KeyboardEvent, id: string) {
    const index = workspaces.findIndex(item => item.id === id);
    const previous = ["ArrowLeft", "ArrowUp", "Home"].includes(event.key);
    const next = ["ArrowRight", "ArrowDown", "End"].includes(event.key);
    if ((!previous && !next) || disabled) return;
    event.preventDefault(); event.stopPropagation();
    const to = event.key === "Home" ? 0 : event.key === "End" ? workspaces.length - 1 : index + (previous ? -1 : 1);
    const destination = workspaces[to];
    if (index >= 0 && destination) {
      const handle = event.currentTarget as HTMLElement;
      move(id, destination.id, previous ? "before" : "after");
      requestAnimationFrame(() => { if (handle.isConnected) handle.focus(); });
    }
  }
  return { dragging, target, message, error, start, end, over, drop, keyboard, clearTarget: () => setTarget(null) };
}
