import { defineApp } from '../apps/types.ts';
import type { AppProps } from '../apps/types.ts';
import { FileIcon } from '../files/FileIcon.tsx';
import { viffApi } from './api.ts';
import { ViffStart } from './ViffStart.tsx';
import { ViffViewer } from './ViffViewer.tsx';
import { VIFF_START_WINDOW, describeViffWindow, viffWindowId, viffWindowPath } from './viff-windows.ts';

function Content({ context, resourceId }: AppProps<undefined> & { resourceId: string }) {
  if (resourceId === VIFF_START_WINDOW) return <ViffStart workspace={context.workspace} onOpen={path => { context.open(viffWindowId(path)); context.close(id => id === VIFF_START_WINDOW); }}/>;
  return <ViffViewer workspaceId={context.workspace.id} path={viffWindowPath(resourceId)!} onOpenFile={path => void context.openFile(path)} onNewOrOpen={() => context.open(VIFF_START_WINDOW)}/>;
}

/** Viffs are `.viff` folders of entries by people and AI tools (see `packages/viffs`); windows are `viff:<path>`. */
export const viffApp = defineApp<undefined>({
  id: 'viff-viewer', title: 'Viff editor', shortTitle: 'Viffs', Icon: () => <FileIcon kind="directory" name="entries.viff" size={17}/>, opensFiles: true,
  description: 'Create and open .viff collections, then view and edit their entries and data, alongside AI tools using MCP.',
  fileWindowId: viffWindowId,
  async openFile(path, context) { context.open(viffWindowId(path)); },
  launch: context => context.open(VIFF_START_WINDOW),
  windows: {
    owns: resourceId => resourceId === VIFF_START_WINDOW || viffWindowPath(resourceId) !== null,
    describe: resourceId => describeViffWindow(resourceId), Content,
    history: {
      accepts: resourceId => viffWindowPath(resourceId) !== null,
      async reopen(resourceId, context) { await viffApi.read(context.workspace.id, viffWindowPath(resourceId)!); context.open(resourceId); },
    },
    initialSize: resourceId => resourceId === VIFF_START_WINDOW ? { width: 720, height: 500 } : { width: 960, height: 620 }, beforeClose: () => true,
  },
});
