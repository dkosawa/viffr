import type { ServiceVersions } from "../../../../packages/contracts/index.ts";
import type { CreateTerminalRequest, LaunchProfile, SessionList, TerminalRecord, TerminalUpdate, TerminalPrompt } from "../../../../packages/sessions/index.ts";
import { workspaceFetch, workspaceRequestTarget } from '../connections/request.ts';

async function request<T>(path: string, data?: unknown, signal?: AbortSignal, workspaceId?: string): Promise<T> {
  const response = await workspaceFetch(workspaceId, path, { method: data === undefined ? "GET" : "POST", signal,
    headers: { "x-workspace-client": "1", ...(data === undefined ? {} : { "content-type": "application/json" }) },
    body: data === undefined ? undefined : JSON.stringify(data) });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? "Host request failed");
  return value as T;
}
export const sessionApi = {
  autoApproval: (terminal: TerminalRecord, choice: string, minutes?: number) => request<TerminalRecord>(`/api/terminals/${terminal.id}/auto-approval?workspaceId=${encodeURIComponent(terminal.workspaceId)}`,
    { runtimeId: terminal.runtimeId, choice, minutes, expectedUntil: terminal.autoApproval?.mode === 'until' ? terminal.autoApproval.until : undefined }, AbortSignal.timeout(10000), terminal.workspaceId),
  streamUrl: (terminal: TerminalRecord, client: string) => {
    const path = `/api/terminals/${terminal.id}/stream?workspaceId=${encodeURIComponent(terminal.workspaceId)}&runtimeId=${encodeURIComponent(terminal.runtimeId)}&client=${client}`;
    const url = new URL(workspaceRequestTarget(terminal.workspaceId, path).path, location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return url.href;
  },
  setup: (terminal: TerminalRecord, step: 'start' | 'done') => request<TerminalRecord>(`/api/terminals/${terminal.id}/setup?workspaceId=${encodeURIComponent(terminal.workspaceId)}`,
    { runtimeId: terminal.runtimeId, step }, AbortSignal.timeout(30000), terminal.workspaceId),
  rename: (terminal: TerminalRecord, name: string) => request<TerminalRecord>(`/api/terminals/${terminal.id}/rename?workspaceId=${encodeURIComponent(terminal.workspaceId)}`,
    { runtimeId: terminal.runtimeId, name, expectedName: terminal.name }, AbortSignal.timeout(10000), terminal.workspaceId).then(value => ({ ...value, workspaceId: terminal.workspaceId })),
  kill: (terminal: TerminalRecord) => request<{ deleted: true }>(`/api/terminals/${terminal.id}/kill?workspaceId=${encodeURIComponent(terminal.workspaceId)}`,
    { runtimeId: terminal.runtimeId, confirmTerminalId: terminal.id }, AbortSignal.timeout(30000), terminal.workspaceId),
  prompt: (terminal: TerminalRecord, signal?: AbortSignal) => request<{ prompt: TerminalPrompt | null }>(`/api/terminals/${terminal.id}/prompt?workspaceId=${encodeURIComponent(terminal.workspaceId)}`, undefined, signal, terminal.workspaceId),
  deleteWorkspace: (workspaceId: string) => request<{ deleted: true }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/delete`, { confirmWorkspaceId: workspaceId }, undefined, workspaceId),
  versions: (signal: AbortSignal) => request<{ versions?: ServiceVersions; profiles: LaunchProfile[] }>('/api/host', undefined, AbortSignal.any([signal, AbortSignal.timeout(10000)])),
  profiles: (workspaceId?: string) => request<{ version: 1; profiles: LaunchProfile[] }>("/api/host", undefined, undefined, workspaceId),
  list: (workspaceId: string, signal?: AbortSignal) => request<SessionList>(`/api/sessions?workspaceId=${encodeURIComponent(workspaceId)}`, undefined, signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000), workspaceId)
    .then(value => ({ ...value, terminals: value.terminals.map(item => ({ ...item, workspaceId })), sessions: value.sessions.map(item => ({ ...item, workspaceId })) })),
  create: (input: CreateTerminalRequest) => request<TerminalRecord>("/api/terminals", input, undefined, input.workspaceId).then(value => ({ ...value, workspaceId: input.workspaceId })),
  read: (terminal: TerminalRecord, client: string, after: number, signal?: AbortSignal) => request<TerminalUpdate>(
    `/api/terminals/${terminal.id}/read?workspaceId=${encodeURIComponent(terminal.workspaceId)}&client=${client}&view=1&after=${after}`, undefined, signal, terminal.workspaceId),
  takeControl: (terminal: TerminalRecord, client: string, handoff: string, signal: AbortSignal) => request<{ runtimeId: string; control: boolean }>(
    `/api/terminals/${terminal.id}/take-control?workspaceId=${encodeURIComponent(terminal.workspaceId)}`,
    { runtimeId: terminal.runtimeId, client, handoff, view: true }, AbortSignal.any([signal, AbortSignal.timeout(10000)]), terminal.workspaceId),
  control: (terminal: TerminalRecord, client: string, action: "write" | "resize" | "stop" | "release", payload: Record<string, unknown> = {}, signal?: AbortSignal) => request<{ promptChecked?: boolean; promptWarning?: string }>(
    `/api/terminals/${terminal.id}/${action}?workspaceId=${encodeURIComponent(terminal.workspaceId)}`,
    { runtimeId: terminal.runtimeId, client, commandId: crypto.randomUUID(), ...payload }, signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000), terminal.workspaceId),
};
