import { createContext, useContext, useEffect, useRef } from 'react';
import type { PointerEvent } from 'react';
import { MIN_SIDEBAR_HEIGHT } from '../../../../packages/workspace-tools/index.ts';
import type { SidebarChange, SidebarLayout } from '../../../../packages/workspace-tools/index.ts';

export const SidebarLayoutContext = createContext<{
  layout: SidebarLayout; ids: string[]; maximum: number; disabled: boolean;
  save: (change: SidebarChange) => Promise<void>;
} | null>(null);
export const useSidebarLayout = () => useContext(SidebarLayoutContext);

export function SidebarResizeHandle({ id, title, contentId, height, onPreview }: {
  id: string; title: string; contentId: string; height?: number; onPreview: (height: number | null) => void;
}) {
  const layout = useSidebarLayout()!;
  const drag = useRef<{ pointerId: number; startY: number; startHeight: number; current: number; moved: boolean } | null>(null);
  const clamp = (height: number) => Math.round(Math.max(MIN_SIDEBAR_HEIGHT, Math.min(layout.maximum, height)));
  const measured = (target: HTMLElement) => target.closest('section')!.getBoundingClientRect().height;
  function finish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (cancelled || !current.moved) onPreview(null);
    else void layout.save({ kind: 'resize', id, height: current.current }).finally(() => onPreview(null));
  }
  return <div className="resource-section-resizer" role="separator" tabIndex={layout.disabled ? -1 : 0} aria-disabled={layout.disabled}
    aria-label={`Resize ${title} height`} aria-orientation="horizontal" aria-controls={contentId}
    aria-valuemin={MIN_SIDEBAR_HEIGHT} aria-valuemax={layout.maximum} aria-valuenow={height}
    aria-valuetext={height === undefined ? 'Automatic height' : `${height} pixels`}
    title="Drag to resize · Up/Down adjust · Double-click or Enter for automatic height"
    onPointerDown={event => {
      if (event.button !== 0 || layout.disabled || drag.current) return;
      event.preventDefault(); event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      const startHeight = measured(event.currentTarget);
      drag.current = { pointerId: event.pointerId, startY: event.clientY, startHeight, current: startHeight, moved: false };
    }} onPointerMove={event => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId) return;
      const delta = event.clientY - current.startY;
      if (!current.moved && Math.abs(delta) < 3) return;
      current.moved = true; current.current = clamp(current.startHeight + delta);
      onPreview(current.current);
    }} onPointerUp={event => finish(event)} onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}
    onDoubleClick={() => { if (!layout.disabled) void layout.save({ kind: 'resize', id, height: null }); }}
    onKeyDown={event => {
      if (drag.current) {
        if (event.key === 'Escape') {
          event.preventDefault(); const pointerId = drag.current.pointerId; drag.current = null; onPreview(null);
          if (event.currentTarget.hasPointerCapture(pointerId)) event.currentTarget.releasePointerCapture(pointerId);
        }
        return;
      }
      if (layout.disabled) return;
      const step = event.shiftKey ? 32 : 8, current = height ?? measured(event.currentTarget);
      const next = event.key === 'ArrowUp' ? current - step : event.key === 'ArrowDown' ? current + step
        : event.key === 'Home' ? MIN_SIDEBAR_HEIGHT : event.key === 'End' ? layout.maximum : null;
      if (next === null && event.key !== 'Enter') return;
      event.preventDefault(); void layout.save({ kind: 'resize', id, height: next === null ? null : clamp(next) });
    }}><span aria-hidden="true"/></div>;
}

