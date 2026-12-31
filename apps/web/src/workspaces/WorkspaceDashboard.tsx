import { WorkspaceThemeDialog, useWorkspaceThemeImage } from "./WorkspaceThemeDialog.tsx";
import type { SaveWorkspaceTheme } from "./WorkspaceThemeDialog.tsx";
import { ContextMenu } from "../ui/ContextMenu.tsx";
import { DEFAULT_THEME_OPACITY } from '../../../../packages/workspaces/index.ts';
import { memo, useMemo, useRef, useState } from "react";
import { usePhoneSize } from "../sessions/useCardSwipe.ts";
import { CardCarousel } from "../sessions/CardCarousel.tsx";
import type { DashboardWorkspace as WorkspaceRecord } from "../../../../packages/connections/index.ts";
import type { TerminalRecord } from "../../../../packages/sessions/index.ts";
import { useWorkspaceReorder } from "./useWorkspaceReorder.ts";
import { LastPromptDialog } from "../sessions/LastPromptDialog.tsx";
import "./dashboard.css";
import type { DashboardResource } from "./DashboardResourcePreview.tsx";


import { WorkspaceSettingsDialog } from "../settings/WorkspaceSettingsDialog.tsx";
import type { DashboardActions } from "../apps/services.ts";
import { apps } from '../apps/registry.ts';
import { useAppRules } from '../apps/useAppSettings.ts';
import { DashboardLauncher } from "./DashboardLauncher.tsx";
import { DashboardAppSections } from "./DashboardAppSections.tsx";

interface DashboardProps {
  selectedId: string | null; onSelect: (id: string) => void;
  onThemeSave: SaveWorkspaceTheme;
  onReconnect: (workspace: WorkspaceRecord) => void;
  onResource: (resource: DashboardResource) => void;
  workspaces: readonly WorkspaceRecord[]; onCreate: () => void; onOpen: (id: string) => void;
  onPreview: (workspaceId: string, path: string, kind: "file" | "directory") => void; disabled: boolean;
  onTerminal: (terminal: TerminalRecord, options?: { dictation?: boolean }) => void;
  onWindow: (workspaceId: string, resourceId: string) => void;
  onDelete: (workspace: WorkspaceRecord) => void;
  onMove: (id: string, targetId: string, placement: "before" | "after") => Promise<void>;
}

