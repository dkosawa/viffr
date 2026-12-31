import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { supportsAutoApproval, autoApprovalChoices, isAiTerminalType } from '../../../packages/sessions/index.ts';
import type { SessionList, SpecialAgentList, TerminalRecord, TerminalTypeIndex, TerminalUpdate } from '../../../packages/sessions/index.ts';
import type { WorkspaceIndex } from '../../../packages/workspace-state/index.ts';
import type { WorkspaceRecord } from '../../../packages/workspaces/index.ts';
import type { SavedLayout } from '../../../packages/window-state/index.ts';
import { gridPlacements, saveWindows } from './layout.ts';
import { screenText } from './screen.ts';
import type { HostCall } from './transport.ts';
import { targetSchema, targetHost } from './target.ts';

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/);
const name = z.string().trim().min(1).max(80).regex(/^[^\x00-\x1f]+$/);
const integer = z.number().int().nonnegative();
const bounds = z.object({ x: z.number().min(0), y: z.number().min(0), width: z.number().min(240), height: z.number().min(180) }).strict();
const target = { target: targetSchema };
const workspace = { ...target, workspaceId: id };
const terminal = { ...workspace, terminalId: id, runtimeId: id.describe('Current runtime identity from terminals_list; stale identities are rejected.') };
const operation = { operationId: id.describe('Caller-generated unique ID. Keep it on retries; never reuse for different content.') };
const inputOperation = { ...operation, takeControl: z.boolean().default(false).describe(
  'Only when the user requests a handoff, temporarily take input from a browser view. Inspect any partially typed command first. Releases after this operation.') };
const creation = {
  specialAgentId: id.optional().describe('Optional preset ID from special_agents_list; choose an AI console type.'),
  typeId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/), name,
  autoApproval: z.enum(autoApprovalChoices).optional().describe('Off by default. Only enable when requested. Automatically accepts recognized one-time approvals for Codex, Claude Code or Antigravity profiles.'),
};
const windowOptions = { bounds: bounds.optional(), minimized: z.boolean().default(false), visible: z.boolean().default(true) };
const starter = z.object({ ...creation, ...windowOptions }).strict();
const placement = z.object({ terminalId: id, bounds: bounds.optional(), minimized: z.boolean().optional(), visible: z.boolean().optional().describe('false closes only the view; the terminal keeps running.') }).strict();
const grid = { columns: z.number().int().min(1).max(16), bounds, gap: z.number().min(0).max(200).default(8), minimized: z.boolean().default(false) };
const definition = <S extends z.ZodRawShape>(description: string, shape: S, readOnly = false) => ({ description, schema: z.object(shape).strict(), readOnly });
export const terminalTools = {
  connections_list: definition('List configured remote connections and their pinned host identities. Does not connect a disconnected machine.', {}, true),
  workspaces_list: definition('List every workspace on this host (or the explicitly selected remote host).', target, true),
  workspace_create: definition('Create a named workspace, optionally starting terminals with individual window and auto-approval settings. Returns workspaceId and created terminal identities. Retry the identical request with the same operationId. Requires unscoped full access.', {
    ...target, ...operation, name, description: z.string().trim().max(500).default(''), terminals: z.array(starter).max(64).default([]),
  }),
  terminal_types_list: definition('Discover every terminal type Viffr offers, including custom types and availability.', target, true),
  terminals_list: definition('List terminal/runtime identities, state, autoApproval (absent when off, until in epoch milliseconds) and saved windows. Omit workspaceId for all workspaces on the selected host.', { ...target, workspaceId: id.optional() }, true),
  terminal_create: definition('Start any configured terminal type. Defaults to a visible window; minimized keeps it running in the sidebar; visible=false starts without a window. Retry using the same operationId to avoid duplicate terminals.', {
    ...workspace, ...operation, ...creation, ...windowOptions,
  }),
  terminal_auto_approval_set: definition('Change automatic acceptance of recognized one-time approvals on a running AI terminal only when requested. Timed choices start now. To extend a timer, supply minutes and its current expectedUntil from terminals_list.', {
    ...terminal, choice: z.enum([...autoApprovalChoices, 'extend']),
    minutes: z.number().int().min(30).max(1440).multipleOf(30).optional().describe('Only for extend, in 30-minute increments.'),
    expectedUntil: integer.optional().describe('Only for extend. Use autoApproval.until in epoch milliseconds.'),
  }),
  terminal_read: definition('Read a terminal without retaining input control. screen renders a plain-text snapshot with scrollback; output returns ANSI output after a sequence cursor, or a snapshot if that cursor expired. A bounded wait waits for new output, not task completion.', {
    ...terminal, mode: z.enum(['screen', 'output']).default('screen'), after: z.number().int().min(-1).default(-1),
    maxLines: z.number().int().min(1).max(2200).default(200), waitMs: z.number().int().min(0).max(10000).default(0),
  }, true),
  terminal_write: definition('Send exact terminal characters (including control/escape keys). submit=true sends Enter separately after the text. If another view owns input, request an explicit handoff with takeControl. Never blindly repeat uncertain input.', {
    ...terminal, ...inputOperation, data: z.string().max(16384), submit: z.boolean().default(false),
  }),
  terminal_resize: definition('Set the PTY character dimensions, independently of desktop pixel geometry. Requires input control.', {
    ...terminal, ...inputOperation, cols: z.number().int().min(2).max(400), rows: z.number().int().min(2).max(200),
  }),
  terminal_stop: definition('Stop the terminal process, retaining its record and output. Requires input control. This is distinct from closing/minimizing its window.', { ...terminal, ...inputOperation }),
  terminal_kill: definition('Permanently remove the terminal and clean up its owned process tree. Platform cleanup capability is required.', { ...terminal, confirmTerminalId: id }),
  terminal_rename: definition('Rename a terminal with an expected-name check so concurrent edits are preserved.', { ...terminal, name, expectedName: name }),
  terminal_windows_list: definition('Read saved workspace geometry and layout revision. Coordinates are desktop-relative CSS pixels, independent of host OS.', workspace, true),
  terminal_windows_set: definition('Move, resize, minimize, restore or close terminal views in one layout commit. Preserves unrelated windows. Opening or minimizing a view never starts/stops a process.', {
    ...workspace, ...operation, revision: integer.optional(), windows: z.array(placement).min(1).max(256),
  }),
  terminal_grid_arrange: definition('Arrange existing terminals in row-major grid order. Bounds specify the entire grid rectangle in desktop CSS pixels; every cell must be at least 240×180.', {
    ...workspace, ...operation, ...grid, terminalIds: z.array(id).min(1).max(64), revision: integer.optional(),
  }),
  terminal_grid_create: definition('Create a grid of configured terminal types, then commit their windows together. For 3×3, supply nine terminal entries and columns=3. Reports partial creation/layout failures with the created identities; retry the identical request with the same operationId.', {
    ...workspace, ...operation, ...grid, terminals: z.array(z.object(creation).strict()).min(1).max(64),
  }),
};

