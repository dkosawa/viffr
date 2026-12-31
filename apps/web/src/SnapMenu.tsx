import { useEffect, useId, useRef, useState } from "react";
import type { WindowMode } from "../../../packages/window-state/index.ts";

const choices: { mode: WindowMode; label: string }[] = [
  { mode: "left", label: "Left half" }, { mode: "right", label: "Right half" },
  { mode: "maximized", label: "Full size" }, { mode: "floating", label: "Restore floating" },
];

function SnapIcon({ mode }: { mode?: WindowMode }) {
  return <svg aria-hidden="true" width="22" height="18" viewBox="0 0 28 22" fill="none" stroke="currentColor" strokeWidth="1.4">
    <rect x="2" y="2" width="24" height="18" rx="3" />
    {mode === "left" && <rect x="4.5" y="4.5" width="8" height="13" rx="1" fill="currentColor" stroke="none" />}
    {mode === "right" && <rect x="15.5" y="4.5" width="8" height="13" rx="1" fill="currentColor" stroke="none" />}
    {mode === "maximized" && <rect x="4.5" y="4.5" width="19" height="13" rx="1" fill="currentColor" stroke="none" />}
    {mode === "floating" && <rect x="8" y="7" width="12" height="8" rx="1.5" fill="currentColor" stroke="none" />}
    {mode === undefined && <path d="M14 2v18M14 11h12" />}
  </svg>;
}

export function SnapMenu({ mode, onSnap }: { mode: WindowMode; onSnap: (mode: WindowMode) => void }) {
  const [opened, setOpened] = useState<"closed" | "hover" | "pinned">("closed");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const open = opened !== "closed";
  useEffect(() => {
    if (opened === "pinned") root.current?.querySelector<HTMLButtonElement>('[role="menuitemradio"]')?.focus();
  }, [opened]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: globalThis.PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpened("closed");
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      const focused = root.current?.contains(document.activeElement);
      setOpened("closed"); if (focused) trigger.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  return <div ref={root} className="snap-control" onPointerEnter={event => {
    if (event.pointerType === "mouse") setOpened(current => current === "closed" ? "hover" : current);
  }} onPointerLeave={() => setOpened(current => current === "hover" ? "closed" : current)}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpened("closed"); }}>
    <button ref={trigger} type="button" className="snap-trigger" title="Snap or restore window" aria-label="Snap or restore window" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
      onClick={() => setOpened(current => current === "pinned" ? "closed" : "pinned")}
      onKeyDown={event => { if (event.key === "ArrowDown") { event.preventDefault(); setOpened("pinned"); } }}><SnapIcon mode={mode} /></button>
    {open && <div className="snap-menu" id={menuId} role="menu" aria-label="Snap window" title="" onKeyDown={event => {
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
        : ["ArrowRight", "ArrowDown"].includes(event.key) ? (index + 1) % buttons.length
        : ["ArrowLeft", "ArrowUp"].includes(event.key) ? (index + buttons.length - 1) % buttons.length : null;
      if (next !== null) { event.preventDefault(); buttons[next]?.focus(); }
    }}>
      {choices.map(choice => <button type="button" key={choice.mode} role="menuitemradio" aria-checked={mode === choice.mode} tabIndex={-1}
        onClick={() => { onSnap(choice.mode); setOpened("closed"); trigger.current?.focus(); }}>
        <SnapIcon mode={choice.mode} /><span>{choice.label}</span>
      </button>)}
    </div>}
  </div>;
}
