import { associatedApp, defaultAppSettings } from '../../../../packages/apps/index.ts';
import type { AppSettings } from '../../../../packages/apps/index.ts';

/** What the rules need to know about an app; plain data, so they can be tested without React. */
export interface AppInfo { id: string; grouped?: boolean; opensFiles?: boolean }
/** App settings resolved against the built-in apps. */
export interface AppRules {
  settings: AppSettings;
  enabled(appId: string): boolean;
  /** Whether the app's items share one heading in the sidebar and on dashboard cards, instead of a row each. */
  grouped(appId: string): boolean;
  /** The app that opens a file by default: its association, else the best built-in match. Undefined if none is on. */
  fileApp(name: string): string | undefined;
}
export function appRules(apps: readonly AppInfo[], settings: AppSettings = defaultAppSettings(), handlersForName: (name: string) => readonly string[] = () => []): AppRules {
  const known = new Map(apps.map(app => [app.id, app]));
  const enabled = (id: string) => settings.apps[id]?.enabled ?? true;
  const opensFiles = (id: string) => enabled(id) && !!known.get(id)?.opensFiles;
  return {
    settings, enabled,
    grouped: id => settings.apps[id]?.grouped ?? known.get(id)?.grouped ?? false,
    fileApp(name) {
      const associated = associatedApp(name, settings.associations);
      if (associated && opensFiles(associated)) return associated;
      return handlersForName(name).find(opensFiles);
    },
  };
}
