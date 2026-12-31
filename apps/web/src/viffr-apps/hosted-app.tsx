import { defineApp } from '../apps/types.ts';
import { fileServices } from '../files/file-services.tsx';
import type { Files } from '../files/file-services.tsx';
import { HostFilePanel } from '../files/HostFilePanel.tsx';
import { fileApi } from '../files/api.ts';
import { AppIcon } from './AppIcon.tsx';
import { WebAppsStart } from './WebAppsStart.tsx';
import { WEB_APPS_START, describeWebAppWindow, ownsWebAppWindow, webAppPath, webAppWindowId } from './app-windows.ts';

export const hostedApp = defineApp<Files>({
  id: 'viffr-app', title: 'Web apps', shortTitle: 'Web apps', Icon: AppIcon,
  description: 'Open local workspace apps and hosted tools, with shared AI access.',
  uses: fileServices, opensFiles: true,
  fileWindowId: webAppWindowId,
  async openFile(path, context) { context.open(webAppWindowId(path)); },
  launch: context => context.open(WEB_APPS_START),
  windows: {
    inLauncher: true,
    refresh: files => { void files?.webApps.refresh(); },
    owns: ownsWebAppWindow,
    describe: (id, files) => describeWebAppWindow(id, files?.webApps.entries),
    resources: files => files?.webApps.entries.map(entry => webAppWindowId(entry.path)) ?? [],
    status: (id, files) => {
      const error = files?.webApps.entries.find(entry => entry.path === webAppPath(id))?.error;
      return error ? { text: 'App configuration needs attention', tone: 'error' } : undefined;
    },
    history: {
      accepts: id => webAppPath(id) !== null,
      async reopen(id, context) { const file = await fileApi.open(context.workspace.id, webAppPath(id)!); context.open(webAppWindowId(file.path)); },
    },
    Content: ({ context, services: files, resourceId }) => resourceId === WEB_APPS_START
      ? <WebAppsStart workspace={context.workspace} files={files} onOpen={path => { context.open(webAppWindowId(path)); context.close(id => id === WEB_APPS_START); }}/>
      : <HostFilePanel workspaceId={context.workspace.id} path={webAppPath(resourceId)!} handler="viffr-app"/>,
    initialSize: id => id === WEB_APPS_START ? { width: 820, height: 540 } : { width: 1100, height: 740 },
  },
});
