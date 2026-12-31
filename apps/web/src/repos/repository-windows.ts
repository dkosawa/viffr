import { parseRepositoryWindowId, repositoryTools } from '../../../../packages/repositories/index.ts';
import type { DescribedItem } from '../workspaces/open-items.ts';

export function describeRepositoryWindow(resourceId: string, repositories: readonly { id: string; name: string; path: string }[]): DescribedItem {
  const window = parseRepositoryWindowId(resourceId);
  const repo = repositories.find(item => item.id === window?.repoId);
  const tool = repositoryTools.find(item => item.id === window?.toolId)?.title ?? 'Tool';
  return { kind: 'repository', title: `${repo?.name ?? 'Repository'} · ${tool}`, detail: repo?.path ?? 'Repository unavailable' };
}
