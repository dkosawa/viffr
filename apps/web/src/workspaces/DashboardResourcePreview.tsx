import { lazy, Suspense, useState } from 'react';
import { PreviewWindow } from '../PreviewWindow.tsx';
import { useNotes } from '../notes/useNotes.ts';
import { useRepositories } from '../repos/useRepositories.ts';
import { RepositoryToolPanel } from '../repos/RepositoryTools.tsx';
import { WorkspaceSettingsDialog } from '../settings/WorkspaceSettingsDialog.tsx';
import { repositoryTools } from '../../../../packages/repositories/index.ts';
import { leaveDocumentViews } from '../extensions/documents.ts';
import { FileIcon } from '../files/FileIcon.tsx';
import { SectionIcon } from './ResourceSection.tsx';
const NoteEditor = lazy(() => import('../notes/NoteEditor.tsx'));

interface ResourceContext { hostId: string; workspaceId: string; workspaceName: string; title: string }
export type DashboardResource = ResourceContext & ({ kind: 'note'; noteId: string } | { kind: 'repository'; repoId: string; toolId: string });

export function DashboardResourcePreview({ resource, onClose }: { resource: DashboardResource; onClose: () => void }) {
  return resource.kind === 'note' ? <NotePreview resource={resource} onClose={onClose}/> : <RepositoryPreview resource={resource} onClose={onClose}/>;
}
function NotePreview({ resource, onClose }: { resource: DashboardResource & { kind: 'note' }; onClose: () => void }) {
  const notes = useNotes(resource.workspaceId);
  const title = notes.notes.find(note => note.id === resource.noteId)?.title ?? resource.title;
  return <PreviewWindow title={title} icon={<FileIcon name="note.vnote"/>} onClose={() => { if (leaveDocumentViews()) onClose(); }}>
    <Suspense fallback={<p className="saved-window-placeholder">Loading note…</p>}><NoteEditor hostId={resource.hostId} workspaceId={resource.workspaceId} noteId={resource.noteId}/></Suspense>
  </PreviewWindow>;
}
function RepositoryPreview({ resource, onClose }: { resource: DashboardResource & { kind: 'repository' }; onClose: () => void }) {
  const repositories = useRepositories(resource.workspaceId, 10000), [settings, setSettings] = useState(false);
  const title = `${repositories.library.repositories.find(repo => repo.id === resource.repoId)?.name ?? resource.title} · ${repositoryTools.find(tool => tool.id === resource.toolId)?.title ?? 'Tool'}`;
  return <><PreviewWindow title={title} icon={<SectionIcon kind="repos"/>} onClose={onClose}><Suspense fallback={<p className="saved-window-placeholder">Loading repository tool…</p>}>
    <RepositoryToolPanel hostId={resource.hostId} workspaceId={resource.workspaceId} repoId={resource.repoId} toolId={resource.toolId}
      library={repositories.library} loading={repositories.loading} error={repositories.error} onSettings={() => setSettings(true)}/>
  </Suspense></PreviewWindow>
    {settings && <WorkspaceSettingsDialog workspaceId={resource.workspaceId} workspaceName={resource.workspaceName} initialSection="app:git-graph" onClose={() => setSettings(false)}/>}
  </>;
}
