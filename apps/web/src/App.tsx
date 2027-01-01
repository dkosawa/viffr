import { sessionStorage } from './account.ts';
import { Activity, useEffect, useRef, useState } from "react";
import { hostPathName } from '../../../packages/files/index.ts';
import { HostFilePanel } from "./files/HostFilePanel.tsx";
import { fileApi } from "./files/api.ts";
import { FileIcon } from './files/FileIcon.tsx';
import { useWorkspaces } from "./workspaces/useWorkspaces.ts";
import { DashboardResourcePreview } from "./workspaces/DashboardResourcePreview.tsx";
import type { DashboardResource } from "./workspaces/DashboardResourcePreview.tsx";
import { WorkspaceDashboard } from "./workspaces/WorkspaceDashboard.tsx";
import { WorkspaceDesktop } from "./workspaces/WorkspaceDesktop.tsx";
import { DashboardAppPreview } from "./workspaces/DashboardAppPreview.tsx";
import { DashboardFolderPreview } from "./files/DashboardFolderPreview.tsx";
import { CreateWorkspaceDialog } from "./workspaces/CreateWorkspaceDialog.tsx";
import type { TerminalRecord } from "../../../packages/sessions/index.ts";
import { TerminalPreviews, useDashboardTerminals } from "./sessions/TerminalPreview.tsx";
import { usePhoneSize } from "./sessions/useCardSwipe.ts";
import { AppHeader } from "./AppHeader.tsx";
import { PreviewWindow } from "./PreviewWindow.tsx";
import { DeleteWorkspaceDialog } from "./workspaces/DeleteWorkspaceDialog.tsx";
import { hasUnsavedDocuments, leaveDocumentViews, flushDocumentDrafts } from "./extensions/documents.ts";
import type { WorkspaceRecord } from "../../../packages/workspaces/index.ts";
import { MachinesDialog } from './connections/MachinesDialog.tsx';
import { ReconnectWorkspaceDialog } from './connections/ReconnectWorkspaceDialog.tsx';
import type { DashboardWorkspace } from '../../../packages/connections/index.ts';
import { useStableCallback } from './ui/useStableCallback.ts';
import { findApp } from "./apps/registry.ts";
import { useAppRules } from "./apps/useAppSettings.ts";

import { SettingsDialog } from "./settings/SettingsDialog.tsx";
import { commonSections } from "./settings/WorkspaceSettingsDialog.tsx";
import { DashboardBackdrop } from "./appearance/Backdrop.tsx";
import { AppearanceSettings } from "./appearance/AppearanceSettings.tsx";
import { TerminalColors } from "./sessions/SessionColor.tsx";
import { account } from './account.ts';
import { Accounts } from './Login.tsx';
import { AboutSettings } from "./settings/AboutSettings.tsx";
import { RemoteAccessSettings } from "./settings/RemoteAccessSettings.tsx";

import { hasUnsavedLayouts, flushLayouts, useLayoutSaveErrors, forgetWorkspaceLayout } from "./workspaces/useWorkspaceLayout.ts";

const ACTIVE_WORKSPACE_KEY = "workspace-framework.active-workspace.v1";
// Recently used workspaces stay mounted while hidden, so switching back skips rebuilding terminals.
const KEPT_WORKSPACES = 4;
function lastWorkspace(): string | null {
  try { return sessionStorage.getItem(ACTIVE_WORKSPACE_KEY); }
  catch { return null; }
}

