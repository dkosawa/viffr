import { appId, MAX_APPS } from '../../../../packages/apps/index.ts';
import { fileHandlers } from '../extensions/index.ts';
import type { AppPlugin } from './types.ts';
import type { AppRules } from './rules.ts';
import type { AnyServices } from './services.ts';
import { registerAppInfo } from './useAppSettings.ts';
import { terminalApp } from '../sessions/terminal-app.tsx';
import { fileBrowserApp, textEditorApp, markdownEditorApp, hexViewerApp } from '../files/file-apps.tsx';
import { noteApp } from '../notes/note-app.tsx';
import { gitGraphApp } from '../repos/git-graph-app.tsx';
import { hostedApp } from '../viffr-apps/hosted-app.tsx';
import { viffApp } from '../viffs/viff-app.tsx';

function registry(apps: readonly AppPlugin[]): readonly AppPlugin[] {
  const ids = new Set<string>();
  for (const app of apps) {
    if (ids.has(appId(app.id))) throw new Error(`Duplicate app ID: ${app.id}`);
    if (app.opensFiles && !fileHandlers.get(app.id)) throw new Error(`App ${app.id} opens files but has no file handler.`);
    ids.add(app.id);
  }
  if (apps.length > MAX_APPS) throw new Error('Too many apps.');
  return Object.freeze([...apps]);
}
/** Built-in apps, in settings and launcher order. Add an app here; see docs/apps.md. */
export const apps = registry([terminalApp, fileBrowserApp, textEditorApp, markdownEditorApp, hexViewerApp, noteApp, viffApp, gitGraphApp, hostedApp]);
registerAppInfo(apps.map(app => ({ id: app.id, grouped: app.grouped, opensFiles: app.opensFiles })));
/** The services the apps use, each once. */
export const serviceProviders: readonly AnyServices[] = [...new Set(apps.flatMap(app => app.uses ? [app.uses] : []))];
export const findApp = (id: string | undefined) => apps.find(app => app.id === id);
/** The app that shows a window's resource, whether or not it is on. */
export const windowApp = (resourceId: string, rules: AppRules) => apps.find(app => app.windows?.owns(resourceId, rules));
