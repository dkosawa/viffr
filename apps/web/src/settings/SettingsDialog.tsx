import { localStorage } from '../account.ts';
import { useEffect, useRef, useState } from "react";
import type { PointerEvent, ReactNode } from "react";
import "./settings.css";

export interface SettingsSection { id: string; title: string; content: ReactNode }

interface Bounds { x: number; y: number; width: number; height: number }
const BOUNDS_KEY = "workspace-framework.settings-dialog.v1";
const MARGIN = 16, MIN_WIDTH = 520, MIN_HEIGHT = 360;
// Phone-sized windows keep the full-width layout from settings.css; there is no room to move or resize.
const compactViewport = () => window.innerWidth <= 600;
function fit(bounds: Bounds): Bounds {
  const maxWidth = window.innerWidth - 2 * MARGIN, maxHeight = window.innerHeight - 2 * MARGIN;
  const width = Math.round(Math.max(Math.min(MIN_WIDTH, maxWidth), Math.min(bounds.width, maxWidth)));
  const height = Math.round(Math.max(Math.min(MIN_HEIGHT, maxHeight), Math.min(bounds.height, maxHeight)));
  return { width, height, x: Math.round(Math.max(MARGIN, Math.min(bounds.x, window.innerWidth - width - MARGIN))),
    y: Math.round(Math.max(MARGIN, Math.min(bounds.y, window.innerHeight - height - MARGIN))) };
}
function centered(width = 780, height = 600): Bounds {
  return fit({ width, height, x: (window.innerWidth - width) / 2, y: (window.innerHeight - height) / 2 });
}
/** One remembered size and position for every settings dialog in this browser. */
function savedBounds(): Bounds {
  try {
    const saved = JSON.parse(localStorage.getItem(BOUNDS_KEY) ?? "null") as Bounds | null;
    if (saved && [saved.x, saved.y, saved.width, saved.height].every(Number.isFinite)) return fit(saved);
  } catch { /* Unreadable or unavailable storage falls back to the default. */ }
  return centered();
}

/** Sections own their schemas, persistence and save controls. The dialog keeps one size across tabs, moves by its heading and resizes from its corner. */
export function SettingsDialog({ workspaceName, sections, onClose, title = "Workspace settings", initialSection }: { title?: string; workspaceName: string; sections: readonly SettingsSection[]; onClose: () => void; initialSection?: string }) {
  const dialog = useRef<HTMLDialogElement>(null), titleId = "workspace-settings-title";
  const [selected, setSelected] = useState(sections.find(section => section.id === initialSection)?.id ?? sections[0]?.id);
  const [bounds, setBounds] = useState(savedBounds), [compact, setCompact] = useState(compactViewport);
  const drag = useRef<{ pointerId: number; x: number; y: number; start: Bounds } | null>(null);
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  useEffect(() => {
    const resize = () => { setCompact(compactViewport()); setBounds(current => fit(current)); };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  // The corner handle resizes the element directly; mirror its size into state so tabs and saves use it.
  useEffect(() => {
    const node = dialog.current;
    if (!node || compact) return;
    const observer = new ResizeObserver(() => setBounds(current => current.width === node.offsetWidth && current.height === node.offsetHeight ? current
      : { ...current, width: node.offsetWidth, height: node.offsetHeight }));
    observer.observe(node);
    return () => observer.disconnect();
  }, [compact]);
  useEffect(() => {
    if (compact) return;
    const timer = setTimeout(() => { try { localStorage.setItem(BOUNDS_KEY, JSON.stringify(bounds)); } catch { /* Size and position are a convenience. */ } }, 300);
    return () => clearTimeout(timer);
  }, [bounds, compact]);
  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (compact || event.button !== 0 || (event.target as HTMLElement).closest("button, a, input, select, textarea")) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, start: bounds };
  }
  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    setBounds(fit({ ...current.start, x: current.start.x + event.clientX - current.x, y: current.start.y + event.clientY - current.y }));
  }
  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId === event.pointerId) drag.current = null;
  }
  return <dialog className={`create-dialog settings-dialog${compact ? "" : " is-placed"}`} ref={dialog} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose(); }}
    style={compact ? undefined : { left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height }}>
    <div className="dialog-heading" title={compact ? undefined : "Drag to move · Double-click to reset size and position"} onPointerDown={startDrag} onPointerMove={moveDrag}
      onPointerUp={endDrag} onPointerCancel={endDrag} onDoubleClick={event => { if (!compact && !(event.target as HTMLElement).closest("button")) setBounds(centered()); }}>
      <div><h2 id={titleId}>{title}</h2><p>{workspaceName}</p></div><button className="quiet-button" aria-label="Close settings" onClick={onClose}>×</button>
    </div>
    <div className="settings-layout"><nav aria-label="Settings sections">{sections.map(section =>
      <button key={section.id} aria-current={selected === section.id ? "page" : undefined} onClick={() => setSelected(section.id)}>{section.title}</button>)}</nav>
      <div className="settings-content">{sections.find(section => section.id === selected)?.content}</div>
    </div>
  </dialog>;
}
