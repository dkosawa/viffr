# Host workspace catalog and window layouts

The host stores dashboard workspace records/order and per-workspace open windows
in `<dataDirectory>/workspace-state.json`. It includes a stable host identity,
format version, catalog revision, independent layout revisions, browser-import
receipts and deleted-workspace tombstones. Window IDs, resource IDs, bounds,
floating restore bounds, snap modes and stacking order survive reconnection
from a different browser or desktop client. Directory allocation remains in the
existing workspace-directory mapping; importing metadata never moves files or
restarts terminals.

The current single-user implementation shares one saved layout per workspace.
Opening a workspace reads its latest host layout. An already-open workspace does
not rearrange itself in response to another browser. Concurrent layout saves use
revision checks: a stale write fails visibly and keeps the local arrangement in
memory. **Load host layout** explicitly discards that arrangement, after the
usual unsaved-editor guard. Dashboard catalog polling refreshes every five
seconds while visible and on window focus. Reordering also checks revisions.

The same file holds each workspace's sidebar order and group heights in `tools`,
each with its own revision. `defaultTools`, modes, views and selected tabs belong
to the AppHubs of older versions; they are kept in storage but no longer used.
Both fields are optional, so older hosts still read the file and preserve them when they
rewrite it. Deleting a workspace removes its entry; entries an older host left
behind for deleted workspaces are dropped when the file is next read.

## Upgrading an existing browser

1. Restart the updated Viffr host, then refresh the original browser at its
   existing URL/profile. The host cannot read another browser's local storage.
2. The app reads and validates the old catalog and its layouts, then sends a
   single import. A success notice reports imported, retained and skipped entries.
3. Import keeps original workspace/resource identities and ordering. Existing
   host records/layouts win if another browser already imported the same IDs.
   New IDs append to the host catalog. Completed or in-progress deletions are
   skipped so an old browser cannot resurrect them.
4. The host commits the catalog, layouts and import receipt together through an
   atomic file replacement. Retries do not repeat the import. Original browser
   keys are left untouched as a backup; a separate browser receipt records success.
5. Other browsers connecting to this host now see the saved workspace catalog
   and can open each workspace with its saved arrangement.

Importing a second browser merges missing IDs; it does not synchronize that
browser's older copy over existing host data. A completely new installation
starts with an empty dashboard. The old implicit Getting started workspace is
imported when its browser layout exists, or when it appears in the saved catalog.
Corrupt legacy data blocks import rather than substituting empty workspaces.
Corrupt host data blocks state changes and remains intact for recovery.

## Save failures and recovery

Layout changes appear immediately. Drag/resize events are coalesced for 150 ms;
saves are serialized and queued changes continue saving after dashboard
navigation. A lost acknowledgment retries the same operation ID and revision.
An offline/error state retains the unsaved arrangement in the tab and exposes
Retry or Load host layout. The dashboard flags failed layout saves. Closing or
refreshing a tab with unsaved layouts triggers the browser's unload warning;
force-closing/crashing the browser can lose changes not acknowledged by the host.
This is not an offline layout synchronization system.

The authenticated workspace API shares the host's mutation queue with workspace
deletion. The runtime deletion journal is authoritative: after a crash between
runtime deletion and metadata cleanup, the next catalog operation reconciles
completed deletions before returning/importing data. Partial deletion stays
visible for retry. No catalog/layout operation stops a terminal.

Back up the configured data directory, including `workspace-state.json` and the
existing directory mapping/runtime metadata. Atomic replacement protects against
partial JSON updates, but this JSON store does not promise power-loss durability
or database-style multi-file transactions. Do not run two hosts against the same
data directory; the existing host ownership lock enforces this.

Editor drafts, cursor/scroll recovery, sidebar width/collapse preferences,
resource section expansion, telemetry visibility, and the current tab's selected
workspace remain browser-local. Saved host window layouts do not migrate drafts
or make them available on other devices. Keep the original browser/profile until
unsaved documents have been saved. Host-stored files, Notes and repository links
continue using their existing storage.

Old releases using browser catalogs do not understand this new file. Switching
back will show that browser's old snapshot, not host changes; do not use an old
release to edit workspace metadata after migration. Retain the host file and
browser backups when diagnosing or reverting an upgrade.

## Validation

Unit tests cover legacy snapshots, corrupt browser data, queued navigation
saves, lost acknowledgments, conflict recovery and failed loads. Host filesystem
and route integration tests cover persisted reloads, multiple clients, import
idempotency, tombstones, corrupt host data, method validation and request bounds.
Native service restart and real-browser migration acceptance are separate checks.

## Dashboard card themes

Each workspace can have an optional `theme` containing an independent revision,
image content hash and opacity (4–28 percent). Older version-1 catalogs remain
valid. Removing an image retains its theme revision to prevent stale edits.
Only this metadata is sent in catalog polling; raster image data URLs are stored
privately under `<dataDirectory>/workspace-themes/<hash>.json` and loaded on
demand through the owning workspace's API. Back up that directory along with
`workspace-state.json` to preserve the images. Replacing, removing or deleting a
theme removes the previous image when no workspace references it; a failed
cleanup may leave an unused file. Images are committed before their metadata.

Card themes are separate from dashboard and desktop backdrops. They span the
card's header and body without changing the workspace's windows or layout.
Remote cards save and load images on their owning host. Disconnected remote
hosts retain theme metadata in their cached catalog; uncached images require a
connection. Saving uses the workspace theme revision, so editing another
workspace's theme never creates an unrelated conflict.