function WorkspaceCard({ workspace, onOpen, onDelete, disabled, reorder, movable, actions, onTheme, onReconnect }: Pick<DashboardProps, "onDelete" | "disabled" | "onReconnect"> & { onOpen?: DashboardProps["onOpen"]; workspace: WorkspaceRecord; reorder: ReturnType<typeof useWorkspaceReorder>; movable: boolean; actions: DashboardActions; onTheme: (workspace: WorkspaceRecord) => void }) {
  const rules = useAppRules();
  const image = useWorkspaceThemeImage(workspace.id, workspace.theme?.imageId, workspace.online);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [launching, setLaunching] = useState(false);
  const shownApps = apps.filter(app => rules.enabled(app.id));
  const heading = <>
      <span className="card-identity"><strong className="card-name" title={workspace.name}>{workspace.name}</strong>
        {workspace.description && <span className="card-description" title={workspace.description}>{workspace.description}</span>}
        <span className="card-machine">{workspace.machineName}{!workspace.online ? workspace.connectionNeedsInput ? ' · Sign-in required' : workspace.connectionStatus === 'connecting' ? ' · Reconnecting…' : ' · Offline' : ''}</span>
      </span>
      {shownApps.map(app => app.DashboardStatus && <app.DashboardStatus key={app.id} workspace={workspace}/>)}
  </>;
  return <article data-workspace-id={workspace.id} className={`workspace-card${reorder.dragging === workspace.id ? " is-dragging" : ""}${reorder.target?.id === workspace.id ? ` drop-${reorder.target.placement}` : ""}`} aria-label={workspace.name}
    onContextMenu={event => { if (event.defaultPrevented) return; event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY }); }}
    onDragOver={event => reorder.over(event, workspace.id)} onDrop={event => reorder.drop(event, workspace.id)} onClick={event => {
    if (onOpen && workspace.online && !(event.target as HTMLElement).closest("button, .card-items")) onOpen(workspace.id);
  }}>
    {image?.src && <img className="workspace-theme-image" src={image.src} style={{ opacity: (workspace.theme?.opacity ?? DEFAULT_THEME_OPACITY) / 100 }} alt="" aria-hidden="true" draggable={false}/>}
    {menu && <ContextMenu point={menu} label={`${workspace.name} card`} onClose={() => setMenu(null)} items={[
      { label: workspace.theme?.imageId ? 'Edit card theme…' : 'Add card theme…', disabled: disabled || !workspace.online, run: () => onTheme(workspace) },
    ]}/>}
    <button type="button" className="workspace-drag-handle" draggable={movable && !disabled} disabled={disabled || !movable}
      title="Drag to reorder · Arrow keys move · Home/End move to first/last" aria-label={`Reorder ${workspace.name}. Drag or use arrow keys; Home and End move to first and last.`}
      onDragStart={event => reorder.start(event, workspace.id)} onDragEnd={reorder.end} onKeyDown={event => reorder.keyboard(event, workspace.id)}>
      <svg aria-hidden="true" width="15" height="18" viewBox="0 0 15 18" fill="currentColor">{[4, 9, 14].flatMap(y => [5, 10].map(x => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.3" />))}</svg>
    </button>
    {onOpen ? <button type="button" className="card-open" disabled={!workspace.online} draggable={movable && !disabled} onDragStart={event => reorder.start(event, workspace.id)} onDragEnd={reorder.end} onClick={() => onOpen(workspace.id)} aria-label={`Open workspace ${workspace.name}`}>
      {heading}
      <svg className="card-enter-arrow" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14m-5-5 5 5-5 5" /></svg>
    </button> : <div className="card-open">{heading}</div>}
    {!workspace.online ? <div className="card-connection">
      <p className="card-session-message" role="status">{workspace.connectionNeedsInput ? 'Complete sign-in to reconnect.' : workspace.connectionStatus === 'connecting' ? 'Reconnecting to this machine…' : workspace.connectionRetryAt ? 'Connection interrupted. Retrying automatically.' : 'Machine offline. Your workspace is saved.'}</p>
      {workspace.connectionError && <p className="card-connection-error">{workspace.connectionError}</p>}
      {workspace.connectionId && <button type="button" disabled={disabled} onClick={() => onReconnect(workspace)} aria-label={`${workspace.connectionNeedsInput ? 'Sign in to' : 'Reconnect'} ${workspace.name}`}>{workspace.connectionNeedsInput ? 'Sign in' : workspace.connectionStatus === 'connecting' ? 'Connection details' : 'Reconnect'}</button>}
    </div> : <div className="card-items" tabIndex={0} role="region" aria-label={`${workspace.name} contents`}>
      <DashboardAppSections workspace={workspace} actions={actions}/>
    </div>}
    {/* Lights the border while a tool's card status reports work; see dashboard.css. */}
    <span className="card-signal" aria-hidden="true"/>
    <div className="card-footer">
      {!onOpen && workspace.online && <button type="button" className="card-launch" disabled={disabled} aria-label={`Launch app in ${workspace.name}`}
        aria-haspopup="dialog" onClick={() => setLaunching(true)}><span aria-hidden="true">＋</span> Launch app</button>}
      {launching && workspace.online && <DashboardLauncher workspace={workspace} actions={actions} onDismiss={() => setLaunching(false)}/>}
      <button className="card-theme-button" disabled={disabled || !workspace.online} onClick={() => onTheme(workspace)} aria-label={`Edit card theme for ${workspace.name}`} title="Card theme (also available with right-click)">Theme</button><button className="delete-workspace-button" disabled={disabled || !workspace.online} onClick={() => onDelete(workspace)} title="Delete workspace" aria-label={`Delete workspace ${workspace.name}`}>
      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6m4-6v6" /></svg>
    </button></div>
  </article>;
}

// Memoized: hidden dashboards and kept workspaces skip re-rendering while another view is active.
export const WorkspaceDashboard = memo(function WorkspaceDashboard({ selectedId, onSelect, workspaces, onCreate, onOpen, onPreview, onTerminal, onWindow, onDelete, onMove, disabled, onResource, onThemeSave, onReconnect }: DashboardProps) {
  const reorder = useWorkspaceReorder(workspaces, disabled, onMove);
  const [promptTerminal, setPromptTerminal] = useState<TerminalRecord | null>(null);
  const [theme, setTheme] = useState<WorkspaceRecord | null>(null);
  const [settings, setSettings] = useState<{ workspace: WorkspaceRecord; section?: string } | null>(null);
  const actions = useMemo<DashboardActions>(() => ({ openTerminal: onTerminal, showPrompt: setPromptTerminal, previewPath: onPreview,
    openResource: onResource, openSettings: (workspace, section) => setSettings({ workspace, section }), openWindow: (workspace, resourceId) => onWindow(workspace.id, resourceId) }), [onTerminal, onWindow, onPreview, onResource]);
  const last = workspaces.at(-1);
  const phone = usePhoneSize();
  const [grid, setGrid] = useState(false);
  const index = Math.max(0, workspaces.findIndex(workspace => workspace.id === selectedId));
  const canStack = phone && workspaces.length > 1;
  const stacked = canStack && !grid;
  const root = useRef<HTMLDivElement>(null);
  return <div className="dashboard" ref={root}>
    {reorder.error && <p className="workspace-error" role="alert">{reorder.error}</p>}
    <span className="reorder-announcement" role="status" aria-live="polite">{reorder.message}</span>
    {canStack && <nav className="workspace-stack-nav" aria-label="Workspace views">
      <button type="button" onClick={() => setGrid(!grid)}>{grid ? 'Stack' : 'Grid'}</button>
      {stacked && <CardCarousel root={root} index={index} select={onSelect}
        trigger={<><strong>Browse · {index + 1} of {workspaces.length}</strong><small>Swipe and hold to browse</small></>}
        cards={workspaces.map(workspace => ({ id: workspace.id, kind: 'workspace', title: workspace.name, workspace,
          detail: workspace.machineName + (workspace.online ? '' : ' · Offline') }))}/>}
      <button type="button" onClick={onCreate} disabled={disabled} aria-label="New workspace">＋ New</button>
    </nav>}
    <div className={`workspace-grid${stacked ? ' workspace-stack' : ''}`} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) reorder.clearTarget(); }}>{workspaces.map((workspace, i) =>
      <div className="workspace-slot" key={workspace.id} hidden={stacked && i !== index}
        onClickCapture={() => { if (!stacked) onSelect(workspace.id); }}>
        <WorkspaceCard workspace={workspace} onOpen={phone ? undefined : onOpen} onDelete={onDelete} disabled={disabled} reorder={reorder} movable={!stacked && workspaces.length > 1} actions={actions} onTheme={setTheme} onReconnect={onReconnect} />
      </div>)}
      {!canStack &&
      <button className="new-workspace-card" onDragOver={event => { if (last) reorder.over(event, last.id, "after"); }} onDrop={event => { if (last) reorder.drop(event, last.id, "after"); }} onClick={onCreate} disabled={disabled}><span className="new-workspace-plus">＋</span><strong>New workspace</strong></button>
      }
    </div>
    {theme && <WorkspaceThemeDialog workspace={theme} onSave={onThemeSave} onClose={() => setTheme(null)}/>}
    {settings && <WorkspaceSettingsDialog workspaceId={settings.workspace.id} workspaceName={settings.workspace.name} initialSection={settings.section} onClose={() => setSettings(null)}/>}
    {promptTerminal && <LastPromptDialog key={`${promptTerminal.workspaceId}/${promptTerminal.id}`} terminal={promptTerminal} onClose={() => setPromptTerminal(null)} />}
  </div>;
});
