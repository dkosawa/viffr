import type { ComponentType, ReactNode, RefObject } from 'react';
import type { ServiceProvider, WorkspaceContext } from './services.ts';
import type { DescribedItem } from '../workspaces/open-items.ts';
import type { DashboardWorkspace } from '../../../../packages/connections/index.ts';
import type { AppRules } from './rules.ts';

/** A short, live line about one window, shown under its entry in the sidebar (most useful while it's minimized). */
export interface AppStatus {
  text: string;
  timer?: { until: number; label: string };
  /** Colors the line: `working` (amber), `attention` (rose), `unsaved` (blue), `error` (red). Plain text if absent. */
  tone?: 'working' | 'attention' | 'unsaved' | 'error';
}
/** Props for an app's parts: the workspace and the services it uses (undefined if it uses none). */
export interface AppProps<S> { context: WorkspaceContext; services: S }

/**
 * The windows an app owns. Every app gives the sidebar the same interface: `describe` and `status` for each window.
 * Resource IDs are saved in layouts; keep their format stable.
 */
export interface AppWindows<S> {
  /** Whether this app shows the resource. `rules` resolve shared formats, such as which app opens a host file. */
  owns(resourceId: string, rules: AppRules): boolean;
  /** Title, detail and icon kind for window headers and sidebar entries; `services` is undefined while they load. */
  describe(resourceId: string, services: S | undefined): DescribedItem;
  /** A short live status, such as "Working" or "Unsaved changes". Recomputed when the services change. */
  status?(resourceId: string, services: S | undefined): AppStatus | undefined;
  /** Optional app-owned right-click actions shared by dashboard and sidebar resource rows. */
  ResourceActions?: ComponentType<{ resourceId: string; services: S | undefined; anchor?: RefObject<HTMLButtonElement | null>; disabled?: boolean; children: ReactNode }>;
  /** Persistent resources to list even without open views, such as running terminals. */
  resources?(services: S | undefined): readonly string[];
  /** List these workspace resources directly in Launch app before first use. */
  inLauncher?: boolean;
  refresh?(services: S | undefined): void;
  /** Reopen an exact resource. Only apps with opensFiles contribute accepted items to quick-access history. */
  history?: {
    accepts(resourceId: string): boolean;
    /** Validate the item before opening it; throw a useful error for unavailable resources. */
    reopen(resourceId: string, context: WorkspaceContext, services: S): void | Promise<void>;
  };
  Content: ComponentType<AppProps<S> & { resourceId: string }>;
  /** Initial floating size for a newly opened window; the desktop default otherwise. */
  initialSize?(resourceId: string): { width: number; height: number } | undefined;
  /** Return false to keep the window open. Defaults to asking about unsaved documents. */
  beforeClose?(resourceId: string): boolean;
  /** The content owns the title-bar close action (e.g. terminal process cleanup). */
  handlesClose?: boolean;
}

/**
 * An app opens windows on the workspace desktop: a terminal, an editor, a Git graph. The sidebar lists its items one
 * by one, or under one heading named after the app (`grouped`, which its settings page can change). Apps can share
 * services (`uses`). Register it in `registry.ts`.
 */
export interface AppPlugin<S = unknown> {
  /** Stored in settings, associations and untitled window IDs; never rename without a migration. */
  id: string;
  title: string;
  /** Compact label for a quick-launch shortcut. */
  shortTitle?: string;
  description: string;
  Icon: ComponentType;
  /** Group this app's items in the sidebar unless settings say otherwise. Absent: a row for each. */
  grouped?: boolean;
  /** Extra settings on the app's page in Settings → Apps. `workspaceId` is null in dashboard settings. */
  Settings?: ComponentType<{ workspaceId: string | null }>;
  /** The services this app's windows receive. */
  uses?: ServiceProvider<S>;
  /** For an app that opens files: the file handler (in `extensions/index.ts`) with the same ID provides its viewer. */
  opensFiles?: boolean;
  windows?: AppWindows<S>;
  /** App activity in the dashboard card header. */
  DashboardStatus?: ComponentType<{ workspace: DashboardWorkspace }>;
  /**
   * Opens a file this app is chosen for, when its windows aren't plain `host-file:<path>` windows. The Note editor
   * reads the note's ID from the file and opens `note:<id>`, which keeps working if the file is moved.
   */
  openFile?(path: string, context: WorkspaceContext, services: S): Promise<void>;
  /** The window for a file, when it can be named without asking the host. Lets the dashboard open the file over itself. */
  fileWindowId?(path: string): string;
  /** Starts something new from the application launcher. */
  launch?(context: WorkspaceContext, services: S): void;
  /** A launch dialog when the app needs a file, repository or creation options. */
  LaunchDialog?: ComponentType<AppProps<S> & { onClose: () => void }>;
}
/** Keeps an app's services type checked against what it uses while the registry stores apps uniformly. */
export function defineApp<S>(app: AppPlugin<S>): AppPlugin {
  return app as unknown as AppPlugin;
}
