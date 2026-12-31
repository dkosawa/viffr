import { useEffect, useState, type RefObject } from 'react';
import type { DashboardWorkspace } from '../../../../packages/connections/index.ts';
import type { WindowState } from '../../../../packages/window-state/index.ts';
import { apps } from '../apps/registry.ts';
import { useAppRules } from '../apps/useAppSettings.ts';
import { useSessions } from '../sessions/useSessions.ts';
import { terminalWindowId } from '../sessions/terminal-windows.ts';
import { appSidebarEntries } from './StandaloneAppItems.tsx';
import type { DashboardActions } from '../apps/services.ts';
import { workspaceApi } from './api.ts';
import { StatusLine, WindowItemIcon } from './taskbar.tsx';
import { DashboardTerminalGraphs } from '../sessions/TerminalGraphs.tsx';
import { SessionTaskLine } from '../sessions/SessionTask.tsx';
import { activityLabels, activityState } from '../sessions/ActivityIndicator.tsx';
import { DashboardTerminalActions } from '../sessions/DashboardTerminalActions.tsx';

/** A workspace's saved windows, refreshed while the dashboard is visible. */
function useSavedWindows(workspaceId: string) {
  const [windows, setWindows] = useState<readonly WindowState[]>([]);
  useEffect(() => {
    let active = true;
    const load = () => { if (!document.hidden) void workspaceApi.layout(workspaceId).then(layout => { if (active) setWindows(layout.windows); }, () => {}); };
    load();
    const timer = setInterval(load, 15000);
    window.addEventListener('focus', load);
    return () => { active = false; clearInterval(timer); window.removeEventListener('focus', load); };
  }, [workspaceId]);
  return windows;
}
/** The dashboard lists the same items as the workspace sidebar, grouped or flat by the same settings. */
export function DashboardAppSections({ workspace, actions }: { workspace: DashboardWorkspace; actions: DashboardActions }) {
  const rules = useAppRules();
  const windows = useSavedWindows(workspace.id), sessions = useSessions(workspace.id, { telemetry: false });
  const deletedTerminals = new Set((sessions.deletedTerminalIds ?? []).map(terminalWindowId));
  const entries = apps.filter(app => rules.enabled(app.id)).flatMap(app => {
    const grouped = rules.grouped(app.id);
    return appSidebarEntries(app, app.id === 'terminal' ? sessions : undefined,
      windows.filter(window => !deletedTerminals.has(window.resourceId) && app.windows?.owns(window.resourceId, rules)).map(window => window.resourceId))
      .map(entry => ({ ...entry, app, grouped }));
  });
  const row = (entry: typeof entries[number]) => {
    const isTerminal = entry.app.id === 'terminal';
    const terminal = isTerminal ? sessions.terminals.find(terminal => terminalWindowId(terminal.id) === entry.resourceId) : undefined;
    const offline = !workspace.online || !!sessions.error;
    // The task line already says working or finished. Keep the status line when it adds an approval, a timer or an error.
    const plain = terminal?.task && !entry.status?.timer && entry.status?.text === activityLabels[activityState(terminal, offline)];
    const Actions = entry.app.windows?.ResourceActions;
    const icon = <WindowItemIcon item={entry.item} Icon={entry.app.Icon}/>;
    const button = (anchor?: RefObject<HTMLButtonElement | null>) => <button ref={anchor} aria-haspopup={terminal ? "menu" : undefined} key={entry.resourceId} className={`card-resource-item${entry.grouped ? '' : ' card-resource-tile'}`} data-kind={entry.item.kind} data-status={entry.status?.tone} title={[entry.item.title, entry.item.detail, entry.status?.text, terminal?.task?.title, isTerminal ? 'Hold for dictation · Right-click for session actions' : Actions ? 'Right-click for actions' : ''].filter(Boolean).join('\n')}
      disabled={isTerminal && !terminal}
      onClick={() => terminal ? actions.openTerminal(terminal) : actions.openWindow(workspace, entry.resourceId)}>
      {entry.grouped ? icon : <span className="card-resource-emblem">{icon}</span>}
      <span className="card-resource-copy"><strong>{entry.item.title}</strong>{!plain && <StatusLine status={entry.status ?? { text: entry.item.detail }}/>}
        {terminal && <SessionTaskLine terminal={terminal} offline={offline}/>}</span>
      {!entry.grouped && <svg className="card-resource-arrow" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14m-5-5 5 5-5 5"/></svg>}
    </button>;
    if (terminal) return <DashboardTerminalActions key={entry.resourceId} resourceId={entry.resourceId} terminal={terminal}
      services={sessions} offline={offline} onOpen={actions.openTerminal}>{anchor => <>{button(anchor)}<DashboardTerminalGraphs terminal={terminal} offline={offline}/></>}</DashboardTerminalActions>;
    return Actions ? <Actions key={entry.resourceId} resourceId={entry.resourceId} services={isTerminal ? sessions : undefined}>{button()}</Actions> : button();
  };
  const flat = entries.filter(entry => !entry.grouped);
  return <>{apps.map(app => {
    const owned = entries.filter(entry => entry.grouped && entry.app === app);
    if (!owned.length) return null;
    return <details key={app.id} className={`card-section resource-${app.id}`}>
      <summary><span className="section-chevron" aria-hidden="true">›</span><app.Icon/><span>{app.title}</span><span className="section-count">{owned.length}</span></summary>
      <div className="card-section-content">{owned.map(row)}</div>
    </details>;
  })}{flat.length > 0 && <div className="card-resource-tiles">{flat.map(row)}</div>}</>;
}
