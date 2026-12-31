import { useEffect, useLayoutEffect, useRef } from 'react';
import type { PointerEvent } from 'react';
import { dividerLimits, resizeDivider, windowDividers } from '../../../../packages/window-state/index.ts';
import type { Viewport, WindowDivider, WindowState } from '../../../../packages/window-state/index.ts';

export function WindowDividers({ windows, viewport, onChange }: {
  windows: WindowState[]; viewport: Viewport;
  onChange: (before: WindowState[], after: WindowState[]) => void;
}) {
  const finish = useRef<(() => void) | undefined>(undefined);
  const desktopRef = useRef<HTMLElement | null>(null);
  // Cancel a preview when another client, visibility change or viewport resize changes its geometry.
  const geometry = JSON.stringify([viewport, windows.map(window => [window.id, window.bounds, window.mode, window.minimized])]);
  useEffect(() => () => finish.current?.(), []);
  useLayoutEffect(() => {
    if (!finish.current) return;
    finish.current();
    // React may leave unchanged style props untouched while a preview is painted.
    for (const node of desktopRef.current?.querySelectorAll<HTMLElement>('.desktop-window') ?? []) {
      const state = windows.find(window => window.id === node.dataset.windowId);
      if (state) Object.assign(node.style, { left: `${state.bounds.x}px`, top: `${state.bounds.y}px`, width: `${state.bounds.width}px`, height: `${state.bounds.height}px` });
    }
    const dividers = windowDividers(windows);
    for (const node of desktopRef.current?.querySelectorAll<HTMLElement>('.window-divider') ?? []) {
      const divider = dividers.find(divider => divider.id === node.dataset.dividerId);
      if (divider) {
        node.style[divider.axis === 'x' ? 'left' : 'top'] = `${divider.position - 4}px`;
        node.setAttribute('aria-valuenow', String(Math.round(divider.position)));
      }
    }
  }, [geometry]);
  function drag(event: PointerEvent<HTMLDivElement>, divider: WindowDivider) {
    if (event.button !== 0) return;
    event.preventDefault();
    finish.current?.();
    const target = event.currentTarget, desktop = target.parentElement!;
    desktopRef.current = desktop;
    target.focus({ preventScroll: true });
    target.setPointerCapture(event.pointerId);
    const origin = divider.axis === 'x' ? event.clientX : event.clientY;
    const nodes = new Map([...desktop.querySelectorAll<HTMLElement>('.desktop-window')].map(node => [node.dataset.windowId, node]));
    const handles = [...desktop.querySelectorAll<HTMLElement>('.window-divider')].filter(node => node.dataset.dividerId === divider.id);
    const before = windows;
    let after = before, delta = 0, frame: number | undefined;
    const paint = (states = after, offset = delta) => {
      for (const state of states) {
        const node = nodes.get(state.id);
        if (node) Object.assign(node.style, { left: `${state.bounds.x}px`, top: `${state.bounds.y}px`, width: `${state.bounds.width}px`, height: `${state.bounds.height}px` });
      }
      for (const handle of handles) handle.style[divider.axis === 'x' ? 'left' : 'top'] = `${divider.position + offset - 4}px`;
      target.setAttribute('aria-valuenow', String(Math.round(divider.position + offset)));
    };
    const preview = () => { frame = undefined; paint(); };
    const move = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      const limits = dividerLimits(before, divider);
      delta = Math.max(limits.min, Math.min(limits.max, Math.round((divider.axis === 'x' ? next.clientX : next.clientY) - origin)));
      after = resizeDivider(before, divider, delta, viewport);
      frame ??= requestAnimationFrame(preview);
    };
    const cleanup = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', cancel);
      target.removeEventListener('lostpointercapture', cancel);
      desktop.classList.remove('is-resizing-windows');
      handles.forEach(handle => handle.classList.remove('is-resizing'));
      if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
      finish.current = undefined;
    };
    const cancel = (next?: globalThis.PointerEvent) => {
      if (next && next.pointerId !== event.pointerId) return;
      cleanup(); paint(before, 0);
    };
    const end = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== event.pointerId) return;
      move(next); cleanup(); paint();
      if (delta) onChange(before, after);
    };
    finish.current = cancel;
    desktop.classList.add('is-resizing-windows');
    handles.forEach(handle => handle.classList.add('is-resizing'));
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', cancel);
    target.addEventListener('lostpointercapture', cancel);
  }
  return windowDividers(windows).flatMap(divider => {
    const limits = dividerLimits(windows, divider), vertical = divider.axis === 'x';
    if (limits.min === 0 && limits.max === 0) return [];
    return divider.segments.map((segment, index) => <div key={`${divider.id}:${index}`} className={`window-divider ${vertical ? 'vertical' : 'horizontal'}`}
      data-divider-id={divider.id} role="separator" tabIndex={0} aria-label={vertical ? 'Resize adjacent window widths' : 'Resize adjacent window heights'}
      aria-orientation={vertical ? 'vertical' : 'horizontal'} aria-valuenow={Math.round(divider.position)}
      aria-valuemin={Math.round(divider.position + limits.min)} aria-valuemax={Math.round(divider.position + limits.max)}
      title="Drag to resize adjacent windows · Arrow keys adjust"
      style={vertical ? { left: divider.position - 4, top: segment.start + 4, width: 8, height: segment.end - segment.start - 8 }
        : { top: divider.position - 4, left: segment.start + 4, height: 8, width: segment.end - segment.start - 8 }}
      onPointerDown={event => drag(event, divider)} onKeyDown={event => {
        if (finish.current) { if (event.key === 'Escape') { event.preventDefault(); finish.current(); } return; }
        const step = event.shiftKey ? 32 : 8;
        const delta = event.key === (vertical ? 'ArrowLeft' : 'ArrowUp') ? -step : event.key === (vertical ? 'ArrowRight' : 'ArrowDown') ? step
          : event.key === 'Home' ? limits.min : event.key === 'End' ? limits.max : null;
        if (delta === null) return;
        event.preventDefault(); onChange(windows, resizeDivider(windows, divider, delta, viewport));
      }}><span aria-hidden="true"/></div>);
  });
}
