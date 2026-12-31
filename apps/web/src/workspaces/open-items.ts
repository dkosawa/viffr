import { frontWindow } from '../../../../packages/window-state/index.ts';
import type { WindowState } from '../../../../packages/window-state/index.ts';
import type { TerminalProfile, TerminalRecord } from '../../../../packages/sessions/index.ts';

export interface OpenItem {
  id: string; title: string; detail: string; kind: 'terminal' | 'file' | 'browser' | 'note' | 'repository' | 'tool' | 'unknown';
  profile?: TerminalProfile; front: boolean;
  /** For terminal windows: the type or special agent icon to show. */
  terminal?: Pick<TerminalRecord, 'workspaceId' | 'typeId' | 'profile' | 'specialAgent'>;
  /** The workspace tool that owns this window, for its icon when `kind` is `tool`. */
  toolId?: string;
}
export type DescribedItem = Omit<OpenItem, 'id' | 'front'>;
/** Windows whose tool is off or unknown keep their saved identity and stay selectable. */
export const unavailableItem = (resourceId: string): DescribedItem => ({ kind: 'unknown', title: 'Unavailable item', detail: resourceId });
/** Each workspace tool describes the windows it owns; see `apps/web/src/tools`. */
export function openItems(windows: readonly WindowState[], describe: (resourceId: string) => DescribedItem): OpenItem[] {
  const front = frontWindow(windows)?.id;
  return windows.map((window): OpenItem => ({ ...describe(window.resourceId), id: window.id, front: window.id === front })).reverse();
}
