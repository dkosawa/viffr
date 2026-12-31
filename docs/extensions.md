# Extension points

A file handler gives an app its viewer; to add the app itself, see [apps](apps.md).

## Adding a repository tool

Repository tools are trusted build-time modules with stable IDs. Start with
`apps/web/src/repos/GitHistoryTool.tsx`; tools are separate from file viewers.

1. Add a definition in `packages/repositories/index.ts`: ID, title, description,
   and typed option schema. Tools initially default to enabled; change
   `defaultTools()` if another policy is needed. Boolean and enumerated numeric
   options are supported initially. Extend the validator and tests when adding
   another option type. IDs are stored in settings and window layouts; do not
   rename them without migration.
2. Implement a React component receiving `RepositoryToolProps` (host/workspace
   IDs, repository link, validated settings and a settings-opening callback).
   Register its lazy loader in `apps/web/src/repos/tools.ts`. Duplicate IDs and
   registrations without a shared definition are rejected.
3. Add any host operations behind explicit services/routes in `apps/host/repos`.
   Validate workspace membership, tool enablement and request arguments on the
   host. The current `repo()` gate is specific to Git graph; a new tool must
   have its own enablement check or refactor that gate to accept its tool ID.
   Serialize metadata mutations with the host mutation/deletion queue; keep
   long read-only work outside that queue. Put process execution in the
   platform layer, using fixed commands and argument arrays.
4. Test pure behavior and settings with unit tests, and Git behavior with
   temporary repositories in integration tests. Cover empty repos, merge
   parents, renames, arbitrary path characters, missing objects, cancellation,
   pagination and bounds as applicable. Document permissions and any writes.

The sidebar and settings form derive from the shared tool definitions. New
views automatically use the desktop's floating/snap/layout behavior. The
registry does not run loaders while listing tools. Tool settings persist per
workspace with revision checks; unknown stored IDs/options are rejected rather
than silently discarded, so removing a tool requires a metadata migration.
No runtime download, arbitrary shell-command configuration, or plugin sandbox
is provided. Do not treat configuration as executable code.

## Adding a settings section

`apps/web/src/settings/SettingsDialog.tsx` accepts `SettingsSection` entries
with an ID, title and content. An app's own options go in its `Settings` part,
shown on its page under **Apps** (see [apps](apps.md)). Sections shared by dashboard
and workspace settings are in `WorkspaceSettingsDialog.tsx`; the rest of the
dashboard's are composed in `App.tsx`. Each section owns validation, its persistence adapter, save controls
and error reporting. Repository tools demonstrate a
schema-driven form with host-backed revision checks. Never silently overwrite
a newer configuration or convert malformed persisted data to defaults.

## Adding a file viewer

Start with `apps/web/src/extensions/HexViewer.tsx` and its registration in `extensions/index.ts`. It is a read-only example supporting text and binary content through the same file-access contract.

1. Implement a React component receiving `ViewerProps` (file metadata, a `FileAccess` service, an optional shared text `DocumentSession`, and a view-state key).
2. Register a unique ID, title, matching rules, priority, capabilities, and lazy loader. An editor that can start a blank document also sets `creates: { title, name, mime }`; it then appears under New in the Files section and in editors' New menus. Editors receive optional `actions` (New, Open, Save as, and whether the document is untitled) in `ViewerProps`; honor `actions.untitled` by routing Save to `actions.saveAs`.
3. Add behavioral tests for matching and any independent parsing logic.
4. Check read-only files, cancellation, disposal, failed reads, and revision conflicts.
5. Document any dependencies, licenses, size limits, and executable-content behavior.

Any matching rule qualifies; all fields within one rule must match. `{}` is an explicit catch-all. Higher priority wins, then ID sorts ties; a compatible user preference takes precedence. The registry does not load code while selecting candidates. Extensions may not override another registered ID.

Viewer selection is separate from permissions. A handler advertising editing does not grant access to a read-only file. Saves must pass the revision originally read. Built-in viewers show conflicts rather than silently overwriting newer data.

The current FileAccess contract reads whole small files. The host adapter now supports real files up to 2 MiB, with a content hash for revision checks and access governed by the host OS user’s permissions. Bookmarks are per-workspace shortcuts, not access grants. Both demo and host adapters feed the same viewer registry. `FileAccess.persistence` identifies memory versus disk storage for status messages. Before supporting real large binaries, add a versioned byte-range read/write capability with resource limits and contract tests. The current hex viewer displays only the first 64 KiB but still reads the entire file; it is not a large-file implementation.

Build-time viewer modules are trusted application code, not sandboxed plugins. Arbitrary downloaded extensions are out of scope. File actions, provider adapters, and MCP-backed services will get separate interfaces rather than being forced through the viewer registry.

File-browser responsibilities are separated: `packages/files` owns shared contracts and pure rules; `apps/host/files/library.ts` persists per-workspace preferences/history/bookmarks; `service.ts` owns authorization and disk operations; `routes.ts` maps HTTP actions. `apps/web/src/files` contains the host adapter, browser, item views, dialogs, sidebar, and dashboard integration. New viewers receive only `FileAccess`; they should not call filesystem routes directly. All host file requests run in the host mutation queue shared with workspace deletion, so queued file work cannot recreate a deleted workspace.

## Text document lifecycle

`packages/documents` is the pure, UI-independent document controller. It depends only on `contracts` and accepts a storage adapter; tests use memory adapters to exercise save races, stale reads, external edits, recovery and failures. `FilePanel` owns a session across viewer switches; text contributions use `useDocument` instead of opening independent mutable buffers. A text viewer must never write without the session's expected revision or silently accept a conflicting revision.

`extensions/documents.ts` connects sessions to React, local browser draft storage, polling, and navigation guards. `MonacoSurface` owns/disposes Monaco instances and models, persists view position, routes changes to the session, and updates editor contents on external reload. `monaco.ts` owns workers and the theme. `TextEditor` composes the toolbar, conflict comparison, and optional Markdown preview. `DiffView` is read-only; accepting a side is a document operation, not an implicit file write. New binary/image viewers can continue to use `FileAccess` without a text session.

Recovery is per workspace/path in localStorage. It preserves a stale tab's draft rather than replacing a different stored value; localStorage is not transactional across truly simultaneous writers. The browser reports recovery failures, offers Download edits, and warns before leaving an unprotected dirty view. Future host-backed draft journals must replace this adapter and add cross-device version/ownership arbitration. Monaco undo stacks and language-service graphs are not durable state. A five-second visible-page poll reads whole files within the existing 2 MiB cap; a host file watcher/version endpoint should replace this for larger-scale monitoring.
