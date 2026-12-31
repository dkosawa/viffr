import { createContext, useContext } from 'react';
import type { ComponentType } from 'react';
import type { WindowState } from '../../../../packages/window-state/index.ts';
import { TerminalIcon, TerminalRecordIcon } from '../sessions/TerminalIcon.tsx';
import { FileIcon } from '../files/FileIcon.tsx';
import { SectionIcon } from './ResourceSection.tsx';
import type { DescribedItem } from './open-items.ts';
import type { AppStatus } from '../apps/types.ts';
import { TimeRemaining } from '../ui/TimeRemaining.tsx';

/** How a resource appears on the desktop: on top, open behind others, minimized, or without a window. */
export type WindowPresence = 'front' | 'open' | 'minimized' | undefined;
export interface TaskbarWindow {
  window: WindowState; item: DescribedItem; presence: Exclude<WindowPresence, undefined>;
  /** The owning app's icon, for `tool` items. */
  Icon?: ComponentType;
  status?: AppStatus;
}
export interface Taskbar {
  /** Open windows by app ID. */
  windows: ReadonlyMap<string, readonly TaskbarWindow[]>;
  presence(resourceId: string): WindowPresence;
  /** The owning app's status line for a window's resource. */
  status(resourceId: string): AppStatus | undefined;
  /** Taskbar click: open or restore the resource's window, raise it, or minimize it when it's already on top. */
  activate(resourceId: string): void;
}
export const TaskbarContext = createContext<Taskbar | null>(null);
const none: Taskbar = { windows: new Map(), presence: () => undefined, status: () => undefined, activate: () => {} };
export const useTaskbar = () => useContext(TaskbarContext) ?? none;
/** A class for a sidebar item showing whether its resource has a window. */
export const presenceClass = (presence: WindowPresence) => presence ? ` has-window is-${presence}` : ' has-no-window';
export const presenceLabel = (presence: WindowPresence) => presence === 'front' ? 'Active' : presence === 'open' ? 'On desktop' : presence === 'minimized' ? 'Minimized' : 'No window';
export const presenceAction = (presence: WindowPresence, toggle = true) => presence === 'minimized' ? 'Restore' : !presence ? 'Open' : presence === 'front' && toggle ? 'Minimize' : 'Show';

export function WindowItemIcon({ item, Icon }: { item: DescribedItem; Icon?: ComponentType }) {
  if (item.kind === 'terminal') return item.terminal ? <TerminalRecordIcon terminal={item.terminal}/> : <TerminalIcon profile={item.profile ?? 'shell'}/>;
  if (item.kind === 'note') return <FileIcon kind="file" name="note.vnote" size={16}/>;
  if (item.kind === 'file' || item.kind === 'browser') return <FileIcon kind={item.kind === 'browser' ? 'directory' : 'file'} name={item.title} size={16}/>;
  return item.kind === 'tool' && Icon ? <Icon/> : <SectionIcon kind={item.kind === 'repository' ? 'repos' : 'files'}/>;
}
/** An app's status line, for sidebar items. */
export function StatusLine({ status }: { status: AppStatus | undefined }) {
  return status ? <small className={`app-status${status.tone ? ` tone-${status.tone}` : ''}`}><span className="app-status-text">{status.text}</span>{status.timer && <TimeRemaining {...status.timer}/>}</small> : null;
}
/** A sidebar block's windows at the top of its section, like a grouped taskbar. `listed` skips resources the section already shows. */
export function BlockWindowList({ group, listed }: { group: string; listed?: (resourceId: string) => boolean }) {
  const taskbar = useTaskbar(), windows = taskbar.windows.get(group)?.filter(entry => !listed?.(entry.window.resourceId));
  if (!windows?.length) return null;
  return <ul className="taskbar-windows" aria-label="Open windows">{windows.map(({ window, item, presence, Icon, status }) => <li key={window.id}>
    <button type="button" className={`taskbar-window${presenceClass(presence)}`} title={[`${presenceAction(presence)} ${item.title}`, item.detail, status?.text, presenceLabel(presence)].filter(Boolean).join('\n')}
      aria-label={[`${presenceAction(presence)} ${item.title}`, presenceLabel(presence), status?.text].filter(Boolean).join(' · ')} onClick={() => taskbar.activate(window.resourceId)}>
      <span className="taskbar-window-icon"><WindowItemIcon item={item} Icon={Icon}/></span>
      <span className="taskbar-window-copy"><span className="taskbar-window-title">{item.title}</span><StatusLine status={status}/></span>
    </button>
  </li>)}</ul>;
}
