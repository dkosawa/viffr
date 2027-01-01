import { hostPathRelative, type DirectoryListing } from '../../../../packages/files/index.ts';

// Codex may put a host name on a file link while showing only a short label.
// Never follow the authority or submit its absolute path. Only suggest a
// relative path under the workspace root reported by this host.
function workspaceLink(uri: string, listing?: DirectoryListing) {
  if (!listing) return;
  try {
    const url = new URL(uri);
    if (url.protocol !== 'file:' || !url.hostname || url.search || url.hash) return;
    const path = decodeURIComponent(url.pathname).replace(/^\/(?=[a-z]:\/)/i, '');
    const relative = hostPathRelative(listing.path, path) ?? hostPathRelative(listing.root, path);
    if (!relative || /[\\:\x00-\x1f\x7f]/.test(relative) || relative.split('/').some(part => !part || part === '.' || part === '..')) return;
    return relative;
  } catch { return; }
}

export function downloadCandidates(candidates: string[], listing?: DirectoryListing) {
  const session = new Set<string>();
  for (const candidate of candidates) {
    const path = /^file:/i.test(candidate) ? workspaceLink(candidate, listing) : candidate;
    if (path) session.add(path);
  }
  // Keep workspace suggestions separate. They may come from another session.
  // No recursion or symlink traversal. The host still verifies every suggestion.
  const recent = (listing?.entries ?? [])
    .filter(entry => entry.kind === 'file' && !entry.unavailable && !entry.name.startsWith('.') && !session.has(entry.name))
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
    .slice(0, 6).map(entry => entry.name);
  return { session, paths: [...[...session].slice(0, 100 - recent.length), ...recent] };
}
