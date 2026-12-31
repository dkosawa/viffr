import { lazy } from 'react';
import { defineApp } from '../apps/types.ts';
import type { AppProps } from '../apps/types.ts';
import { SectionIcon } from '../workspaces/ResourceSection.tsx';
import { parseRepositoryWindowId } from '../../../../packages/repositories/index.ts';
import { repoServices } from './repo-services.tsx';
import type { Repos } from './repo-services.tsx';
import { describeRepositoryWindow } from './repository-windows.ts';
import { GitGraphSettings } from './RepositoryToolSettings.tsx';
import { GitGraphLauncher } from './GitGraphLauncher.tsx';
const RepositoryToolPanel = lazy(() => import('./RepositoryTools.tsx').then(module => ({ default: module.RepositoryToolPanel })));

function Content({ context, services: { repositories }, resourceId }: AppProps<Repos> & { resourceId: string }) {
  const window = parseRepositoryWindowId(resourceId)!;
  return <RepositoryToolPanel hostId={context.workspace.hostId} workspaceId={context.workspace.id} {...window} library={repositories.library}
    loading={repositories.loading} error={repositories.error} onSettings={() => context.openSettings('app:git-graph')}/>;
}

/** Repository windows keep their `repo-tool:<repo>:<tool>` IDs; this app owns the Git history tool's. */
export const gitGraphApp = defineApp<Repos>({
  id: 'git-graph', title: 'Git graph', Icon: () => <SectionIcon kind="repos"/>, uses: repoServices,
  description: 'Commit history and branches of a linked repository.',
  LaunchDialog: GitGraphLauncher, Settings: GitGraphSettings,
  windows: { owns: resourceId => parseRepositoryWindowId(resourceId)?.toolId === 'git-history',
    describe: (resourceId, repos) => describeRepositoryWindow(resourceId, repos?.repositories.library.repositories ?? []),
    history: {
      accepts: resourceId => parseRepositoryWindowId(resourceId)?.toolId === 'git-history',
      reopen(resourceId, context, { repositories }) {
        const target = parseRepositoryWindowId(resourceId);
        if (repositories.loading || repositories.error) throw new Error('Repositories are not available yet. Try again after the host reconnects.');
        if (!repositories.library.repositories.some(repo => repo.id === target?.repoId)) throw new Error('This repository is no longer linked. You can remove its shortcut.');
        if (!repositories.library.tools['git-history']?.enabled) throw new Error('Git history is off. Turn it on in Settings → Apps → Git graph.');
        context.open(resourceId);
      },
    },
    Content, initialSize: () => ({ width: 980, height: 640 }), beforeClose: () => true },
});
