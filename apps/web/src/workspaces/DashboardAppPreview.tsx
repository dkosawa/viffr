import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { arrange, clampBounds, openWindow, raiseWindow } from '../../../../packages/window-state/index.ts';
import type { Viewport, WindowState } from '../../../../packages/window-state/index.ts';
import type { WorkspaceRecord } from '../../../../packages/workspaces/index.ts';
import { DesktopWindow } from '../DesktopWindow.tsx';
import { findApp, serviceProviders, windowApp } from '../apps/registry.ts';
import { useAppRules } from '../apps/useAppSettings.ts';
import { recordAppLaunch } from '../apps/launch-history.ts';
import { isFileHistoryItem, itemHistoryKey, recordItemLaunch } from '../apps/item-history.ts';
import { leaveDocumentViews } from '../extensions/documents.ts';
import { hostFileWindowId } from '../files/file-windows.ts';
import { useAppServices } from '../apps/useAppServices.tsx';
import type { WorkspaceContext } from '../apps/services.ts';
import { WorkspaceSettingsDialog } from '../settings/WorkspaceSettingsDialog.tsx';
import { useStableCallback } from '../ui/useStableCallback.ts';
import { WindowItemIcon } from './taskbar.tsx';
import '../preview-window.css';

/** App windows over the dashboard. Child windows stay here; workspace layouts are never changed. */
export function DashboardAppPreview({ workspace, resourceId, onClose, fixed = false, onFocus }: {
  workspace: WorkspaceRecord; resourceId: string; onClose: () => void;
  fixed?: boolean; onFocus?: () => void;
}) {
  const rules = useAppRules(), layer = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [windows, setWindows] = useState<WindowState[]>([]);
  const [started, setStarted] = useState(false);
  const [settings, setSettings] = useState<{ section?: string } | null>(null);
  useEffect(() => {
    if (!layer.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0 && entry.contentRect.height > 0)
        setViewport({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(layer.current);
    return () => observer.disconnect();
  }, []);
  const open = useStableCallback((id: string) => {
    if (!viewport) return;
    const app = windowApp(id, rules);
    if (app) recordAppLaunch(app.id);
    if (isFileHistoryItem(app, id)) recordItemLaunch(itemHistoryKey(workspace.hostId, workspace.id), id);
    setWindows(current => {
      const next = openWindow(current, id, crypto.randomUUID(), viewport);
      if (current.some(window => window.resourceId === id)) return next;
      const size = app?.windows?.initialSize?.(id) ?? { width: 720, height: 560 };
      const width = Math.min(size.width, viewport.width - 40);
      const bounds = clampBounds({ x: Math.max(20, (viewport.width - width) / 2) + current.length * 16,
        y: 24 + current.length * 16, width, height: Math.min(size.height, viewport.height - 48) }, viewport);
      next[next.length - 1] = { ...next.at(-1)!, bounds, floatingBounds: bounds };
      return next;
    });
  });
  const close = useStableCallback((match: (id: string) => boolean) => setWindows(current => current.some(window => match(window.resourceId))
    ? current.filter(window => !match(window.resourceId)) : current));
  const getWindows = useStableCallback(() => windows);
  const updateWindows = useStableCallback((update: (current: WindowState[]) => WindowState[]) => setWindows(update));
  const openSettings = useStableCallback((section?: string) => setSettings({ section }));
  const openFile = useStableCallback(async (path: string) => {
    const app = findApp(rules.fileApp(path.split(/[\\/]/).at(-1) ?? ''));
    if (app?.openFile) await app.openFile(path, context, app.uses ? services.get(app.uses.id) : undefined);
    else open(hostFileWindowId(path));
  });
  const ready = started && !!viewport;
  const context = useMemo<WorkspaceContext>(() => ({ workspace, ready, initialLocation: null, open, openFile, close, getWindows, updateWindows, openSettings }),
    [workspace, ready, open, openFile, close, getWindows, updateWindows, openSettings]);
  const needed = new Set(windows.map(window => windowApp(window.resourceId, rules)?.uses?.id));
  const runningKey = serviceProviders.filter(provider => needed.has(provider.id)).map(provider => provider.id).join(' ');
  const running = useMemo(() => serviceProviders.filter(provider => runningKey.split(' ').includes(provider.id)), [runningKey]);
  const [services, mounts] = useAppServices(running, context);
  useEffect(() => {
    if (!viewport || started) return;
    open(resourceId); setStarted(true);
  }, [viewport, started, resourceId, open]);
  useEffect(() => { if (started && !windows.length) onClose(); }, [started, windows.length, onClose]);
  return <>{mounts}<div ref={layer} className="preview-window-layer">
    {viewport && windows.map(window => {
      const app = windowApp(window.resourceId, rules), content = app?.windows;
      const service = app?.uses ? services.get(app.uses.id) : undefined;
      const ready = app && content && rules.enabled(app.id) && (!app.uses || services.has(app.uses.id));
      const item = content?.describe(window.resourceId, service);
      return <DesktopWindow key={window.id} fixed={fixed} state={arrange(window, fixed ? 'maximized' : window.mode, viewport)} viewport={viewport}
        title={item?.title ?? 'Unavailable item'} icon={item && <WindowItemIcon item={item} Icon={app?.Icon}/>}
        contentCloses={content?.handlesClose}
        onFocus={() => { onFocus?.(); setWindows(current => raiseWindow(current, window.id)); }}
        onChange={next => setWindows(current => current.map(item => item.id === next.id ? next : item))}
        onMinimize={content?.handlesClose ? () => close(id => id === window.resourceId) : undefined}
        minimizeTitle="Return to dashboard · keep terminal running"
        onClose={() => { if (content?.beforeClose ? content.beforeClose(window.resourceId) : leaveDocumentViews()) close(id => id === window.resourceId); }}>
        <Suspense fallback={<p className="saved-window-placeholder">Loading…</p>}>
          {ready ? <content.Content context={context} services={service} resourceId={window.resourceId}/>
            : <p className="saved-window-placeholder">{app && rules.enabled(app.id) ? 'Loading…' : 'This app is unavailable. Enable it in Apps settings.'}</p>}
        </Suspense>
      </DesktopWindow>;
    })}
  </div>{settings && <WorkspaceSettingsDialog workspaceId={workspace.id} workspaceName={workspace.name} initialSection={settings.section} onClose={() => setSettings(null)}/>}</>;
}
