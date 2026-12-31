import { claimWorkspace, localStorage, showsWorkspace } from '../account.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { browserImport } from '../../../../packages/workspace-state/index.ts';
import type { WorkspaceIndex } from '../../../../packages/workspace-state/index.ts';
import { sessionApi } from '../sessions/api.ts';
import { forgetWorkspaceLayout } from './useWorkspaceLayout.ts';
import { workspaceApi } from './api.ts';
import { connectionsApi } from '../connections/api.ts';
import { dashboardWorkspaces, remoteWorkspaceId, workspaceScope } from '../../../../packages/connections/index.ts';
import type { MachineIndex } from '../../../../packages/connections/index.ts';

const importKey = 'workspace-framework.host-import.v1';
let initialization: Promise<{ index: WorkspaceIndex; notice: string }> | undefined;
async function initialize() {
  const index = await workspaceApi.list();
  const doneKey = `${importKey}:${index.hostId}`;
  try { localStorage.getItem(doneKey); } catch { return { index, notice: 'Browser storage is unavailable. Host workspaces are available, but any legacy browser data could not be checked for migration.' }; }
  if (localStorage.getItem(doneKey) === 'complete') return { index, notice: '' };
  const existingId = localStorage.getItem(importKey);
  const importId = existingId ?? crypto.randomUUID();
  const legacy = browserImport(key => localStorage.getItem(key), importId);
  if (!legacy) return { index, notice: '' };
  if (!existingId) localStorage.setItem(importKey, importId);
  const migrated = await workspaceApi.migrate(legacy);
  // This is only a receipt. Original catalog/layout keys stay intact as a backup.
  localStorage.setItem(doneKey, 'complete');
  return { index: migrated, notice: `Browser workspace migration complete. ${migrated.imported} imported; ${migrated.retained} already on the host; ${migrated.skipped} previously deleted or being deleted. Original browser data was kept as a backup.` };
}
function bootstrap() {
  initialization ??= initialize().catch(error => { initialization = undefined; throw error; });
  return initialization;
}
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function useWorkspaces() {
  const [index, setIndex] = useState<WorkspaceIndex>({ version: 1, hostId: '', revision: 0, workspaces: [] });
  const current = useRef(index);
  const [machines, setMachines] = useState<MachineIndex | null>(null);
  const machinesRef = useRef(machines);
  const [machineError, setMachineError] = useState('');
  const acceptMachines = useCallback((next: MachineIndex) => {
    if (machinesRef.current && next.revision < machinesRef.current.revision) return;
    // Polls usually return identical data; keeping the old object avoids re-rendering the whole app.
    if (!sameJson(machinesRef.current, next)) { machinesRef.current = next; setMachines(next); }
    setMachineError('');
  }, []);
  const refreshMachines = useCallback(async () => {
    try { acceptMachines(await connectionsApi.list()); } catch (error) { setMachineError(error instanceof Error ? error.message : String(error)); }
  }, [acceptMachines]);
  const creation = useRef<{ id: string; name: string; description: string; machineId?: string } | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState<string | null>(null), [migrationNotice, setMigrationNotice] = useState('');
  const initialized = useRef(false), refreshing = useRef(false);
  const accept = useCallback((next: WorkspaceIndex) => {
    if (next.hostId === current.current.hostId && next.revision < current.current.revision) return;
    if (sameJson(current.current, next)) return;
    current.current = next; setIndex(next);
  }, []);
  const refresh = useCallback(async () => {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      if (!initialized.current) { const result = await bootstrap(); accept(result.index); setMigrationNotice(result.notice); initialized.current = true; }
      else accept(await workspaceApi.list());
      setError(null);
    } catch (error) { setError(`${error instanceof Error ? error.message : String(error)} Workspace changes are unavailable until the host can be read. If you just updated Viffr, restart the host and retry.`); }
    finally { refreshing.current = false; setLoading(false); }
  }, [accept]);
  useEffect(() => {
    void refresh();
    void refreshMachines();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 5000);
    const machineTimer = setInterval(() => { if (document.visibilityState === 'visible') void refreshMachines(); }, 3000);
    const focus = () => void refresh();
    window.addEventListener('focus', focus);
    return () => { clearInterval(timer); clearInterval(machineTimer); window.removeEventListener('focus', focus); };
  }, [refresh, refreshMachines]);
  const create = useCallback(async (name: string, description: string, machineId?: string) => {
    if (!creation.current || creation.current.name !== name || creation.current.description !== description || creation.current.machineId !== machineId) creation.current = { id: crypto.randomUUID(), name, description, machineId };
    const machine = machineId ? machinesRef.current?.machines.find(item => item.id === machineId) : undefined;
    if (machineId && (!machine?.hostId || machine.status !== 'online')) throw new Error('Connect the selected machine before creating a workspace.');
    const scope = machine ? remoteWorkspaceId(machine.id, machine.hostId!, creation.current.id) : undefined;
    const result = await workspaceApi.create(creation.current.id, name, description, scope);
    if (machine) {
      acceptMachines(await connectionsApi.action(machine.id, 'refresh'));
      creation.current = null; await claimWorkspace(scope!);
      return { ...result.created, id: scope!, hostId: machine.hostId! };
    }
    creation.current = null; await claimWorkspace(result.created.id); accept(result); return result.created;
  }, [accept, acceptMachines]);
  const remove = useCallback(async (workspaceId: string) => {
    await sessionApi.deleteWorkspace(workspaceId); forgetWorkspaceLayout(workspaceId);
    const scope = workspaceScope(workspaceId);
    if (scope.connectionId) acceptMachines(await connectionsApi.action(scope.connectionId, 'refresh'));
    else accept(await workspaceApi.list());
  }, [accept, acceptMachines]);
  const saveTheme = useCallback(async (workspaceId: string, src: string | null, opacity: number, revision: number) => {
    await workspaceApi.saveTheme(workspaceId, src, opacity, revision);
    const scope = workspaceScope(workspaceId);
    if (scope.connectionId) acceptMachines(await connectionsApi.action(scope.connectionId, 'refresh'));
    else await refresh();
  }, [refresh, acceptMachines]);
  const move = useCallback(async (id: string, targetId: string, placement: 'before' | 'after') => {
    const machineIndex = machinesRef.current;
    if (!machineIndex) throw new Error('Wait for dashboard connections to load.');
    const order = dashboardWorkspaces(current.current.workspaces, machineIndex.machines, machineIndex.order).map(item => item.id);
    if (id === targetId) return;
    if (!order.includes(id) || !order.includes(targetId)) throw new Error('The workspace list changed. Refresh and retry.');
    const next = order.filter(item => item !== id); next.splice(next.indexOf(targetId) + (placement === 'after' ? 1 : 0), 0, id);
    try { acceptMachines(await connectionsApi.order(next, machineIndex.revision)); }
    catch (error) { await refreshMachines(); throw error; }
  }, [refreshMachines, acceptMachines]);
  return { workspaces: dashboardWorkspaces(index.workspaces, machines?.machines ?? [], machines?.order ?? []).filter(workspace => showsWorkspace(workspace.id)),
    machines, machineError, acceptMachines, refreshMachines, loading, error, migrationNotice, refresh, create, remove, move, saveTheme };
}
