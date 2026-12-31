import { localStorage } from '../account.ts';
import { memo, Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import { arrange, openWindow, clampBounds, raiseWindow, minimizeWindow, frontWindow } from "../../../../packages/window-state/index.ts";
import type { Viewport } from "../../../../packages/window-state/index.ts";
import type { WorkspaceRecord } from "../../../../packages/workspaces/index.ts";
import { DesktopWindow } from "../DesktopWindow.tsx";
import { useWorkspaceLayout } from "./useWorkspaceLayout.ts";
import { leaveDocumentViews } from "../extensions/documents.ts";
import { WorkspaceSidebar } from "./WorkspaceSidebar.tsx";
import { AppHeader } from "../AppHeader.tsx";
import { openItems, unavailableItem } from "./open-items.ts";
import { TaskbarContext, WindowItemIcon } from "./taskbar.tsx";
import { CardCarousel, TerminalDashboardButton } from "../sessions/CardCarousel.tsx";
import { usePhoneSize } from "../sessions/useCardSwipe.ts";
import "./desktop.css";
import type { Taskbar, TaskbarWindow } from "./taskbar.tsx";
import { useStableCallback } from "../ui/useStableCallback.ts";
import { useAppServices } from "../apps/useAppServices.tsx";
import { WorkspaceSettingsDialog } from "../settings/WorkspaceSettingsDialog.tsx";
import { WorkspaceBackdrop } from "../appearance/Backdrop.tsx";
import type { AnyServices, WorkspaceContext } from "../apps/services.ts";
import { apps, findApp, serviceProviders, windowApp } from "../apps/registry.ts";
import { hostFileWindowId } from "../files/file-windows.ts";
import type { AppPlugin } from "../apps/types.ts";
import { useAppRules, useAppSettings } from "../apps/useAppSettings.ts";
import { AppGroupSection } from './AppGroupSection.tsx';
import { standaloneSidebarItems } from './StandaloneAppItems.tsx';
import { WindowDividers } from "./WindowDividers.tsx";
import { AppLauncher } from '../apps/AppLauncher.tsx';
import { recordAppLaunch } from '../apps/launch-history.ts';
import { isFileHistoryItem, itemHistoryKey, recordItemLaunch } from '../apps/item-history.ts';

// Memoized: hidden dashboards and kept workspaces skip re-rendering while another view is active.
export const WorkspaceDesktop = memo(function WorkspaceDesktop({ workspace, initialLocation, onDashboard }: {
  workspace: WorkspaceRecord; initialLocation?: {path: string; key: number} | null;
  onDashboard: () => void;
}) {
  const sidebarId = useId();
  const sidebarKey = `workspace-framework.sidebar.v1:${JSON.stringify([workspace.hostId, workspace.id])}`;
  const [sidebarExpanded, setSidebarExpanded] = useState(() => {
    try { return localStorage.getItem(sidebarKey) !== "collapsed"; }
    catch { return true; }
  });
  const [sidebarError, setSidebarError] = useState("");
  function toggleSidebar() {
    const next = !sidebarExpanded;
    setSidebarExpanded(next);
    try { localStorage.setItem(sidebarKey, next ? "expanded" : "collapsed"); setSidebarError(""); }
    catch { setSidebarError("The sidebar’s state could not be saved in this browser."); }
  }
  const { windows, setWindows, error: layoutError, ready: layoutReady, pending: layoutPending, conflict: layoutConflict, retry: retryLayout, reload: reloadLayout } = useWorkspaceLayout(workspace.hostId, workspace.id);
  const [focusRequest, setFocusRequest] = useState<{ id: string; sequence: number } | null>(null);
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const desktop = useRef<HTMLDivElement>(null);
  // Wait for the saved choices, so items don't appear flat and then jump into groups.
  const rules = useAppRules(), settingsLoaded = useAppSettings().loaded;
  const [settings, setSettings] = useState<{ section?: string } | null>(null);
  useEffect(() => {
    if (!desktop.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry || entry.contentRect.width <= 0 || entry.contentRect.height <= 0) return;
      const size = { width: entry.contentRect.width, height: entry.contentRect.height };
      setViewport(size);
    });
    observer.observe(desktop.current);
    return () => observer.disconnect();
  }, []);
  const owner = (resourceId: string) => windowApp(resourceId, rules);
  const open = useStableCallback((id: string) => { if (!viewport || !layoutReady) return;
    const app = owner(id); if (app) recordAppLaunch(app.id);
    if (isFileHistoryItem(app, id)) recordItemLaunch(itemHistoryKey(workspace.hostId, workspace.id), id);
    setWindows(current => {
      const next = openWindow(current, id, crypto.randomUUID(), viewport);
      const size = owner(id)?.windows?.initialSize?.(id);
      if (size && !current.some(w => w.resourceId === id)) {
        const item = next.at(-1)!;
        const bounds = clampBounds({ x: 22, y: 20, ...size }, viewport);
        next[next.length - 1] = { ...item, bounds, floatingBounds: bounds };
      }
      return next;
    });
  });
  const openFile = useStableCallback(async (path: string) => {
    const app = findApp(rules.fileApp(path.split(/[\\/]/).at(-1) ?? ""));
    if (app?.openFile) await app.openFile(path, context, servicesOf(app));
    else open(hostFileWindowId(path));
  });
  const close = useStableCallback((match: (resourceId: string) => boolean) => setWindows(current => current.some(item => match(item.resourceId)) ? current.filter(item => !match(item.resourceId)) : current));
  const updateWindows = useStableCallback((update: (current: typeof windows) => typeof windows) => setWindows(update));
  const openSettings = useStableCallback((section?: string) => setSettings({ section }));
  const getWindows = useStableCallback(() => windows);
  const ready = layoutReady && !!viewport;
  const context = useMemo<WorkspaceContext>(() => ({ workspace, ready, initialLocation: initialLocation ?? null, open, openFile, close, updateWindows, getWindows, openSettings }),
    [workspace, ready, initialLocation, open, openFile, close, updateWindows, getWindows, openSettings]);
  const shownApp = (app: AppPlugin) => rules.enabled(app.id);
  const visible = windows.filter(item => { const app = owner(item.resourceId); return !app || shownApp(app); });
  // Services also run for launchable apps, even before they have a window.
  const neededIds = new Set([...[...visible.map(item => owner(item.resourceId)), ...apps.filter(shownApp)].flatMap(app => app?.uses ? [app.uses.id] : [])]);
  const runningKey = serviceProviders.filter(provider => neededIds.has(provider.id)).map(provider => provider.id).join(" ");
  const running = useMemo<readonly AnyServices[]>(() => serviceProviders.filter(provider => runningKey.split(" ").includes(provider.id)), [runningKey]);
  const [services, mounts] = useAppServices(running, context);
  const servicesOf = (app: AppPlugin | undefined) => app?.uses ? services.get(app.uses.id) : undefined;
  const servicesReady = (app: AppPlugin) => !app.uses || services.has(app.uses.id);
  const items = openItems(visible, resourceId => {
    const app = owner(resourceId);
    return app?.windows ? { ...app.windows.describe(resourceId, servicesOf(app)), toolId: app.id } : unavailableItem(resourceId);
  });
  function selectWindow(id: string) {
    setWindows(current => raiseWindow(current, id));
    setFocusRequest(current => ({ id, sequence: (current?.sequence ?? 0) + 1 }));
  }
  const activate = useStableCallback((resourceId: string, toggle = true) => {
    const window = windows.find(item => item.resourceId === resourceId);
    if (!window) open(resourceId);
    else if (toggle && frontWindow(visible)?.id === window.id) setWindows(current => minimizeWindow(current, window.id));
    else selectWindow(window.id);
  });
  const front = frontWindow(visible)?.id;
  const phone = usePhoneSize();
  // Raising a window changes its stacking order. Keep navigation order independent of it.
  const stack = phone ? items.filter(item => visible.some(w => w.id === item.id && !w.minimized))
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)) : [];
  const stackIndex = stack.findIndex(item => item.id === front);
  const switchable = stack.length > 1 && stackIndex >= 0;
  const stackBar = switchable || (!sidebarExpanded && stackIndex >= 0);
  function switchCard(id: string) {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && desktop.current?.contains(focused)) focused.blur();
    setWindows(current => raiseWindow(current, id));
  }
  const statuses = visible.map(window => { const app = owner(window.resourceId); return app?.windows?.status?.(window.resourceId, servicesOf(app)); });
  // Rebuilt only when something it shows changes, so sidebar sections don't re-render while windows move.
  const taskbarKey = JSON.stringify([front, visible.map(window => [window.id, window.resourceId, !!window.minimized]), items.map(item => [item.title, item.detail]), statuses]);
  const taskbar = useMemo<Taskbar>(() => {
    const grouped = new Map<string, TaskbarWindow[]>(), presence = new Map<string, TaskbarWindow["presence"]>(), status = new Map<string, TaskbarWindow["status"]>();
    visible.forEach((window, index) => {
      const app = owner(window.resourceId), item = items.find(entry => entry.id === window.id);
      const state = window.minimized ? "minimized" : window.id === front ? "front" : "open";
      presence.set(window.resourceId, state); status.set(window.resourceId, statuses[index]);
      if (!app || !item) return;
      grouped.set(app.id, [...grouped.get(app.id) ?? [], { window, item, presence: state, Icon: app.Icon, status: statuses[index] }]);
    });
    // Raising a window must not reorder its sidebar entry, so entries keep a stable, alphabetical order.
    for (const list of grouped.values()) list.sort((a, b) => a.item.title.localeCompare(b.item.title) || a.window.id.localeCompare(b.window.id));
    return { windows: grouped, presence: resourceId => presence.get(resourceId), status: resourceId => status.get(resourceId), activate };
  }, [taskbarKey, activate, rules]); // eslint-disable-line react-hooks/exhaustive-deps
  const openResources = (app: AppPlugin) => taskbar.windows.get(app.id)?.map(entry => entry.window.resourceId) ?? [];
  const sections = !settingsLoaded ? [] : apps.filter(shownApp).flatMap(app => {
    const opened = openResources(app), services = servicesOf(app);
    if (!rules.grouped(app.id)) return standaloneSidebarItems(app, context, services, servicesReady(app), opened);
    // A group appears once something is docked in it: a minimized window, or a resource without one (a running terminal).
    const docked = [...opened, ...app.windows?.resources?.(services) ?? []].some(id => { const presence = taskbar.presence(id); return presence === undefined || presence === 'minimized'; });
    return docked ? [{ id: app.id, content: <AppGroupSection app={app} context={context} services={services} ready={servicesReady(app)} openResources={opened}/> }] : [];
  });
  const shown = visible.filter(window => !window.minimized);
  const displayed = viewport ? visible.map(window => arrange(window, window.mode, viewport)) : [];
  const unavailable = (app: AppPlugin) => {
    if (!rules.enabled(app.id)) return 'Off · Enable in Manage apps';
    if (!ready || !settingsLoaded || !servicesReady(app)) return 'Connecting to workspace…';
    if (!app.launch && !app.LaunchDialog) return 'No launch action available';
    return undefined;
  };
  const launcher = <AppLauncher apps={apps} context={context} servicesOf={servicesOf} appForResource={owner} unavailable={unavailable}/>;
  return <TaskbarContext.Provider value={taskbar}><AppHeader workspaceName={workspace.name} onDashboard={onDashboard} onSettings={() => openSettings()} sidebarControl={
    <button type="button" className="workspace-sidebar-toggle" aria-expanded={sidebarExpanded} aria-controls={sidebarId}
      aria-label={`${sidebarExpanded ? "Collapse" : "Expand"} workspace sidebar`} title={`${sidebarExpanded ? "Collapse" : "Expand"} sidebar`} onClick={toggleSidebar}>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>{sidebarExpanded ? <path d="m16 9-3 3 3 3"/> : <path d="m13 9 3 3-3 3"/>}</svg>
    </button>
  }/>
    {mounts}
    {sidebarError && <p className="workspace-notice" role="status">{sidebarError}</p>}
    {layoutError && <div className="workspace-error" role="alert">{layoutError} {!layoutConflict && <button onClick={() => void retryLayout()}>Retry</button>} {layoutPending && <button onClick={() => { if (leaveDocumentViews()) void reloadLayout(); }}>Load host layout (discard arrangement changes)</button>}</div>}
    {!layoutReady && !layoutError && <p className="workspace-notice" role="status">Loading saved layout…</p>}
    <div className="workspace-content"><WorkspaceSidebar id={sidebarId} hostId={workspace.hostId} workspaceId={workspace.id} expanded={sidebarExpanded} footer={sidebarExpanded ? launcher : undefined} sections={sections}/><div ref={desktop} className="desktop"><WorkspaceBackdrop workspaceId={workspace.id}/>
    {!sidebarExpanded && !stackBar && <div className="workspace-collapsed-launcher">{launcher}</div>}
    {layoutReady && settingsLoaded && shown.length === 0 && <div className="empty"><span>◫</span><h3>{visible.length ? "All windows are minimized" : "Your workspace is ready"}</h3>
      <p>{visible.length ? "Restore a window from the sidebar." : 'Use Launch app to get started.'}</p></div>}
    {displayed.map(window => {
      if (!viewport) return null;
      const app = owner(window.resourceId), windows = app?.windows;
      const item = items.find(item => item.id === window.id);
      return <DesktopWindow key={window.id} state={window} title={item?.title ?? "Unavailable item"} viewport={viewport}
        contentCloses={windows?.handlesClose}
        icon={item && item.kind !== 'unknown' ? <WindowItemIcon item={item} Icon={app?.Icon}/> : undefined}
        focusRequest={focusRequest?.id === window.id && front === window.id ? focusRequest.sequence : undefined}
        onMinimize={() => setWindows(current => minimizeWindow(current, window.id))}
        onChange={next => setWindows(current => current.map(item => item.id === next.id ? next : item))}
        onFocus={() => setWindows(current => raiseWindow(current, window.id))}
        onClose={() => { if (windows?.beforeClose ? windows.beforeClose(window.resourceId) : leaveDocumentViews()) setWindows(current => current.filter(item => item.id !== window.id)); }}>
        <Suspense fallback={<p>Loading…</p>}>{app && windows && servicesReady(app) ? <windows.Content context={context} services={servicesOf(app)} resourceId={window.resourceId}/>
          : <div className="saved-window-placeholder"><p>{app ? "Loading…" : "This resource is currently unavailable."}</p><small>Your window’s position is saved.</small></div>}</Suspense></DesktopWindow>;
    })}
    {viewport && <WindowDividers windows={displayed} viewport={viewport} onChange={(before, after) => setWindows(current => {
      const changes = new Map(after.filter((window, index) => window !== before[index]).map(window => [window.id, window]));
      // Preserve unrelated edits and stacking order; never commit a drag over newer geometry.
      if (!changes.size || before.some(window => {
        if (!changes.has(window.id)) return false;
        const saved = current.find(item => item.id === window.id);
        return !saved || saved.minimized !== window.minimized || JSON.stringify(arrange(saved, saved.mode, viewport)) !== JSON.stringify(window);
      })) return current;
      return current.map(window => changes.get(window.id) ?? window);
    })}/>}
    </div>
    {settings && <WorkspaceSettingsDialog workspaceId={workspace.id} workspaceName={workspace.name} initialSection={settings.section} onClose={() => setSettings(null)}/>}
    </div>
    {stackBar && <nav className="terminal-switcher workspace-terminal-switcher" aria-label="Open windows">
      {!sidebarExpanded && launcher}
      {switchable ? <CardCarousel root={desktop} index={stackIndex} select={switchCard}
        trigger={<span className="terminal-position" aria-live="polite" aria-atomic="true">
          <strong>{stack[stackIndex]!.title}</strong><span>{stackIndex + 1} of {stack.length} · Tap to browse</span>
        </span>}
        cards={stack.map(item => ({ id: item.id, title: item.title, workspace,
          kind: item.kind === 'terminal' ? 'terminal' : 'app', terminal: item.terminal,
          appId: item.toolId, detail: findApp(item.toolId)?.title,
          icon: <WindowItemIcon item={item} Icon={findApp(item.toolId)?.Icon}/> }))}/>
        : <span className="terminal-position"><strong>{stack[stackIndex]!.title}</strong></span>}
      <TerminalDashboardButton onDashboard={onDashboard}/>
    </nav>}
    </TaskbarContext.Provider>;
});
