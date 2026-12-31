import { useMemo, useState } from 'react';
import { hostPathName, hostFileParent } from '../../../../packages/files/index.ts';
import { defineApp } from '../apps/types.ts';
import type { AppPlugin, AppProps, AppStatus } from '../apps/types.ts';
import { SectionIcon } from '../workspaces/ResourceSection.tsx';
import { files as demoFiles } from '../demo.ts';
import { FilePanel } from '../FilePanel.tsx';
import { FileBrowser } from './FileBrowser.tsx';
import { HostFilePanel } from './HostFilePanel.tsx';
import { UntitledFilePanel } from './UntitledFilePanel.tsx';
import { FilePickerDialog } from './FilePickerDialog.tsx';
import type { SaveTarget } from './FilePickerDialog.tsx';
import { FileIcon } from './FileIcon.tsx';
import { discardUnsavedDocument, leaveDocumentViews } from '../extensions/documents.ts';
import { fileHandlers } from '../extensions/index.ts';
import type { EditorFileActions } from '../extensions/types.ts';
import { useAppRules } from '../apps/useAppSettings.ts';
import { fileServices, creators } from './file-services.tsx';
import type { Files } from './file-services.tsx';
import { FILE_BROWSER_WINDOW, appFileWindowId, fileWindowApp, describeFileWindow, hostFilePath } from './file-windows.ts';
import { fileApi } from './api.ts';
import { parseUntitledWindowId } from './untitled.ts';

/** A file or untitled document window, with New, Open… and Save as… for its editor. */
function EditorWindow({ context, files, resourceId, path }: { context: AppProps<Files>['context']; files: Files; resourceId: string; path: string | null }) {
  const { workspace } = context, rules = useAppRules();
  const [picker, setPicker] = useState<{ mode: 'open' } | { mode: 'save'; text: string; bom: boolean; resolve: (saved: boolean) => void } | null>(null);
  const untitled = parseUntitledWindowId(resourceId), isUntitled = untitled !== null;
  const name = untitled?.name ?? (path === null ? '' : hostPathName(path));
  const folder = path === null ? undefined : hostFileParent(path);
  const actions = useMemo<EditorFileActions>(() => ({
    untitled: isUntitled, creators: creators(rules), newFile: files.newFile, open: () => setPicker({ mode: 'open' }),
    saveAs: (text, bom) => new Promise<boolean>(resolve => setPicker({ mode: 'save', text, bom, resolve })),
  }), [isUntitled, files.newFile, rules]);
  const close = () => { if (picker?.mode === 'save') picker.resolve(false); setPicker(null); };
  return <>
    {untitled ? <UntitledFilePanel workspaceId={workspace.id} document={untitled} mime={fileHandlers.get(untitled.handlerId)?.creates?.mime ?? 'text/plain'} actions={actions}/>
      : <HostFilePanel key={path} workspaceId={workspace.id} path={path!} actions={actions} handler={fileWindowApp(resourceId) ?? undefined}/>}
    {picker && <FilePickerDialog workspaceId={workspace.id} mode={picker.mode} start={folder ?? files.library.root} initialName={picker.mode === 'save' ? name : ''} onClose={close}
      onPick={async target => {
        if (picker.mode === 'open') {
          const appId = fileWindowApp(resourceId);
          if (appId) {
            const file = await fileApi.open(workspace.id, target as string);
            context.open(appFileWindowId(appId, file.path)); void files.library.refresh();
          } else await files.openFile(target as string);
          return;
        }
        await files.saveAs(resourceId, target as SaveTarget, picker.text, picker.bom);
        picker.resolve(true); setPicker(null);
      }}/>}
  </>;
}
const fileName = hostPathName;

/** The file browser: one window per workspace, at `file-browser`. */
export const fileBrowserApp = defineApp<Files>({
  id: 'file-browser', title: 'File browser', shortTitle: 'Files', Icon: () => <SectionIcon kind="files"/>, uses: fileServices,
  description: 'Browse, create, rename and move files and folders in the workspace.',
  launch: (_context, files) => files.browse(files.library.root),
  windows: {
    owns: resourceId => resourceId === FILE_BROWSER_WINDOW,
    describe: resourceId => describeFileWindow(resourceId, demoFiles),
    Content: ({ context, services: files }) => files.library.root
      ? <FileBrowser workspaceId={context.workspace.id} root={files.library.root} library={files.library.library} requestedLocation={files.location} onOpen={files.openFile}
        onLibraryChange={files.library.refresh} onUpdateLibrary={files.library.update} onPathsChanged={files.pathsChanged}/>
      : <p className="saved-window-placeholder">{files.library.error || 'Connecting to files…'}</p>,
    initialSize: () => ({ width: 980, height: 640 }), beforeClose: () => true,
  },
});