type ToolName = keyof typeof terminalTools;
const stableId = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
export class TerminalMcpTools {
  private readonly call: HostCall;
  private readonly scope?: string;
  private readonly queues = new Map<string, Promise<unknown>>();
  constructor(call: HostCall, scope?: string) { this.call = call; this.scope = scope === undefined ? undefined : id.parse(scope); }
  private async serial<T>(key: string, run: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(run); this.queues.set(key, next);
    try { return await next; } finally { if (this.queues.get(key) === next) this.queues.delete(key); }
  }
  async execute(tool: string, input: Record<string, unknown>): Promise<unknown> {
    if (!Object.hasOwn(terminalTools, tool)) throw new Error('Unknown terminal tool.');
    // The switch narrows each tool's parsed arguments at its point of use below.
    const args = terminalTools[tool as ToolName].schema.parse(input);
    const remote = 'target' in args ? args.target : undefined;
    const workspaceId = 'workspaceId' in args ? args.workspaceId : undefined;
    if (this.scope && (tool === 'workspace_create' || remote || (workspaceId && workspaceId !== this.scope))) throw new Error('This MCP connection is scoped to a different workspace.');
    const prefix = remote ? `/api/connections/${remote.connectionId}/host/${remote.hostId}` : '';
    const call = targetHost(this.call, remote, this.scope);
    const listWorkspaces = async () => {
      const index = await call<WorkspaceIndex>('/api/workspace-state/catalog');
      return { ...index, workspaces: this.scope ? index.workspaces.filter(item => item.id === this.scope) : index.workspaces };
    };
    const listTerminals = (workspaceId: string) => call<SessionList>(`/api/sessions?workspaceId=${workspaceId}`);
    const validateTerminals = async (workspaceId: string, ids: string[]) => {
      if (new Set(ids).size !== ids.length) throw new Error('Duplicate terminal IDs.');
      const list = await listTerminals(workspaceId);
      for (const id of ids) if (!list.terminals.some(item => item.id === id)) throw new Error(`Terminal ${id} not found in workspace.`);
    };
    switch (tool) {
      case 'connections_list':
        if (this.scope) throw new Error('Remote discovery is unavailable on a workspace-scoped connection.');
        return call('/api/connections');
      case 'workspaces_list': return listWorkspaces();
      case 'terminal_types_list': return call('/api/terminal-types');
      case 'terminals_list': {
        const workspaces = workspaceId ? [{ id: workspaceId }] : (await listWorkspaces()).workspaces;
        const results = [];
        for (const workspace of workspaces) results.push({ workspaceId: workspace.id, ...await listTerminals(workspace.id), layout: await call(`/api/workspace-state/layout?workspaceId=${workspace.id}`) });
        return { workspaces: results };
      }
      case 'terminal_windows_list': return call(`/api/workspace-state/layout?workspaceId=${workspaceId}`);
      case 'terminal_windows_set': {
        const a = terminalTools.terminal_windows_set.schema.parse(input);
        await validateTerminals(a.workspaceId, a.windows.map(item => item.terminalId));
        return saveWindows(call, a.workspaceId, a.windows, a.operationId, a.revision);
      }
      case 'terminal_grid_arrange': {
        const a = terminalTools.terminal_grid_arrange.schema.parse(input);
        await validateTerminals(a.workspaceId, a.terminalIds);
        return saveWindows(call, a.workspaceId, gridPlacements(a.terminalIds, a.columns, a.bounds, a.gap, a.minimized), a.operationId, a.revision);
      }
      case 'workspace_create':
      case 'terminal_create':
      case 'terminal_grid_create': {
        const a = terminalTools[tool].schema.parse(input);
        const workspaceId = 'workspaceId' in a ? a.workspaceId : stableId('workspace', a.operationId);
        return this.serial(`${prefix}:${workspaceId}:create:${a.operationId}`, async () => {
          const requests = 'terminals' in a ? a.terminals : [a];
          if ('columns' in a) gridPlacements(requests.map((_, i) => String(i)), a.columns, a.bounds, a.gap, a.minimized);
          // Validate the entire batch before creating a workspace or starting any PTYs.
          const index = requests.length ? await call<TerminalTypeIndex>('/api/terminal-types') : undefined;
          const agents = !('workspaceId' in a) && requests.some(item => item.specialAgentId)
            ? await call<SpecialAgentList>('/api/special-agents') : undefined;
          const launches = requests.map(request => {
            const type = index?.types.find(item => item.id === request.typeId);
            if (!type?.available) throw new Error(type?.reason ?? `Terminal type ${request.typeId} is unavailable.`);
            if (request.autoApproval && request.autoApproval !== 'off') {
              if (!supportsAutoApproval(type.profile)) throw new Error('Auto-approval requires an AI activity profile with supported approvals.');
              if (!index?.autoApprovalChoices?.includes(request.autoApproval)) throw new Error('Update the selected Viffr host to enable auto-approval at launch.');
            }
            if (agents && request.specialAgentId && (!isAiTerminalType(type) || !agents.agents.some(item => item.id === request.specialAgentId))) {
              throw new Error('Choose an available special agent and AI console.');
            }
            const { typeId, name, specialAgentId, autoApproval } = request;
            return { typeId, name, specialAgentId, autoApproval, profile: type.profile };
          });
          let workspace: WorkspaceRecord;
          if ('workspaceId' in a) {
            const existing = (await listWorkspaces()).workspaces.find(item => item.id === workspaceId);
            if (!existing) throw new Error('Workspace not found. Use workspaces_list.');
            workspace = existing;
          } else {
            const result = await call<{ created: WorkspaceRecord }>('/api/workspace-state/create', {
              id: workspaceId, name: a.name, description: a.description,
            });
            if (result.created.id !== workspaceId) throw new Error('Unexpected workspace identity. Check workspaces_list.');
            workspace = result.created;
          }
          const terminals: TerminalRecord[] = [];
          const result = 'workspaceId' in a ? { terminals } : { workspace, workspaceId, terminals };
          if (!launches.length) return { complete: true, ...result };
          let layout: SavedLayout;
          try {
            layout = await call<SavedLayout>(`/api/workspace-state/layout?workspaceId=${workspaceId}`);
            const operationId = 'workspaceId' in a ? a.operationId : workspaceId;
            for (const [i, request] of launches.entries()) terminals.push(await call<TerminalRecord>('/api/terminals', {
              requestId: stableId('create', operationId, String(i)), workspaceId, workspaceName: workspace.name, ...request,
            }));
          } catch (error) { return { complete: false, ...result, error: message(error), recovery: 'Retry the identical request with the same operationId. Already created terminals remain running.' }; }
          try {
            const placements = 'columns' in a ? gridPlacements(terminals.map(item => item.id), a.columns, a.bounds, a.gap, a.minimized)
              : ('terminals' in a ? a.terminals : [a]).map(({ bounds, minimized, visible }, i) => ({
                terminalId: terminals[i]!.id, bounds, minimized, visible,
              }));
            return { complete: true, ...result, layout: await saveWindows(call, workspaceId, placements, a.operationId, layout.revision) };
          } catch (error) { return { complete: false, ...result, layoutError: message(error), recovery: 'Terminals remain running. Use terminal_windows_set or terminal_grid_arrange with these IDs to finish placement.' }; }
        });
      }
      default: {
        const a = z.object(terminal).parse(args);
        const path = `/api/terminals/${a.terminalId}`;
        const record = (await listTerminals(a.workspaceId)).terminals.find(item => item.id === a.terminalId);
        if (!record || record.runtimeId !== a.runtimeId) throw new Error('Terminal not found or stale runtime identity. Refresh terminals_list.');
        const endpoint = (action: string) => `${path}/${action}?workspaceId=${a.workspaceId}`;
        if (tool === 'terminal_auto_approval_set') {
          const { choice, minutes, expectedUntil } = terminalTools.terminal_auto_approval_set.schema.parse(args);
          if (choice === 'extend' ? minutes === undefined || expectedUntil === undefined : minutes !== undefined || expectedUntil !== undefined) {
            throw new Error('Supply both minutes and expectedUntil only for extend.');
          }
          const updated = await call<TerminalRecord>(endpoint('auto-approval'), { runtimeId: a.runtimeId, choice, minutes, expectedUntil });
          return { ...a, autoApproval: updated.autoApproval ?? null };
        }
        if (tool === 'terminal_rename') {
          const input = terminalTools.terminal_rename.schema.parse(args);
          return call(endpoint('rename'), { runtimeId: a.runtimeId, name: input.name, expectedName: input.expectedName });
        }
        if (tool === 'terminal_kill') {
          const input = terminalTools.terminal_kill.schema.parse(args);
          if (input.confirmTerminalId !== a.terminalId) throw new Error('confirmTerminalId must match terminalId.');
          return call(endpoint('kill'), { runtimeId: a.runtimeId, confirmTerminalId: input.confirmTerminalId });
        }
        const operationId = 'operationId' in args ? args.operationId : randomUUID();
        const client = stableId('mcp', a.runtimeId, operationId);
        const release = () => call(endpoint('release'), { runtimeId: a.runtimeId, client });
        const read = (after: number) => call<TerminalUpdate>(`${endpoint('read')}&client=${client}&after=${after}`);
        if (tool === 'terminal_read') {
          const input = terminalTools.terminal_read.schema.parse(args);
          const deadline = Date.now() + input.waitMs;
          let update: TerminalUpdate;
          do {
            try { update = await read(input.after); } finally { await release().catch(() => {}); }
            if (update.runtimeId !== a.runtimeId) throw new Error('Stale runtime identity.');
            if (update.sequence !== input.after || update.state !== 'running' || Date.now() >= deadline) break;
            await delay(Math.min(100, deadline - Date.now()));
          } while (true);
          if (input.mode === 'screen' && update.snapshot === undefined) {
            try { update = await read(-1); } finally { await release().catch(() => {}); }
          }
          const { control: _control, handoff: _handoff, snapshot, output, ...metadata } = update;
          return input.mode === 'screen' ? { ...metadata, ...await screenText(update, input.maxLines) }
            : { ...metadata, snapshot, output, resynchronized: snapshot !== undefined };
        }
        return this.serial(`${prefix}:${a.runtimeId}`, async () => {
          try {
            const update = await read(-1);
            if (update.runtimeId !== a.runtimeId) throw new Error('Stale runtime identity.');
            if (update.state !== 'running') throw new Error('Terminal has exited.');
            if (!update.control) {
              if (!update.handoff) throw new Error('Terminal input is busy. Wait for the current operation or release the other view. No input was sent.');
              if (!('takeControl' in args && args.takeControl)) throw new Error('Another view controls input. With user authorization, retry with takeControl=true. No input was sent.');
              const grant = await call<{ runtimeId: string; control: boolean }>(endpoint('take-control'),
                { runtimeId: a.runtimeId, client, handoff: update.handoff });
              if (grant.runtimeId !== a.runtimeId || grant.control !== true) throw new Error('Input handoff failed. No input was sent.');
            }
            const send = (action: string, payload: Record<string, unknown>, suffix = '') => call(endpoint(action), {
              runtimeId: a.runtimeId, client, commandId: stableId(operationId, suffix), ...payload,
            });
            if (tool === 'terminal_write') {
              const input = terminalTools.terminal_write.schema.parse(args);
              const written = await send('write', { data: input.data });
              if (input.submit) { await delay(150); return { written, submitted: await send('write', { data: '\r', capturePrompt: true }, 'submit') }; }
              return written;
            }
            if (tool === 'terminal_resize') {
              const input = terminalTools.terminal_resize.schema.parse(args);
              return await send('resize', { cols: input.cols, rows: input.rows });
            }
            return await send('stop', {});
          } finally { await release().catch(() => {}); }
        });
      }
    }
  }
}
