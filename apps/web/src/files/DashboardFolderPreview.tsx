import { useMemo } from 'react';
import { PreviewWindow } from '../PreviewWindow.tsx';
import { FileBrowser } from './FileBrowser.tsx';
import { useFileLibrary } from './useFileLibrary.ts';
import { FileIcon } from './FileIcon.tsx';

/**
 * Browses a workspace folder over the dashboard without entering the workspace. Files open in the
 * dashboard's file preview, which stacks above this window.
 */
export function DashboardFolderPreview({ workspaceId, workspaceName, path, onOpenFile, onOpenWorkspace, onClose }: {
  workspaceId: string; workspaceName: string; path: string;
  onOpenFile: (path: string) => void; onOpenWorkspace?: () => void; onClose: () => void;
}) {
  const library = useFileLibrary(workspaceId, workspaceName);
  const location = useMemo(() => ({ path, key: Date.now() }), [path]);
  return <PreviewWindow title={`${workspaceName} · Files`} icon={<FileIcon kind="directory"/>} onClose={onClose} size={{ width: 980, height: 640 }}>
    <div className="dashboard-folder-preview">
      {onOpenWorkspace && <div className="dashboard-folder-actions"><button type="button" onClick={onOpenWorkspace}>Open in workspace ↗</button></div>}
      {library.root ? <FileBrowser workspaceId={workspaceId} root={library.root} library={library.library} requestedLocation={location}
        onOpen={async file => onOpenFile(file)} onLibraryChange={library.refresh} onUpdateLibrary={library.update}
        // Open windows in the workspace follow renames the next time it loads its layout; there are none here.
        onPathsChanged={() => {}}/>
        : <p className="saved-window-placeholder">{library.error || 'Connecting to files…'}</p>}
    </div>
  </PreviewWindow>;
}
