import { hostPathRelative, hostPathJoin } from '../../../../packages/files/index.ts';
import { useViffrApps } from '../viffr-apps/useViffrApps.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { defineServices } from '../apps/services.ts';
import type { WorkspaceContext } from '../apps/services.ts';
import { SectionIcon } from '../workspaces/ResourceSection.tsx';
import { useFileLibrary } from './useFileLibrary.ts';
import { useNotes } from '../notes/useNotes.ts';
import { fileApi, fileRequest, hostFileAccess } from './api.ts';
import { useUnsavedDocuments } from '../extensions/documents.ts';
import { fileHandlers } from '../extensions/index.ts';
import { useAppRules } from '../apps/useAppSettings.ts';
import type { AppRules } from '../apps/rules.ts';
import { FILE_BROWSER_WINDOW, appFileWindowId, fileWindowApp, hostFilePath, hostFileWindowId } from './file-windows.ts';
import { nextUntitledName, untitledWindowId } from './untitled.ts';
import { FilePickerDialog } from './FilePickerDialog.tsx';
import type { SaveTarget } from './FilePickerDialog.tsx';

/** Editors that can start a blank document and are on. */
export const creators = (rules: AppRules) => fileHandlers.creators().filter(handler => rules.enabled(handler.id)).map(handler => ({ id: handler.id, title: handler.creates!.title }));

/** The workspace's files, notes and web apps, used by the file browser and the editors. */
export interface Files {
  webApps: ReturnType<typeof useViffrApps>;
  library: ReturnType<typeof useFileLibrary>;
  location: { path: string; key: number } | null;
  browse(path: string): void;
  openFile(path: string): Promise<void>;
  pathsChanged(from: string, to?: string): void;
  /** Opens a blank, untitled document in the given editor. */
  newFile(handlerId: string): void;
  /** Writes text to a new or replaced file, moves the window showing `from` to it, and returns its path. */
  saveAs(from: string, target: SaveTarget, text: string, bom: boolean): Promise<string>;
  /** Document IDs with unsaved edits: a host file's path, or `untitled:<id>`. */
  unsaved: readonly string[];
  /** The workspace's notes (`.vnote` files), for the Notes group and the Note editor. */
  notes: ReturnType<typeof useNotes>;
}
function useFiles(context: WorkspaceContext): Files {
  const { workspace, ready, initialLocation, open, openFile: openInApp, updateWindows } = context;
  const library = useFileLibrary(workspace.id, workspace.name);
  const webApps = useViffrApps(workspace.id, library.root);
  const [location, setLocation] = useState<Files['location']>(null);
  const { getWindows } = context;
  const actions = useMemo(() => ({
    browse(path: string) { setLocation({ path, key: Date.now() }); open(FILE_BROWSER_WINDOW); },
    newFile(handlerId: string) {
      const handler = fileHandlers.get(handlerId);
      if (!handler?.creates) return;
      open(untitledWindowId({ id: crypto.randomUUID(), handlerId, name: nextUntitledName(getWindows().map(item => item.resourceId), handler.creates.name) }));
    },
    // Renamed or deleted paths move or close their open file windows.
    pathsChanged(from: string, to?: string) {
      updateWindows(current => {
        const next = current.flatMap(item => {
          const path = hostFilePath(item.resourceId);
          const relative = path === null ? null : hostPathRelative(from, path);
          if (relative === null) return [item];
          const appId = fileWindowApp(item.resourceId), nextPath = to ? hostPathJoin(to, relative) : '';
          return to ? [{ ...item, resourceId: appId ? appFileWindowId(appId, nextPath) : hostFileWindowId(nextPath) }] : [];
        });
        return next.filter((item, index) => next.findLastIndex(other => other.resourceId === item.resourceId) === index);
      });
    },
  }), [open, updateWindows, getWindows]);
  const { refresh } = library;
  // Opening records the file in recents, then the app chosen for it opens its window.
  const openFile = useMemo(() => async (path: string) => { const file = await fileApi.open(workspace.id, path); await openInApp(file.path); await refresh(); }, [workspace.id, openInApp, refresh]);
  const saveAs = useMemo(() => async (from: string, target: SaveTarget, text: string, bom: boolean) => {
    // `create` never overwrites; replacing an existing file goes through its current revision instead.
    const path = 'replace' in target ? target.replace : (await fileRequest<{ path: string }>(workspace.id, 'create', { parent: target.parent, name: target.name, kind: 'file' })).path;
    const file = await fileApi.open(workspace.id, path);
    await hostFileAccess(workspace.id).write(file.path, new TextEncoder().encode((bom ? '\ufeff' : '') + text), file.revision);
    const to = hostFileWindowId(file.path);
    updateWindows(current => {
      const moved = current.map(item => item.resourceId === from ? { ...item, resourceId: to } : item);
      const keep = moved.findIndex(item => item.resourceId === to && current.find(old => old.id === item.id)?.resourceId === from);
      return moved.filter((item, index) => item.resourceId !== to || index === keep || keep < 0);
    });
    await refresh();
    // Saving an untitled document gives it a persistent identity for quick access.
    open(to);
    return file.path;
  }, [workspace.id, updateWindows, refresh, open]);
  const opened = useRef<number | null>(null);
  useEffect(() => {
    if (!ready || !initialLocation || !library.root || opened.current === initialLocation.key) return;
    opened.current = initialLocation.key; actions.browse(initialLocation.path || library.root);
  }, [ready, initialLocation, library.root, actions]);
  const unsaved = useUnsavedDocuments(), notes = useNotes(workspace.id);
  return useMemo(() => ({ webApps, library, location, openFile, saveAs, unsaved, notes, ...actions }), [webApps, library, location, openFile, saveAs, unsaved, notes, actions]);
}
export const fileServices = defineServices<Files>({
  id: 'files', useServices: useFiles,
});
