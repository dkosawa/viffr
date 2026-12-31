import type { ComponentType } from 'react';
import type { WindowState } from '../../../../packages/window-state/index.ts';
import type { WorkspaceRecord } from '../../../../packages/workspaces/index.ts';
import type { DashboardWorkspace } from '../../../../packages/connections/index.ts';
import type { TerminalRecord } from '../../../../packages/sessions/index.ts';
import type { DashboardResource } from '../workspaces/DashboardResourcePreview.tsx';

/** What a workspace desktop or dashboard preview offers apps. Stable except `ready` and `initialLocation`. */
export interface WorkspaceContext {
  workspace: WorkspaceRecord;
  /** The window surface is ready, so `open` takes effect. */
  ready: boolean;
  /** A dashboard request to browse a path in this workspace. */
  initialLocation: { path: string; key: number } | null;
  /** Opens (or raises and restores) the window for a resource ID. */
  open(resourceId: string): void;
  /** Phone previews can show a new terminal immediately, before the session list refreshes. */
  openTerminal?(terminal: TerminalRecord): void;
  /** Opens a host file in the app chosen for it: its own kind of window, or a `host-file:<path>` window. */
  openFile(path: string): Promise<void>;
  close(match: (resourceId: string) => boolean): void;
  updateWindows(update: (windows: WindowState[]) => WindowState[]): void;
  /** The current windows, read when needed (it is stable, so reading it doesn't re-render). */
  getWindows(): readonly WindowState[];
  /** Opens workspace settings, on a section or an app's page (`app:<id>`) when given. */
  openSettings(section?: string): void;
}
/** Actions the dashboard offers on a workspace card. */
export interface DashboardActions {
  openTerminal(terminal: TerminalRecord, options?: { dictation?: boolean }): void;
  showPrompt(terminal: TerminalRecord): void;
  previewPath(workspaceId: string, path: string, kind: 'file' | 'directory'): void;
  openResource(resource: DashboardResource): void;
  openSettings(workspace: DashboardWorkspace, section?: string): void;
  /** Opens the app's window over the dashboard without entering or rearranging its workspace. */
  openWindow(workspace: DashboardWorkspace, resourceId: string): void;
}

/** Live workspace data shared by the apps that name it in `uses`, such as the terminals or the file library. */
export interface ServiceProvider<S = unknown> {
  id: string;
  useServices(context: WorkspaceContext): S;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each provider's services type is checked by defineServices.
export type AnyServices = ServiceProvider<any>;
export function defineServices<S>(provider: ServiceProvider<S>): ServiceProvider<S> { return provider; }
