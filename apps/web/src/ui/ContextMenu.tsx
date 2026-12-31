import "./context-menu.css";
import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from 'react';

export interface ContextMenuItem {
  label: string; title?: string; shortcut?: string; disabled?: boolean; danger?: boolean; separator?: boolean; run: () => void;
}
export function ContextMenu({ point, items, onClose, label, footer }: {
  point: { x: number; y: number }; items: ContextMenuItem[]; onClose: () => void; label: string;
  footer?: ReactNode;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    const previous = document.activeElement as HTMLElement | null;
    const position = () => {
      const bounds = element.getBoundingClientRect();
      element.style.left = `${Math.max(8, Math.min(point.x, window.innerWidth - bounds.width - 8))}px`;
      element.style.top = `${Math.max(8, Math.min(point.y, window.innerHeight - bounds.height - 8))}px`;
    };
    position();
    const observer = new ResizeObserver(position); observer.observe(element);
    element.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    return () => { observer.disconnect(); if (element.contains(document.activeElement)) previous?.focus(); };
  }, [point]);
  useEffect(() => {
    const outside = (event: Event) => { if (!menu.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);
  return createPortal(<div ref={menu} className="context-menu" role="menu" aria-label={label} style={{ left: point.x, top: point.y }}
    onPointerDown={event => event.stopPropagation()} onContextMenu={event => event.preventDefault()}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Tab' && footer) {
        event.preventDefault();
        const fields = [...menu.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)')];
        const index = fields.indexOf(document.activeElement as HTMLElement);
        fields[(index + (event.shiftKey ? -1 : 1) + fields.length) % fields.length]?.focus(); return;
      }
      if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); onClose(); return; }
      if ((event.target as HTMLElement).matches('input')) return;
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const buttons = [...menu.current!.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)")];
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (current + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }}>
    {items.map(item => <div key={item.label} role="none">{item.separator && <div role="separator" className="context-menu-separator"/>}<button type="button" role="menuitem" title={item.title} tabIndex={-1} disabled={item.disabled} className={item.danger ? "context-menu-danger" : undefined} onClick={event => { event.stopPropagation(); onClose(); item.run(); }}>{item.label}{item.shortcut && <span>{item.shortcut}</span>}</button></div>)}
    {footer}
  </div>, document.body);
}
