import type { ReactNode, PointerEvent } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { arrange, clampBounds, moveWindow, titleBarSnapMode } from "../../../packages/window-state/index.ts";
import type { WindowState, WindowMode, Viewport } from "../../../packages/window-state/index.ts";
import { SnapMenu } from "./SnapMenu.tsx";
import './desktop-window.css';
import { WindowCloseContext } from './ui/WindowCloseAction.ts';
import type { WindowCloseAction } from './ui/WindowCloseAction.ts';

export function DesktopWindow({ state, title, icon, viewport, onChange, onFocus, onClose, onMinimize, children, focusRequest, contentCloses, minimizeTitle, fixed = false }: {
  state: WindowState; title: string; viewport: Viewport;
  /** App/resource icon, shared with the sidebar. Unknown resources use a window glyph. */
  icon?: ReactNode;
  focusRequest?: number;
  onChange: (next: WindowState) => void; onFocus: () => void; onClose: () => void; children: ReactNode;
  /** Shown when given; a minimized window stays mounted but hidden, so its content keeps its state. */
  onMinimize?: () => void;
  minimizeTitle?: string;
  fixed?: boolean;
  /** Wait for the app to register its close action; never silently close a still-loading app. */
  contentCloses?: boolean;
}) {
  const [closeAction, setCloseAction] = useState<WindowCloseAction | null>(null);
  const element = useRef<HTMLElement>(null);
  const handledFocus = useRef<number | undefined>(undefined);
  const finishDrag = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => finishDrag.current?.(), []);
  useLayoutEffect(() => {
    if (focusRequest === undefined || handledFocus.current === focusRequest) return;
    handledFocus.current = focusRequest;
    const content = element.current?.querySelector<HTMLElement>('.xterm-helper-textarea, .monaco-editor textarea, [contenteditable="true"], input:not(:disabled), textarea:not(:disabled)');
    (content ?? element.current)?.focus({ preventScroll: true });
  }, [focusRequest]);
  function drag(event: PointerEvent<HTMLDivElement>, resize = false) {
    if (fixed || event.button !== 0 || (resize && state.mode !== "floating") || (event.target as Element).closest(".window-actions")) return;
    event.preventDefault();
    finishDrag.current?.();
    onFocus();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const startX = event.clientX, startY = event.clientY;
    const rect = target.parentElement!.getBoundingClientRect();
    const start = { x: state.bounds.x + startX - rect.left, y: state.bounds.y + startY - rect.top };
    let moved = false;
    let nextState = state;
    let frame: number | undefined;
    const paint = () => {
      frame = undefined;
      if (!element.current) return;
      const { x, y, width, height } = nextState.bounds;
      Object.assign(element.current.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    };
    const move = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      const dx = next.clientX - startX, dy = next.clientY - startY;
      if (!moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
      moved = true;
      if (resize) {
        const bounds = clampBounds({ ...state.bounds, width: state.bounds.width + dx, height: state.bounds.height + dy }, viewport);
        nextState = { ...state, bounds, floatingBounds: bounds };
      } else nextState = moveWindow(state, start, { x: start.x + dx, y: start.y + dy }, viewport);
      // Paint at display cadence; keep React, editors and layout persistence out of pointermove.
      frame ??= requestAnimationFrame(paint);
    };
    const cleanup = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", end);
      target.removeEventListener("pointercancel", end);
      target.removeEventListener("lostpointercapture", end);
      if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
      finishDrag.current = undefined;
    };
    const end = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      cleanup();
      if (moved) { paint(); onChange(nextState); }
    };
    finishDrag.current = cleanup;
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", end);
    target.addEventListener("lostpointercapture", end);
  }
  const snap = (mode: WindowMode) => onChange(arrange(state, mode, viewport));
  return <WindowCloseContext.Provider value={setCloseAction}><section ref={element} data-window-id={state.id} tabIndex={-1} className={`desktop-window${state.minimized ? " is-minimized" : ""}`} aria-label={title} hidden={state.minimized} style={{ left: state.bounds.x, top: state.bounds.y, width: state.bounds.width, height: state.bounds.height }}
    onPointerDown={onFocus} onFocus={onFocus}>
    <div className="window-title" title={fixed ? undefined : state.mode === "floating" ? "Drag to move · Double-click: left third → left half · middle third → full size · right third → right half" : "Drag or double-click to restore floating"} onPointerDown={event => drag(event)} onDoubleClick={event => {
      if (fixed || (event.target as Element).closest(".window-actions")) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      snap(state.mode === "floating" ? titleBarSnapMode(event.clientX - bounds.left, bounds.width) : "floating");
    }}><span className="window-caption"><span className="window-title-icon" aria-hidden="true">{icon ?? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/></svg>}</span><strong>{title}</strong></span><div className="window-actions">
      {onMinimize && <button title={minimizeTitle ?? 'Minimize to sidebar'} aria-label="Minimize view" onClick={onMinimize}><svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M2 9h8"/></svg></button>}
      {!fixed && <SnapMenu mode={state.mode} onSnap={snap} />}
      <button title={contentCloses ? closeAction?.title ?? 'Loading close controls…' : 'Close view'}
        aria-label={contentCloses ? closeAction?.label ?? 'Close terminal' : 'Close view'} disabled={contentCloses && (!closeAction || closeAction.disabled)}
        onClick={() => { if (contentCloses) closeAction?.onClose(); else onClose(); }}>×</button>
    </div></div>{children}
    {!fixed && state.mode === "floating" && <div className="resize-handle" title="Drag to resize window" onPointerDown={event => drag(event, true)} />}
  </section></WindowCloseContext.Provider>;
}
