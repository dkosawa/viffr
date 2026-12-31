import { localStorage } from '../account.ts';
import { Fragment, useEffect, useRef, useState } from "react";
import type { PointerEvent, ReactNode } from "react";
import { emptySidebarLayout, sidebarOrder, MIN_SIDEBAR_HEIGHT, MAX_SIDEBAR_HEIGHT } from '../../../../packages/workspace-tools/index.ts';
import { useSidebarSettings } from './useSidebarSettings.ts';
import { SidebarLayoutContext } from './SidebarLayout.tsx';
import './resource-sections.css';

const MIN_WIDTH = 160;
const MAX_WIDTH = 560;

/** Keeps the user's preferred width separate from temporary viewport constraints. */
export function WorkspaceSidebar({ id, hostId, workspaceId, expanded, children, sections, footer }: {
  id: string; hostId: string; workspaceId: string; expanded: boolean; children?: ReactNode; footer?: ReactNode;
  sections: { id: string; content: ReactNode }[];
}) {
  const settings = useSidebarSettings(workspaceId);
  const layout = settings.settings.sidebar ?? emptySidebarLayout();
  const ids = sidebarOrder(sections.map(section => section.id), layout);
  const [layoutError, setLayoutError] = useState('');
  const key = `workspace-framework.sidebar-width.v1:${JSON.stringify([hostId, workspaceId])}`;
  const [preferredWidth, setPreferredWidth] = useState<number | null>(() => {
    try {
      const saved = Number(localStorage.getItem(key));
      return Number.isFinite(saved) && saved >= MIN_WIDTH && saved <= MAX_WIDTH ? saved : null;
    } catch { return null; }
  });
  const [availableWidth, setAvailableWidth] = useState(window.innerWidth);
  const [availableHeight, setAvailableHeight] = useState(window.innerHeight);
  const [error, setError] = useState("");
  const aside = useRef<HTMLElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number; initial: number | null; current: number } | null>(null);
  const [resizing, setResizing] = useState(false);
  useEffect(() => {
    const container = aside.current?.parentElement;
    if (!container) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setAvailableWidth(entry.contentRect.width);
    });
    observer.observe(container);
    const heightObserver = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.height > 0) setAvailableHeight(entry.contentRect.height);
    });
    if (scrollArea.current) heightObserver.observe(scrollArea.current);
    return () => { observer.disconnect(); heightObserver.disconnect(); };
  }, []);
  const maximum = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.floor(availableWidth - 246)));
  const defaultWidth = availableWidth <= 560 ? 160 : availableWidth <= 800 ? 180 : 220;
  const clamp = (value: number) => Math.round(Math.max(MIN_WIDTH, Math.min(maximum, value)));
  const width = clamp(preferredWidth ?? defaultWidth);
  function save(next: number | null) {
    setPreferredWidth(next);
    try {
      if (next === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(next));
      setError("");
    } catch { setError("The sidebar width could not be saved in this browser."); }
  }
  function finish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    setResizing(false);
    if (cancelled) setPreferredWidth(current.initial);
    else save(clamp(current.current));
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }
  return <>
    <aside ref={aside} id={id} className="resources" aria-label="Workspace resources" hidden={!expanded} style={{ width }}>
      <div ref={scrollArea} className="workspace-sidebar-sections">
        {error && <p className="host-status" role="status">{error}</p>}
        {(layoutError || settings.error) && <p className="host-status" role="alert">{layoutError || settings.error}</p>}
        <SidebarLayoutContext.Provider value={{ layout, ids, maximum: Math.max(MIN_SIDEBAR_HEIGHT, Math.min(MAX_SIDEBAR_HEIGHT, Math.floor(availableHeight - 24))),
          disabled: !settings.loaded || settings.unsupported || settings.saving || !!settings.error,
          save: async change => {
            setLayoutError('');
            try { await settings.saveSidebar(change); }
            catch (error) { setLayoutError(`The sidebar change could not be saved. ${error instanceof Error ? error.message : String(error)}`); }
          } }}>
          {ids.map(id => <Fragment key={id}>{sections.find(section => section.id === id)!.content}</Fragment>)}
          {children}
        </SidebarLayoutContext.Provider>
      </div>
      {footer && <div className="workspace-sidebar-footer">{footer}</div>}
    </aside>
    <div className={`workspace-sidebar-resizer${resizing ? " is-resizing" : ""}`} hidden={!expanded}
      role="separator" tabIndex={0} aria-label="Resize workspace sidebar" aria-orientation="vertical" aria-controls={id}
      aria-valuemin={MIN_WIDTH} aria-valuemax={maximum} aria-valuenow={width} aria-valuetext={`${width} pixels`}
      title="Drag to resize · Arrow keys adjust · Double-click to reset"
      onPointerDown={event => {
        if (event.button !== 0 || drag.current) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width, initial: preferredWidth, current: width };
        setResizing(true);
      }}
      onPointerMove={event => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        current.current = clamp(current.startWidth + event.clientX - current.startX);
        setPreferredWidth(current.current);
      }}
      onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}
      onDoubleClick={() => save(null)}
      onKeyDown={event => {
        if (drag.current) return;
        const step = event.shiftKey ? 32 : 8;
        const next = event.key === "ArrowLeft" ? width - step : event.key === "ArrowRight" ? width + step
          : event.key === "Home" ? MIN_WIDTH : event.key === "End" ? maximum : null;
        if (next === null) return;
        event.preventDefault();
        save(clamp(next));
      }}><span aria-hidden="true" /></div>
  </>;
}
