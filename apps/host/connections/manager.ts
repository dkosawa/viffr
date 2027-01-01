import type { Writable } from 'node:stream';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readJson, writeJson } from '../storage.ts';
import { managedSshCapability, openSshTunnel } from '../platform/index.ts';
import type { SshTunnel } from '../platform/index.ts';
import { connectionId, parseMachine, parseWorkspaceSelection, workspaceScope } from '../../../packages/connections/index.ts';
import type { Machine, MachineConfig, MachineIndex } from '../../../packages/connections/index.ts';
import { parseWorkspaces } from '../../../packages/workspace-state/index.ts';
import type { WorkspaceIndex } from '../../../packages/workspace-state/index.ts';
import { hostKeyHeaders, loopbackEndpoint, remoteRequest, requestHostAccess, tailnetEndpoint, validateRemotePath, RemoteUnavailableError } from './transport.ts';

interface SavedMachine extends MachineConfig { id: string; enabled: boolean; hostId?: string;
  /** This host's own credential for one remote that requires approval. Never sent to a browser. */
  hostKey?: string;
  workspaces: Machine['workspaces']; selectedWorkspaceIds?: string[]; lastSeen?: string }
interface State { version: 1; revision: number; machines: SavedMachine[]; order: string[] }
interface Live { streams?: Set<Writable>; tunnel?: SshTunnel; pending?: Promise<void>; status: Machine['status']; error?: string; approval?: Machine['approval']; refreshed: number; needsReconnect?: boolean; retryAt?: number; failures?: number }
export class ConnectionError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
/** The name a remote admin sees while approving this computer. */
const computerName = () => hostname().replace(/[\x00-\x1f]/g, '').trim().slice(0, 40).trim() || 'Viffr host';
export class Connections {
  private readonly path: string;
  private state?: State;
  private readonly live = new Map<string, Live>();
  private closed = false;
  private readonly localHost: () => string;
  private readonly tunnel: (config: MachineConfig) => Promise<SshTunnel>;
  private readonly tailnet: typeof tailnetEndpoint;
  constructor(root: string, localHost: () => string, tunnel = openSshTunnel, tailnet = tailnetEndpoint) {
    this.tailnet = tailnet; this.path = join(root, 'connections.json'); this.localHost = localHost; this.tunnel = tunnel; }
  private load() {
    if (this.state) return this.state;
    try {
      const state = readJson<State>(this.path);
      if (!state && existsSync(this.path)) throw new Error('Null state');
      if (!state) return this.state = { version: 1, revision: 0, machines: [], order: [] };
      if (state.version !== 1 || !Number.isSafeInteger(state.revision) || state.revision < 0 || !Array.isArray(state.machines) || state.machines.length > 32 || !Array.isArray(state.order)) throw new Error('Invalid format');
      const ids = new Set<string>(), hosts = new Set<string>();
      for (const item of state.machines) {
        connectionId(item.id); parseMachine(item); parseWorkspaces(item.workspaces).forEach(workspace => connectionId(workspace.id));
        if (item.selectedWorkspaceIds !== undefined) parseWorkspaceSelection(item.selectedWorkspaceIds);
        if (item.hostKey !== undefined && !/^[\w-]{43}$/.test(item.hostKey)) throw new Error('Invalid host key');
        if (ids.has(item.id) || typeof item.enabled !== 'boolean') throw new Error('Invalid machine');
        ids.add(item.id);
        if (item.hostId) { connectionId(item.hostId); if (hosts.has(item.hostId)) throw new Error('Duplicate host'); hosts.add(item.hostId); }
      }
      this.validateOrder(state.order); return this.state = state;
    } catch { throw new ConnectionError('Saved connections could not be read. Existing data was preserved; restore connections.json from a backup.'); }
  }
  private validateOrder(order: unknown): asserts order is string[] {
    if (!Array.isArray(order) || order.length > 10000 || new Set(order).size !== order.length) throw new ConnectionError('Invalid dashboard order.');
    for (const id of order) { if (typeof id !== 'string') throw new ConnectionError('Invalid dashboard identity.'); workspaceScope(id); }
  }
  private save() { writeJson(this.path, this.load()); }
  private machine(id: string) {
    const machine = this.load().machines.find(item => item.id === connectionId(id));
    if (!machine) throw new ConnectionError('This connection was removed. Return to the dashboard.', 404);
    return machine;
  }
  private runtime(id: string) {
    let value = this.live.get(id);
    if (!value) { value = { status: 'offline', refreshed: 0 }; this.live.set(id, value); }
    return value;
  }
  private endpoint(item: SavedMachine, live: Live) {
    return item.kind === 'tailscale' ? this.tailnet(item.host) : loopbackEndpoint(live.tunnel?.port ?? item.localPort, item.webPort);
  }
  index(): MachineIndex {
    const state = this.load();
    for (const item of state.machines) if (item.enabled && !this.closed) void this.refresh(item.id);
    return { version: 1, revision: state.revision, order: [...state.order], ssh: managedSshCapability(), machines: state.machines.map(({ hostKey: _hostKey, ...item }) => {
      const live = this.runtime(item.id);
      return { ...item, selectedWorkspaceIds: item.selectedWorkspaceIds ? [...item.selectedWorkspaceIds] : undefined,
        workspaces: item.workspaces.map(workspace => ({ ...workspace })), status: item.enabled ? live.status : 'disconnected', error: live.error, challenge: live.tunnel?.challenge?.(), approval: live.approval, retryAt: live.retryAt };
    }) };
  }
  add(value: unknown) {
    const config = parseMachine(value), state = this.load();
    if (state.machines.length >= 32) throw new ConnectionError('At most 32 machine connections are supported.');
    if (state.machines.some(item => item.name.toLowerCase() === config.name.toLowerCase())) throw new ConnectionError('A machine with that name already exists.');
    if (config.kind === 'ssh' && !managedSshCapability().available) throw new ConnectionError(managedSshCapability().reason!);
    const item: SavedMachine = { ...config, id: randomUUID(), enabled: true, workspaces: [], selectedWorkspaceIds: [] };
    state.machines.push(item); state.revision++;
    try { this.save(); } catch (error) { state.machines.pop(); state.revision--; throw error; }
    return this.index();
  }
  async change(id: string, action: 'connect' | 'disconnect' | 'remove') {
    const item = this.machine(id), state = this.load(), previous = this.live.get(id);
    // Invalidate in-flight probes before closing their tunnel.
    this.live.delete(id);
    const oldEnabled = item.enabled, oldMachines = state.machines;
    item.enabled = action === 'connect';
    if (action === 'remove') state.machines = state.machines.filter(candidate => candidate !== item);
    state.revision++;
    try { this.save(); } catch (error) { item.enabled = oldEnabled; state.machines = oldMachines; state.revision--; if (previous) this.live.set(id, previous); throw error; }
    for (const socket of previous?.streams ?? []) socket.destroy();
    await previous?.tunnel?.close();
    return this.index();
  }
  order(value: Record<string, unknown>) {
    const state = this.load(); this.validateOrder(value.order);
    if (value.revision !== state.revision) throw new ConnectionError('Dashboard connections or order changed. Refresh and try again.', 409);
    const previous = state.order; state.order = [...value.order]; state.revision++;
    try { this.save(); } catch (error) { state.order = previous; state.revision--; throw error; }
    return this.index();
  }
  answer(id: string, input: Record<string, unknown>) {
    this.machine(id);
    const live = this.live.get(id);
    if (!live?.tunnel?.answer || typeof input.challengeId !== 'string' || typeof input.answer !== 'string') throw new ConnectionError('No SSH sign-in is waiting for a response.');
    live.tunnel.answer(input.challengeId, input.answer);
    return this.index();
  }
  selectWorkspaces(id: string, input: Record<string, unknown>) {
    const item = this.machine(id), state = this.load();
    if (!item.hostId || input.hostId !== item.hostId) throw new ConnectionError('The remote machine identity changed. Refresh before selecting workspaces.', 409);
    if (input.revision !== state.revision) throw new ConnectionError('Your saved connections changed. Reload the selection and try again.', 409);
    const ids = parseWorkspaceSelection(input.workspaceIds);
    if (ids.some(id => !item.workspaces.some(workspace => workspace.id === id))) throw new ConnectionError('A selected workspace is no longer available. Refresh the machine and try again.', 409);
    const previous = item.selectedWorkspaceIds;
    item.selectedWorkspaceIds = ids; state.revision++;
    try { this.save(); } catch (error) { item.selectedWorkspaceIds = previous; state.revision--; throw error; }
    return this.index();
  }
  async refresh(id: string, force = false): Promise<void> {
    const item = this.machine(id), live = this.runtime(id);
    if (this.closed || !item.enabled || live.needsReconnect) return;
    if (live.pending) {
      await live.pending;
      // A forced refresh after a mutation must not return a pre-mutation catalog.
      if (force && !this.closed && this.live.get(id) === live && item.enabled) return this.refresh(id, true);
      return;
    }
    if (!force && (live.retryAt ? Date.now() < live.retryAt : Date.now() - live.refreshed < 10000)) return;
    const current = () => !this.closed && this.live.get(id) === live && item.enabled;
    if (live.status !== 'online') live.status = 'connecting';
    live.retryAt = undefined;
    live.pending = (async () => {
      try {
        if (live.tunnel?.error()) { await live.tunnel.close(); live.tunnel = undefined; }
        if (item.kind === 'ssh' && !live.tunnel) {
          live.status = 'connecting';
          const tunnel = await this.tunnel(item);
          if (!current()) { await tunnel.close(); return; }
          live.tunnel = tunnel;
        }
        const endpoint = this.endpoint(item, live);
        let deadline = Date.now() + 15000;
        const signInDeadline = Date.now() + 5 * 60000;
        let host;
        for (;;) {
          if (!current()) return;
          if (live.tunnel?.error()) throw new Error(live.tunnel.error());
          if (Date.now() >= signInDeadline) throw new Error('SSH sign-in timed out. Choose Reconnect to try again.');
          if (live.tunnel?.challenge?.()) { deadline = Date.now() + 15000; await delay(250); continue; }
          try { host = await remoteRequest(endpoint, '/api/host', 'GET', undefined, undefined, endpoint.tailnet ? 10000 : 1500, item.hostKey); break; }
          catch (error) {
            if (item.kind !== 'ssh') throw error;
            if (Date.now() >= deadline) throw error;
            await delay(250);
          }
        }
        if (!current()) return;
        const access = host.value as { loginRequired?: boolean; hostApproval?: number } | null;
        if (host.status === 200 && host.marker === '1' && access?.loginRequired === true) {
          if (access.hostApproval !== 1) throw new Error('That computer only accepts approved devices, and its Viffr version cannot approve other computers. Update Viffr there, then reconnect.');
          if (!item.hostKey) {
            item.hostKey = randomBytes(32).toString('base64url');
            try { this.save(); } catch (error) { delete item.hostKey; throw error; }
          }
          const reply = await requestHostAccess(endpoint, item.hostKey, computerName());
          if (!current()) return;
          if (reply.status >= 500) throw new RemoteUnavailableError('The remote Viffr service is temporarily unavailable. Retrying automatically.');
          const answer = reply.value as { approved?: boolean; code?: string; error?: string } | null;
          if (reply.status === 200 && typeof answer?.code === 'string' && /^\d{8}$/.test(answer.code)) {
            // Keep the signed-in tunnel open and ask again until an admin there approves the code.
            live.approval = { code: answer.code }; live.status = 'connecting'; live.error = undefined; live.failures = 0;
            live.retryAt = Date.now() + 3000; live.tunnel?.ready?.();
            return;
          }
          if (reply.status !== 200 || answer?.approved !== true) throw new Error(answer?.error ?? 'That computer did not accept this connection.');
          host = await remoteRequest(endpoint, '/api/host', 'GET', undefined, undefined, 10000, item.hostKey);
        }
        if (host.status >= 500) throw new RemoteUnavailableError('The remote Viffr service is temporarily unavailable. Retrying automatically.');
        if (host.status !== 200 || host.marker !== '1' || (host.value as { connectionProtocol?: number })?.connectionProtocol !== 1) throw new Error('Update the remote Viffr service: it must support machine connections (protocol 1).');
        const reply = await remoteRequest(endpoint, '/api/workspace-state/catalog', 'GET', undefined, item.hostId, undefined, item.hostKey);
        if (reply.status >= 500) throw new RemoteUnavailableError('The remote workspace catalog is temporarily unavailable. Retrying automatically.');
        if (reply.status !== 200) throw new Error((reply.value as { error?: string })?.error ?? 'Cannot read the remote workspace catalog.');
        const catalog = reply.value as WorkspaceIndex;
        connectionId(catalog.hostId);
        if (catalog.version !== 1 || !Number.isSafeInteger(catalog.revision) || catalog.revision < 0) throw new Error('Unsupported remote workspace catalog.');
        const workspaces = parseWorkspaces(catalog.workspaces);
        workspaces.forEach(workspace => connectionId(workspace.id));
        if (workspaces.length > 1000) throw new Error('Remote workspace catalog is too large.');
        if (!current()) return;
        if (catalog.hostId === this.localHost()) throw new Error('This connection points back to this computer. Its workspaces are already on the dashboard.');
        if (item.hostId && item.hostId !== catalog.hostId) throw new Error('The remote host identity changed. Remove this connection and add it again after verifying the machine.');
        if (this.load().machines.some(other => other.id !== id && other.hostId === catalog.hostId)) throw new Error('This remote machine is already connected under another name.');
        const previous = { hostId: item.hostId, workspaces: item.workspaces, lastSeen: item.lastSeen };
        item.hostId = catalog.hostId; item.workspaces = workspaces; item.lastSeen = new Date().toISOString();
        try { this.save(); } catch (error) { Object.assign(item, previous); throw error; }
        live.status = 'online'; live.error = undefined; live.approval = undefined; live.failures = 0; live.tunnel?.ready?.();
      } catch (error) {
        if (current()) {
          live.status = 'offline'; live.approval = undefined; live.error = error instanceof Error ? error.message : String(error);
          const retry = error instanceof RemoteUnavailableError || !!(live.tunnel?.error() && live.tunnel.retryable?.());
          live.needsReconnect = !retry;
          if (retry) {
            live.failures = (live.failures ?? 0) + 1;
            live.retryAt = Date.now() + Math.min(30000, 1000 * 2 ** Math.min(5, live.failures - 1));
          }
          // A web-service outage must not throw away an authenticated SSH tunnel.
          // Failed credentials/trust and unknown errors never loop through sign-in.
          if (!retry || live.tunnel?.error()) { await live.tunnel?.close(); live.tunnel = undefined; }
        }
      } finally { live.refreshed = Date.now(); live.pending = undefined; }
    })();
    return live.pending;
  }
  streamTarget(id: string, hostId: string, path: string) {
    validateRemotePath(path);
    const item = this.machine(id), live = this.runtime(id);
    if (!item.enabled || !item.hostId || live.status !== 'online' || live.tunnel?.error()) throw new ConnectionError('Remote machine is offline.', 503);
    if (connectionId(hostId) !== item.hostId) throw new ConnectionError('This workspace belongs to a different remote host.', 409);
    const { upstream, host, origin } = this.endpoint(item, live);
    return { upstream, headers: { host, origin, ...hostKeyHeaders(item.hostKey) }, track(socket: Writable) {
      (live.streams ??= new Set()).add(socket); socket.once('close', () => live.streams?.delete(socket));
    } };
  }
  async forward(id: string, hostId: string, path: string, method: string, input?: unknown) {
    validateRemotePath(path);
    const item = this.machine(id);
    if (!item.enabled || !item.hostId) throw new ConnectionError('Connect this machine from the dashboard first.', 503);
    if (connectionId(hostId) !== item.hostId) throw new ConnectionError('This workspace belongs to a different remote host.', 409);
    const live = this.runtime(id);
    if (live.status !== 'online' || live.tunnel?.error()) throw new ConnectionError(live.error ?? 'Remote machine is offline. Reconnect from the dashboard.', 503);
    try {
      const reply = await remoteRequest(this.endpoint(item, live), path, method, input, hostId, undefined, item.hostKey);
      // Approval was withdrawn. The next refresh asks for it again or reports that it is disabled.
      if (reply.status === 401) throw new Error('That computer no longer accepts this connection. Checking access again.');
      // Creating a workspace explicitly connects that new workspace to this dashboard.
      if (method === 'POST' && path === '/api/workspace-state/create' && reply.status === 200 && item.selectedWorkspaceIds !== undefined) {
        const created = (reply.value as { created?: { id?: string } })?.created?.id;
        if (created && created === (input as { id?: string })?.id && !item.selectedWorkspaceIds.includes(created)) {
          connectionId(created);
          const previous = item.selectedWorkspaceIds, state = this.load();
          item.selectedWorkspaceIds = [...previous, created]; state.revision++;
          try { this.save(); } catch (error) { item.selectedWorkspaceIds = previous; state.revision--; throw error; }
        }
      }
      // Refresh cached cards after any mutation, without retrying the mutation itself.
      if (method !== 'GET') live.refreshed = 0;
      return reply;
    } catch (error) {
      live.status = 'offline'; live.error = error instanceof Error ? error.message : String(error);
      live.refreshed = 0; // Probe health promptly; never replay the failed workspace request.
      throw new ConnectionError(live.error, 503);
    }
  }
  async close() { this.closed = true; await Promise.all([...this.live.values()].map(async live => { for (const socket of live.streams ?? []) socket.destroy(); await live.tunnel?.close(); await live.pending; })); }
}