/**
 * An app that opens files with the file handler of the same ID. Host files (`host-file:<path>`) belong to the app the
 * rules choose for the file name; untitled documents to the app that created them. "Open with" can still switch
 * the viewer inside a window.
 */
function documentApp(id: string, description: string, icon: string): AppPlugin {
  const handler = fileHandlers.get(id);
  if (!handler) throw new Error(`No file handler for app ${id}`);
  const status = (resourceId: string, files: Files | undefined): AppStatus | undefined => {
    const untitled = parseUntitledWindowId(resourceId), path = hostFilePath(resourceId);
    const documentId = untitled ? `untitled:${untitled.id}` : path;
    if (documentId !== null && files?.unsaved.includes(documentId)) return { text: 'Unsaved changes', tone: 'unsaved' };
    return untitled ? { text: 'New file' } : undefined;
  };
  return defineApp<Files>({
    id, title: handler.title, shortTitle: handler.title.replace(/ (editor|viewer)$/i, ''), description, grouped: true, uses: fileServices, opensFiles: true,
    Icon: () => <FileIcon kind="file" name={icon} size={17}/>,
    ...(handler.creates ? { launch: (_context: unknown, files: Files) => files.newFile(id) } : {
      LaunchDialog: ({ context, services: files, onClose }: AppProps<Files> & { onClose: () => void }) =>
        <FilePickerDialog workspaceId={context.workspace.id} mode="open" start={files.library.root} onClose={onClose} onPick={async path => {
          const file = await fileApi.open(context.workspace.id, path as string);
          context.open(appFileWindowId(id, file.path)); void files.library.refresh();
        }}/>,
    }),
    windows: {
      owns: (resourceId, rules) => {
        const explicit = fileWindowApp(resourceId);
        if (explicit) return explicit === id;
        const untitled = parseUntitledWindowId(resourceId);
        if (untitled) return untitled.handlerId === id;
        const path = hostFilePath(resourceId), demo = demoFiles.find(file => file.id === resourceId);
        const name = path !== null ? fileName(path) : demo?.name;
        return name !== undefined && rules.fileApp(name) === id;
      },
      describe: resourceId => describeFileWindow(resourceId, demoFiles), status,
      history: {
        accepts: resourceId => hostFilePath(resourceId) !== null,
        async reopen(resourceId, context, files) {
          const path = hostFilePath(resourceId);
          if (path === null) throw new Error('This document has not been saved to a file.');
          const file = await fileApi.open(context.workspace.id, path);
          const explicit = fileWindowApp(resourceId);
          if (explicit) context.open(appFileWindowId(explicit, file.path));
          else await context.openFile(file.path);
          void files.library.refresh();
        },
      },
      Content: ({ context, services: files, resourceId }) => {
        const path = hostFilePath(resourceId), demo = demoFiles.find(file => file.id === resourceId);
        if (demo) return <FilePanel file={demo} scope={context.workspace.id} handler={id}/>;
        return <EditorWindow context={context} files={files} resourceId={resourceId} path={path}/>;
      },
      beforeClose: resourceId => {
        const untitled = parseUntitledWindowId(resourceId);
        return untitled ? discardUnsavedDocument(`untitled:${untitled.id}`, untitled.name) : leaveDocumentViews();
      },
      initialSize: resourceId => parseUntitledWindowId(resourceId) ? { width: 820, height: 560 } : undefined,
    },
  });
}
export const textEditorApp = documentApp('text', 'Edits text and source files, with syntax highlighting.', 'file.txt');
export const markdownEditorApp = documentApp('markdown', 'Edits Markdown with a live preview beside it.', 'file.md');
export const hexViewerApp = documentApp('hex', 'Shows any file’s bytes; opens files no other app can.', 'file.bin');
