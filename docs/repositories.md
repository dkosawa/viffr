# Repository tools

In a workspace, use **+ beside Repos** to browse host folders or paste an
absolute path. Select a Git working folder (or a folder inside one) and choose
**Link repository**. Links can point outside the workspace root, including Git
worktrees. Git must be installed on the host service's PATH. Bare repositories
are not supported in this first version.

Each repository occupies one compact row under Repos, named after the origin
remote project (or another fetch remote, then the local folder as fallback).
Repository names match the terminal-name size. A compact second line shows the
branch, clean/changed state, conflicts when detected, and ahead/behind counts
from local tracking data. Status refreshes every 15 seconds while the tab is
visible and when returning to it; failed reads show Status unavailable. Long
lines truncate with full details on hover. Hover the name to see its full path. Right-click the row and select **Git graph**.
Clicking or pressing Enter also opens the menu; Shift+F10 or the Menu key
provides standard keyboard access. Arrow keys navigate, Escape closes.

The menu also provides **Status**, **Remotes**, **Copy path**, **Configure tools**
and **Unlink repository**. Status shows the branch/tracking summary and up to
500 changed entries with index/worktree status columns. Ahead/behind information
uses local tracking refs and does not fetch. Remotes lists configured fetch
and explicit push URLs, with embedded URL credentials and query strings hidden.
Git URL rewrite rules may change the effective destination. These information
views work even when Git graph is disabled; Refresh rereads the repository.

The graph opens in a normal
floating workspace window with the existing resize and snap controls. Select a
commit to see its message, author, parents and changed files; select a file to
open a read-only Monaco diff. Merge commits have a parent selector. Additions,
deletions, renames, file-mode changes and submodule references are represented.
The comparison reads committed Git objects, so unsaved or working-tree edits
do not alter the historical diff. Refresh retrieves new history. Load more
keeps the original branch-tip snapshot to avoid shifting pages when commits
arrive. Tags decorate commits; tag-only histories are not included by default.

The gear in the workspace header opens **Workspace settings**. Under Repository
tools, enable/disable Git graph, choose HEAD-only or all local/remote branches,
set the page size (50/100/200), and choose side-by-side or inline diffs. Save
applies these settings to every linked repository in that workspace. This is
the first settings section; application-wide preferences are not implemented.

Repository links and settings are versioned, revision-checked host records in
`.local/host/repo-state/<workspace-id>.json`. Window geometry and the selected
commit/parent/file are remembered in this browser, scoped to host, workspace,
and repository. They are not yet cross-device preferences. Other clients must
refresh/reopen settings to see host changes; concurrent stale saves are rejected.

**Unlink repository** removes only its workspace link. It never deletes the
repository. Deleting a workspace removes its root and repository metadata;
repositories outside that root are retained. A repository physically inside
the workspace root is still deleted with that root, as the existing workspace
deletion confirmation warns.

Text diffs support UTF-8 blobs up to 2 MiB per side. Binary, non-UTF-8 and larger
blobs display an explanation instead of a text comparison. Git paths must be
UTF-8. Requests have a 15-second Git timeout and an 8 MiB output cap; commits
with more than 10,000 changed files or histories with more than 256 distinct
branch tips produce an error. Disable all-branches history for the latter.
Missing objects in partial/shallow repositories can also prevent comparisons.
This first tool does not stage, commit, fetch, checkout, or modify the worktree.

The graph renderer and tool framework are project code; Monaco is the existing
editor dependency. No new package or third-party graph assets were added.
See [extension instructions](extensions.md) for adding tools and settings.

After updating an already running installation, restart the application host
(`npm run host`) to load the repository API, then refresh the browser. Existing
detached terminal keepers do not need replacement.
