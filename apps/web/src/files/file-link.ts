import { workspaceScope } from '../../../../packages/connections/index.ts';

// A private link identifies a workspace file, never an arbitrary absolute host path.
// The fragment stays in the browser. The host resolves relative paths inside the workspace.
export function linkedFile(url: URL) {
  const workspaceId = url.searchParams.get('file');
  if (!workspaceId) return;
  try {
    workspaceScope(workspaceId);
    const path = decodeURIComponent(url.hash.slice(1));
    if (path.length > 1000 || /[\\:\x00-\x1f\x7f]/.test(path) ||
        path.split('/').some(part => !part || part === '.' || part === '..')) return;
    return { workspaceId, path };
  } catch { return; }
}

export function privateFileLink(workspaceId: string, relativePath: string) {
  return '/?file=' + encodeURIComponent(workspaceId) + '#' + relativePath.split('/').map(encodeURIComponent).join('/');
}
