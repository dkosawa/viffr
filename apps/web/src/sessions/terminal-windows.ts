import type { TerminalRecord } from '../../../../packages/sessions/index.ts';
import type { DescribedItem } from '../workspaces/open-items.ts';

export const terminalWindowId = (terminalId: string) => `terminal:${terminalId}`;
export const ownsTerminalWindow = (resourceId: string) => resourceId.startsWith('terminal:');
export function describeTerminalWindow(resourceId: string, terminals: readonly TerminalRecord[]): DescribedItem {
  const terminal = terminals.find(item => terminalWindowId(item.id) === resourceId);
  return { kind: 'terminal', title: terminal?.name ?? 'Terminal', profile: terminal?.profile,
    ...(terminal ? { terminal: { workspaceId: terminal.workspaceId, typeId: terminal.typeId, profile: terminal.profile, ...(terminal.specialAgent ? { specialAgent: terminal.specialAgent } : {}) } } : {}),
    detail: terminal ? `Terminal · ${terminal.profile} · ${terminal.state}` : 'Terminal · reconnecting or unavailable' };
}