export function App() {
  const { workspaces, machines, machineError, acceptMachines, loading, error, migrationNotice, refresh, create, remove, move, saveTheme } = useWorkspaces();
  const rules = useAppRules();
  const phone = usePhoneSize();
  const [machinesOpen, setMachinesOpen] = useState(false);
  const [reconnectWorkspace, setReconnectWorkspace] = useState<DashboardWorkspace | null>(null);
  const layoutSaveErrors = useLayoutSaveErrors();
  const [selectedId, setSelectedId] = useState(lastWorkspace);
  const [activeId, setActiveId] = useState(phone ? null : selectedId);
  const [dashboardSettings, setDashboardSettings] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<WorkspaceRecord | null>(null);
  const [notice, setNotice] = useState("");
  const [quickFile, setQuickFile] = useState<{ workspaceId: string; fileId: string } | null>(null);
  const [quickResource, setQuickResource] = useState<DashboardResource | null>(null);
  const previews = useDashboardTerminals();
  const [fileLocation, setFileLocation] = useState<{path: string; key: number} | null>(null);
  const [quickApp, setQuickApp] = useState<{ workspace: WorkspaceRecord; resourceId: string } | null>(null);
  const [quickFolder, setQuickFolder] = useState<{ workspaceId: string; path: string } | null>(null);
  const lastActive = useRef<WorkspaceRecord | undefined>(undefined);
  const foundActive = workspaces.find(workspace => workspace.id === activeId);
  // A remote deletion must not unmount editors with unsaved work during a catalog refresh.
  if (foundActive) lastActive.current = foundActive;
  else if (lastActive.current?.id !== activeId) lastActive.current = undefined;
  // Keep an existing desktop mounted across a resize, including its unsaved editors.
  const desktop = foundActive ?? lastActive.current;
  const active = phone ? undefined : desktop;
  const removedRemotely = active && !foundActive && !loading && !error;
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    if (activeId) setRecent(current => current[0] === activeId ? current : [activeId, ...current.filter(id => id !== activeId)].slice(0, KEPT_WORKSPACES));
  }, [activeId]);
  const kept = [...(desktop ? [desktop] : []), ...recent.flatMap(id => id === desktop?.id ? [] : workspaces.filter(workspace => workspace.id === id))].slice(0, KEPT_WORKSPACES);
  const front = previews.deck.layers.at(-1);
  const previewWorkspace = previews.deck.cards.find(card => card.key === front)?.workspaceId;
  useEffect(() => {
    if (phone && previewWorkspace && !previews.deck.hidden) setSelectedId(previewWorkspace);
  }, [phone, previewWorkspace, previews.deck.hidden]);
  function rememberWorkspace(id: string | null) {
    setActiveId(id);
    if (id) setSelectedId(id);
    try {
      if (id === null) sessionStorage.removeItem(ACTIVE_WORKSPACE_KEY);
      else sessionStorage.setItem(ACTIVE_WORKSPACE_KEY, id);
    } catch { setNotice("The current page could not be remembered in this tab. Workspace layouts are saved separately."); }
  }
  function navigate(id: string | null) {
    if (phone) {
      if (id) setSelectedId(id);
      return;
    }
    if (id === activeId) return;
    if (!leaveDocumentViews()) return;
    setQuickFile(null); setQuickFolder(null); previews.clear(); setQuickResource(null); setQuickApp(null); setFileLocation(null); setNotice(""); rememberWorkspace(id);
  }
  // Stable identities let the memoized dashboard and kept workspaces skip re-rendering on navigation.
  const openWorkspace = useStableCallback(navigate), showDashboard = useStableCallback(() => navigate(null));
  const openCreate = useStableCallback(() => setCreating(true)), moveWorkspace = useStableCallback(move);
  const openTerminal = useStableCallback((terminal: TerminalRecord, options?: { dictation?: boolean }) => {
    if (!leaveDocumentViews()) return;
    setQuickResource(null); setQuickApp(null); setQuickFile(null); setQuickFolder(null); previews.open(terminal, options);
  });
  const openWindow = useStableCallback((workspaceId: string, resourceId: string) => {
    const workspace = workspaces.find(item => item.id === workspaceId);
    if (!workspace || !leaveDocumentViews()) return;
    setQuickFile(null); setQuickFolder(null); setQuickResource(null);
    if (phone) { setQuickApp(null); previews.openApp(workspace, resourceId); }
    else { previews.hide(); setQuickApp({ workspace, resourceId }); }
  });
  const openResource = useStableCallback((resource: DashboardResource) => {
    if (!leaveDocumentViews()) return;
    setQuickFile(null); setQuickFolder(null); previews.hide(); setQuickApp(null); setQuickResource(resource);
  });
  const openPreview = useStableCallback((workspaceId: string, fileId: string, kind: "file" | "directory") => {
    if (!leaveDocumentViews()) return;
    setQuickResource(null); setQuickApp(null);
    // Folders open a file browser over the dashboard; files opened from it stack above it.
    if (kind === "directory") { setQuickFile(null); previews.hide(); setQuickFolder({ workspaceId, path: fileId }); return; }
    // An app whose windows are named by path (such as a .viff folder's) opens over the dashboard, above any folder.
    const workspace = workspaces.find(item => item.id === workspaceId);
    const windowId = findApp(rules.fileApp(fileId.split(/[\\/]/).at(-1) ?? ""))?.fileWindowId?.(fileId);
    if (workspace && windowId) { setQuickFile(null); previews.hide(); setQuickApp({ workspace, resourceId: windowId }); return; }
    void fileApi.open(workspaceId, fileId).catch(error => setNotice(error.message));
    previews.hide(); setQuickFile({ workspaceId, fileId });
  });
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { flushDocumentDrafts(); flushLayouts(); if (hasUnsavedDocuments() || hasUnsavedLayouts()) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  return <div className="app"><main>{!active && <AppHeader onDashboard={() => navigate(null)} onSettings={() => setDashboardSettings(true)} />}
    {error && <div className="workspace-error" role="alert">{error} <button onClick={() => void refresh()}>Retry</button></div>}
    {loading && <div className="workspace-notice" role="status">Loading workspaces from the host…</div>}
    {migrationNotice && <div className="workspace-notice" role="status">{migrationNotice}</div>}
    {removedRemotely && <div className="workspace-error" role="alert">This workspace was removed on another connection. Copy any unsaved edits before returning to the dashboard.</div>}
    {active && foundActive && !foundActive.online && <div className="workspace-error" role="status">{foundActive.machineName} is offline. Your open views remain here while you reconnect. <button onClick={() => setMachinesOpen(true)}>Machines</button></div>}
    {!active && layoutSaveErrors.length > 0 && <div className="workspace-error" role="alert">Some window arrangements have not been saved. {phone ? 'Use a larger screen to retry.' : 'Reopen the workspace to retry.'} {layoutSaveErrors.map(id => {
      const workspace = workspaces.find(item => item.id === id);
      if (phone && workspace) return <span key={id}> {workspace.name}</span>;
      return <button key={id} onClick={() => workspace ? navigate(id) : forgetWorkspaceLayout(id)}>{workspace?.name ?? 'Discard arrangement for removed workspace'}</button>;
    })}</div>}
    {notice && <div className="workspace-notice" role="status">{notice}</div>}
    {kept.map(workspace => <div key={`${workspace.hostId}/${workspace.id}`} style={{ display: workspace === active ? 'contents' : 'none' }}>
      <WorkspaceDesktop workspace={workspace} initialLocation={workspace === active ? fileLocation : null}
        onDashboard={showDashboard} />
    </div>)}
    <Activity mode={active ? 'hidden' : 'visible'}>
      <div className="dashboard-stage"><DashboardBackdrop/><div className="overview"><div className="dashboard-connections"><button onClick={() => setMachinesOpen(true)}>Machines</button><span>This computer{machines?.machines.length ? ` + ${machines.machines.length} remote` : ''}</span>{machineError && <span role="status">{machineError}</span>}</div><WorkspaceDashboard selectedId={selectedId} onSelect={setSelectedId} onReconnect={setReconnectWorkspace} onThemeSave={saveTheme} workspaces={workspaces} disabled={loading || !!error} onCreate={openCreate} onOpen={openWorkspace} onDelete={setDeleting} onMove={moveWorkspace}
          onTerminal={openTerminal} onWindow={openWindow} onResource={openResource} onPreview={openPreview} /></div>
        {quickFolder && <DashboardFolderPreview key={quickFolder.workspaceId} workspaceId={quickFolder.workspaceId} path={quickFolder.path}
          workspaceName={workspaces.find(item => item.id === quickFolder.workspaceId)?.name ?? 'Workspace'}
          onOpenFile={path => openPreview(quickFolder.workspaceId, path, 'file')} onClose={() => setQuickFolder(null)}
          onOpenWorkspace={phone ? undefined : () => { const { workspaceId, path } = quickFolder; openWorkspace(workspaceId); setFileLocation({ path, key: Date.now() }); }}/>}
        {quickFile && <PreviewWindow key={`${quickFile.workspaceId}/${quickFile.fileId}`} title={hostPathName(quickFile.fileId)} icon={<FileIcon name={quickFile.fileId}/>} onClose={() => {
          if (leaveDocumentViews()) setQuickFile(null);
        }}><HostFilePanel workspaceId={quickFile.workspaceId} path={quickFile.fileId}/></PreviewWindow>}
        {quickApp && <DashboardAppPreview key={JSON.stringify([quickApp.workspace.hostId, quickApp.workspace.id, quickApp.resourceId])}
          workspace={quickApp.workspace} resourceId={quickApp.resourceId} onClose={() => setQuickApp(null)}/>}
        <TerminalPreviews previews={previews} workspaces={workspaces} covered={!!(quickApp || quickFolder || quickFile || quickResource)}/>
        {quickResource && <DashboardResourcePreview key={JSON.stringify([quickResource.hostId, quickResource.workspaceId, quickResource.kind,
          quickResource.kind === 'note' ? quickResource.noteId : [quickResource.repoId, quickResource.toolId]])} resource={quickResource} onClose={() => setQuickResource(null)}/>}
      </div>
    </Activity>
  </main>{reconnectWorkspace && <ReconnectWorkspaceDialog workspace={reconnectWorkspace} machine={machines?.machines.find(machine => machine.id === reconnectWorkspace.connectionId)} onChanged={acceptMachines} onOpen={openWorkspace} onClose={() => setReconnectWorkspace(null)}/>}{machinesOpen && <MachinesDialog index={machines} error={machineError} onChanged={acceptMachines} onClose={() => setMachinesOpen(false)}/>}{dashboardSettings && <SettingsDialog title="Dashboard settings" workspaceName="Apply to every workspace" onClose={() => setDashboardSettings(false)} sections={[
    { id: 'appearance', title: 'Appearance', content: <><AppearanceSettings workspaceId={null}/><TerminalColors/></> },
    ...commonSections(null),
    ...(account ? [{ id: 'devices', title: 'Devices', content: <Accounts/> }] : []),
    ...(!account || account.admin ? [{ id: 'remote-access', title: 'Remote access', content: <RemoteAccessSettings/> }] : []),
    { id: 'about', title: 'About', content: <AboutSettings/> },
  ]}/>}{creating && <CreateWorkspaceDialog index={machines} onMachinesChanged={acceptMachines} connectionError={machineError} onOpenWorkspace={openWorkspace} onClose={() => setCreating(false)} onCreate={async (name, description, machineId) => {
    if (!leaveDocumentViews()) throw new Error("Save your edits before leaving this view.");
    const created = await create(name, description, machineId);
    setQuickFile(null); setQuickFolder(null); previews.hide(); setQuickResource(null); setQuickApp(null); setSelectedId(created.id);
    setNotice(phone ? `“${created.name}” created. Tap Launch app to get started.` : `“${created.name}” created. Open its card to get started.`); rememberWorkspace(null);
  }} />}{deleting && <DeleteWorkspaceDialog workspace={deleting} onClose={() => setDeleting(null)} onDelete={async () => {
    await remove(deleting.id);
    previews.removeWorkspace(deleting.id);
    if (quickFile?.workspaceId === deleting.id) setQuickFile(null);
    if (quickFolder?.workspaceId === deleting.id) setQuickFolder(null);
    if (quickResource?.workspaceId === deleting.id) setQuickResource(null);
    if (quickApp?.workspace.id === deleting.id) setQuickApp(null);
    if (activeId === deleting.id) rememberWorkspace(null);
    setNotice(`“${deleting.name}” deleted.`);
  }} />}</div>;
}
