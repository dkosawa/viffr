import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { arrange, clampBounds } from "../../../packages/window-state/index.ts";
import type { Viewport, WindowState } from "../../../packages/window-state/index.ts";
import { DesktopWindow } from "./DesktopWindow.tsx";
import "./preview-window.css";

/** Dashboard previews use the same window controls as workspace views. */
export function PreviewWindow({ title, icon, onClose, children, contentCloses, onMinimize, fixed, onFocus, windowId = "preview", cascade = 0, size = { width: 720, height: 560 } }: {
  title: string; icon?: ReactNode; onClose: () => void; children: ReactNode;
  /** Initial size, reduced to fit the dashboard. */
  size?: { width: number; height: number };
  contentCloses?: boolean;
  onMinimize?: () => void;
  fixed?: boolean; onFocus?: () => void; windowId?: string; cascade?: number;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [saved, setSaved] = useState<WindowState | null>(null);
  const initial = useRef({ ...size, windowId, cascade });
  useEffect(() => {
    if (!layer.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry || entry.contentRect.width <= 0 || entry.contentRect.height <= 0) return;
      const size = { width: entry.contentRect.width, height: entry.contentRect.height };
      setViewport(size);
      setSaved(current => {
        if (current) return current;
        const width = Math.min(initial.current.width, size.width - 40);
        const step = initial.current.cascade % 6;
        const bounds = clampBounds({ x: Math.max(20, (size.width - width) / 2) + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 44,
          y: 24 + step * 38, width, height: Math.min(initial.current.height, size.height - 48) }, size);
        return { id: initial.current.windowId, resourceId: initial.current.windowId, mode: "floating", bounds, floatingBounds: bounds };
      });
    });
    observer.observe(layer.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={layer} className="preview-window-layer">
    {viewport && saved && <DesktopWindow state={arrange(saved, fixed ? "maximized" : saved.mode, viewport)} fixed={fixed}
      title={title} icon={icon} viewport={viewport} onChange={setSaved} onFocus={onFocus ?? (() => {})}
      onClose={onClose} contentCloses={contentCloses} onMinimize={onMinimize}
      minimizeTitle="Dismiss this preview · keep terminal running">{children}</DesktopWindow>}
  </div>;
}
