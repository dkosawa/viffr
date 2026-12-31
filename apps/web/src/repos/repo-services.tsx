import { useEffect, useState } from 'react';
import { defineServices } from '../apps/services.ts';
import type { WorkspaceContext } from '../apps/services.ts';
import { fileApi } from '../files/api.ts';
import { useRepositories } from './useRepositories.ts';

/** Linked repositories, and the workspace folder where linking starts browsing. */
export interface Repos { repositories: ReturnType<typeof useRepositories>; root: string }
function useRepos(context: WorkspaceContext): Repos {
  const repositories = useRepositories(context.workspace.id), [root, setRoot] = useState('');
  // The workspace folder is where linking starts browsing; it doesn't depend on the Files tool being on.
  useEffect(() => {
    let active = true;
    void fileApi.library(context.workspace.id).then(result => { if (active) setRoot(result.root); }, () => {});
    return () => { active = false; };
  }, [context.workspace.id]);
  return { repositories, root };
}
export const repoServices = defineServices<Repos>({ id: 'repos', useServices: useRepos });