export function SidebarMoveHandle({ id, title }: { id: string; title: string }) {
  const layout = useSidebarLayout()!;
  const finish = useRef<(() => void) | undefined>(undefined);
  const order = JSON.stringify(layout.ids);
  useEffect(() => () => finish.current?.(), [order]);
  function saveMove(change: SidebarChange, target: HTMLButtonElement, reveal = false) {
    void layout.save(change).then(() => requestAnimationFrame(() => {
      // Moving a keyed section or temporarily disabling its grip can drop browser focus.
      if (target.isConnected && (document.activeElement === document.body || document.activeElement === target)) {
        target.focus({ preventScroll: true });
        if (reveal) target.scrollIntoView({ block: 'nearest' });
      }
    }));
  }
  function start(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || layout.disabled) return;
    event.preventDefault(); finish.current?.();
    const target = event.currentTarget, section = target.closest<HTMLElement>('[data-sidebar-section]')!, sidebar = section.closest<HTMLElement>('.workspace-sidebar-sections')!;
    target.focus({ preventScroll: true }); target.setPointerCapture(event.pointerId);
    const origin = event.clientY;
    let y = origin, moved = false, frame: number | undefined;
    let destination: { id: string; placement: 'before' | 'after' } | undefined;
    const sections = [...sidebar.querySelectorAll<HTMLElement>('[data-sidebar-section]')];
    const clearMarkers = () => sections.forEach(node => { delete node.dataset.dropPlacement; });
    const locate = () => {
      clearMarkers();
      const others = sections.filter(node => node !== section);
      const next = others.find(node => { const rect = node.getBoundingClientRect(); return y < rect.top + rect.height / 2; });
      const node = next ?? others.at(-1);
      destination = node ? { id: node.dataset.sidebarSection!, placement: next ? 'before' : 'after' } : undefined;
      if (node && destination) node.dataset.dropPlacement = destination.placement;
    };
    const scroll = () => {
      const rect = sidebar.getBoundingClientRect();
      const speed = y < rect.top + 32 ? -8 : y > rect.bottom - 32 ? 8 : 0;
      if (speed) sidebar.scrollTop += speed;
      locate(); frame = requestAnimationFrame(scroll);
    };
    const move = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      y = next.clientY;
      if (!moved && Math.abs(y - origin) < 4) return;
      moved = true; section.classList.add('is-moving-section'); locate();
      frame ??= requestAnimationFrame(scroll);
    };
    const cleanup = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      clearMarkers(); section.classList.remove('is-moving-section');
      target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', cancel); target.removeEventListener('lostpointercapture', cancel);
      if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
      finish.current = undefined;
    };
    const cancel = (next?: globalThis.PointerEvent) => { if (!next || next.pointerId === event.pointerId) cleanup(); };
    const end = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      move(next); cleanup();
      if (moved && destination) saveMove({ kind: 'move', id, targetId: destination.id, placement: destination.placement, ids: layout.ids }, target);
    };
    finish.current = cancel;
    target.addEventListener('pointermove', move); target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', cancel); target.addEventListener('lostpointercapture', cancel);
  }
  return <button type="button" className="resource-section-move" disabled={layout.disabled || layout.ids.length < 2}
    aria-label={`Move ${title}`} title="Drag to reorder · Up/Down move this item" onPointerDown={start} onKeyDown={event => {
      if (finish.current) { if (event.key === 'Escape') { event.preventDefault(); finish.current(); } return; }
      if (layout.disabled || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const index = layout.ids.indexOf(id);
      const target = event.key === 'Home' ? 0 : event.key === 'End' ? layout.ids.length - 1 : index + (event.key === 'ArrowUp' ? -1 : 1);
      if (target < 0 || target >= layout.ids.length || target === index) return;
      saveMove({ kind: 'move', id, targetId: layout.ids[target]!, placement: target < index ? 'before' : 'after', ids: layout.ids }, event.currentTarget, true);
    }}><svg aria-hidden="true" width="10" height="16" viewBox="0 0 10 16" fill="currentColor"><circle cx="3" cy="4" r="1"/><circle cx="7" cy="4" r="1"/><circle cx="3" cy="8" r="1"/><circle cx="7" cy="8" r="1"/><circle cx="3" cy="12" r="1"/><circle cx="7" cy="12" r="1"/></svg></button>;
}
