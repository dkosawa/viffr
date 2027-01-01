import type { WorkspaceRecord } from '../workspaces/index.ts';
export interface MachineConfig {
  /** For Tailscale, host is the remote's .ts.net name, with a port only when it is not 443. */
  name: string; kind: 'ssh' | 'tailscale' | 'forwarded'; host: string; username: string;
  sshPort: number; webPort: number; localPort: number;
}
export interface Machine extends MachineConfig {
  id: string; enabled: boolean; hostId?: string; workspaces: WorkspaceRecord[]; lastSeen?: string;
  /** Omitted in legacy connections, which showed every workspace. */
  selectedWorkspaceIds?: string[];
  status: 'online' | 'connecting' | 'offline' | 'disconnected'; error?: string;
  challenge?: SshChallenge;
  /** The remote computer requires approval: an admin device there enters this code. */
  approval?: { code: string };
  retryAt?: number;
}
export interface SshChallenge { id: string; kind: 'confirm' | 'secret' | 'notice'; message: string }
export interface MachineIndex {
  version: 1; revision: number; machines: Machine[]; order: string[];
  ssh: { available: boolean; reason?: string };
}
export interface DashboardWorkspace extends WorkspaceRecord {
  machineName: string; online: boolean; connectionId?: string; connectionError?: string;
  connectionStatus?: Machine['status']; connectionNeedsInput?: boolean; connectionRetryAt?: number;
}
export function connectionId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(value)) throw new Error('Invalid connection or workspace identity.');
  return value;
}
export function remoteWorkspaceId(machine: string, host: string, workspace: string) {
  return `remote:${connectionId(machine)}:${connectionId(host)}:${connectionId(workspace)}`;
}
export function workspaceScope(id: string): { workspaceId: string; connectionId?: string; hostId?: string } {
  if (!id.startsWith('remote:')) return { workspaceId: connectionId(id) };
  const parts = id.split(':');
  if (parts.length !== 4) throw new Error('Invalid remote workspace identity.');
  return { connectionId: connectionId(parts[1]), hostId: connectionId(parts[2]), workspaceId: connectionId(parts[3]) };
}
export function machineApiPath(machine: string, host: string, path: string) {
  if (!path.startsWith('/api/')) throw new Error('Invalid host API path.');
  return `/api/connections/${connectionId(machine)}/host/${connectionId(host)}${path}`;
}
/** Accepts the address as Remote access shows it, with or without https://. */
function tailscaleAddress(value: unknown) {
  const match = typeof value === 'string' && value.length < 300
    ? /^(?:https:\/\/)?((?:[a-z0-9-]{1,63}\.){2,}ts\.net)\.?(?::(\d{1,5}))?\/?$/.exec(value.trim().toLowerCase()) : null;
  const port = Number(match?.[2] ?? 443);
  if (!match || port < 1 || port > 65535) throw new Error('Use the computer’s full Tailscale address, such as studio.tail123.ts.net.');
  return port === 443 ? match[1]! : `${match[1]}:${port}`;
}
export function parseMachine(value: unknown): MachineConfig {
  const input = value as Partial<MachineConfig> | null;
  if (!input || typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 80) throw new Error('Give the machine a name of 1–80 characters.');
  if (!['ssh', 'tailscale', 'forwarded'].includes(input.kind ?? '')) throw new Error('Choose SSH, Tailscale or an existing tunnel.');
  const port = (value: unknown, minimum: number) => {
    if (!Number.isInteger(value) || Number(value) < minimum || Number(value) > 65535) throw new Error(`Use a port between ${minimum} and 65535.`);
    return Number(value);
  };
  const host = input.kind === 'tailscale' ? tailscaleAddress(input.host) : typeof input.host === 'string' ? input.host.trim() : '';
  const username = input.kind === 'tailscale' ? '' : typeof input.username === 'string' ? input.username.trim() : '';
  if (input.kind === 'ssh' && (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,252}$/.test(host)
    || (username && !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(username)))) throw new Error('Use an SSH hostname or config alias, and a username without spaces or shell syntax.');
  return { name: input.name.trim(), kind: input.kind as MachineConfig['kind'], host, username,
    sshPort: port(input.sshPort ?? 22, 1), webPort: port(input.webPort ?? 5173, 1024), localPort: port(input.localPort ?? 5174, 1024) };
}
export function dashboardWorkspaces(local: readonly WorkspaceRecord[], machines: readonly Machine[], order: readonly string[]): DashboardWorkspace[] {
  const all: DashboardWorkspace[] = local.map(item => ({ ...item, machineName: 'This computer', online: true }));
  for (const machine of machines) if (machine.hostId) for (const item of selectedWorkspaces(machine)) all.push({ ...item,
    id: remoteWorkspaceId(machine.id, machine.hostId, item.id), hostId: machine.hostId,
    connectionId: machine.id, machineName: machine.name, online: machine.status === 'online', connectionError: machine.error,
    connectionStatus: machine.status, connectionNeedsInput: !!machine.challenge || !!machine.approval, connectionRetryAt: machine.retryAt });
  const positions = new Map(order.map((id, index) => [id, index]));
  return all.sort((a, b) => (positions.get(a.id) ?? order.length) - (positions.get(b.id) ?? order.length));
}
export function selectedWorkspaces(machine: Pick<Machine, 'workspaces' | 'selectedWorkspaceIds'>) {
  return machine.selectedWorkspaceIds === undefined ? machine.workspaces : machine.workspaces.filter(item => machine.selectedWorkspaceIds!.includes(item.id));
}
export function parseWorkspaceSelection(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 1000 || new Set(value).size !== value.length) throw new Error('Choose a valid workspace selection.');
  return value.map(connectionId);
}
