import { useEffect, useRef, useState } from 'react';
import type { AppProps } from '../apps/types.ts';
import type { Repos } from './repo-services.tsx';
import { repositoryWindowId } from '../../../../packages/repositories/index.ts';
import { AddRepositoryDialog } from './AddRepositoryDialog.tsx';

export function GitGraphLauncher({ context, services: { repositories, root }, onClose }: AppProps<Repos> & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), [linking, setLinking] = useState(false);
  useEffect(() => { const node = dialog.current; if (!linking) node?.showModal(); return () => node?.close(); }, [linking]);
  const open = (id: string) => { context.open(repositoryWindowId(id, 'git-history')); onClose(); };
  if (linking) return <AddRepositoryDialog workspaceId={context.workspace.id} root={root} onClose={() => setLinking(false)} onLink={async path => {
    const saved = await repositories.update('link', { path });
    const repo = saved.repositories.find(repo => repo.path === path) ?? saved.repositories.find(repo => !repositories.library.repositories.some(old => old.id === repo.id));
    if (repo) open(repo.id);
  }}/>;
  const enabled = repositories.library.tools['git-history']?.enabled;
  return <dialog ref={dialog} className="create-dialog" aria-labelledby="launch-git-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="dialog-heading"><h2 id="launch-git-title">Open Git graph</h2><button type="button" aria-label="Close" onClick={onClose}>×</button></div>
    <p>Choose a repository to explore its history.</p>
    {repositories.loading ? <p>Loading repositories…</p> : repositories.error ? <p role="alert">{repositories.error} <button onClick={() => void repositories.refresh()}>Retry</button></p>
      : !enabled ? <p>Git graph is off for this workspace. <button onClick={() => { onClose(); context.openSettings('app:git-graph'); }}>Git graph settings</button></p>
        : <div className="git-launch-repositories">{repositories.library.repositories.map(repo => <button type="button" key={repo.id} onClick={() => open(repo.id)}><strong>{repo.name}</strong><small>{repo.path}</small></button>)}
          {!repositories.library.repositories.length && <p>No repositories linked yet.</p>}</div>}
    <div className="dialog-buttons"><button type="button" onClick={onClose}>Cancel</button><button type="button" disabled={!root || repositories.loading || !!repositories.error || !enabled} onClick={() => setLinking(true)}>Link a repository…</button></div>
  </dialog>;
}
