import { useStableCallback } from '../ui/useStableCallback.ts';
import { useMemo } from 'react';
import type { DashboardWorkspace } from '../../../../packages/connections/index.ts';
import { AppLauncher } from '../apps/AppLauncher.tsx';
import { apps, findApp, serviceProviders, windowApp } from '../apps/registry.ts';
import { useAppRules } from '../apps/useAppSettings.ts';
import { hostFileWindowId } from '../files/file-windows.ts';
import type { DashboardActions, WorkspaceContext } from '../apps/services.ts';
import { useAppServices } from '../apps/useAppServices.tsx';

/** Mounted only while picking or creating an app. The preview stack owns the resulting windows. */
export function DashboardLauncher({ workspace, actions, onDismiss }: {
  workspace: DashboardWorkspace; actions: DashboardActions; onDismiss: () => void;
}) {
  const rules = useAppRules();
  const openFile = useStableCallback(async (path: string) => {
    const app = findApp(rules.fileApp(path.split(/[\\/]/).at(-1) ?? ''));
    if (app?.openFile) await app.openFile(path, context, app.uses ? services.get(app.uses.id) : undefined);
    else actions.openWindow(workspace, hostFileWindowId(path));
  });
  const context = useMemo<WorkspaceContext>(() => ({
    workspace, ready: true, initialLocation: null,
    open: id => actions.openWindow(workspace, id),
    openTerminal: actions.openTerminal,
    openSettings: section => actions.openSettings(workspace, section),
    openFile,
    // The picker has no layout of its own and must never modify the saved desktop.
    getWindows: () => [], updateWindows: () => {}, close: () => {},
  }), [workspace, actions, openFile]);
  const running = serviceProviders.filter(provider => apps.some(app => rules.enabled(app.id) && app.uses === provider));
  const [services, mounts] = useAppServices(running, context);
  return <>{mounts}<AppLauncher apps={apps} context={context} onDismiss={onDismiss}
    servicesOf={app => app.uses ? services.get(app.uses.id) : undefined}
    appForResource={id => windowApp(id, rules)}
    unavailable={app => {
      if (!rules.enabled(app.id)) return 'Off · Enable in Manage apps';
      if (app.uses && !services.has(app.uses.id)) return 'Connecting to workspace…';
      if (!app.launch && !app.LaunchDialog) return 'No launch action available';
    }}/></>;
}
