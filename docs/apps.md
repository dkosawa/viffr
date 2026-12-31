# Apps

An **app** opens desktop windows. Viffr has nine: Terminal, File browser, Text
editor, Markdown editor, Hex viewer, Note editor, Viff editor, Git graph and Web
apps. **Settings → Apps** lists them all; choose one to open its page.

The sidebar and dashboard cards list each app's items in one of two ways, chosen
on the app's page:

- **Flat** — each item is its own row. The default for most apps.
- **Grouped** — the app's items share one heading, named after the app. The
  default for the text, Markdown, hex and note editors.

Terminal windows use **Minimize** to keep their processes running and **×** to
terminate and remove them immediately, without a confirmation dialog. Dashboard terminal previews use the same controls;
minimizing a preview returns to the dashboard. Other apps retain their normal
close-view behavior.

Lists merge saved windows with resources the app exposes (including terminals
without open windows), deduplicated by resource ID. In a workspace, a group
appears while at least one of its items is minimized or has no window, and
disappears when all of them are open on the desktop. Its size and position are
kept. Dashboard cards show every item. Clicking any app item opens
its window over the dashboard; only the workspace header enters the workspace.
Previews use the app's registered content, services, icon and close behavior.
Windows opened from a preview (for example, a file from the file browser) stay
over the dashboard, and preview geometry never changes the saved workspace layout.

Adjacent windows share draggable dividers. Drag the middle edge to resize both
sides; stacked neighbors along that edge move together. This works for snapped
halves and aligned floating grids, horizontally or vertically. Focus a divider
and use the arrow keys (Shift for larger steps), or press Escape to cancel a drag.
Left/right snap proportions are saved with the workspace layout and adapt to
desktop width changes while retaining each window's original floating size.

Groups and individual items can be rearranged using their move grip.
Drag a grip to another position, or focus it and use Up/Down (Home
and End move to the ends). Drag a section's bottom bar to change its height;
Up/Down also resize it, and double-click or Enter restores automatic height.
Overflowing content scrolls within the section while its header stays visible.
Order and preferred heights are saved on the owning host for that workspace,
including hidden groups, and are restored in other browsers. A smaller viewport
temporarily caps displayed heights without replacing the saved preference.
App settings and workspace sidebar edits each use revision checks, so a stale client cannot
overwrite a newer arrangement. Failed saves show an error and reload host settings.

| Path | Purpose |
| --- | --- |
| `apps/web/src/apps/types.ts` | The app contract, `AppPlugin`, and `AppStatus` |
| `apps/web/src/apps/registry.ts` | The built-in apps, in settings order |
| `apps/web/src/apps/rules.ts` | Resolves on/off, grouping and file associations (no React, unit tested) |
| `apps/web/src/apps/services.ts`, `useAppServices.tsx` | `WorkspaceContext`, and the services apps share |
| `apps/web/src/apps/useAppSettings.ts` | The shared app settings from this computer's host |
| `apps/web/src/apps/AppsSettings.tsx` | **Settings → Apps**: the list and each app's page |
| `apps/web/src/workspaces/AppGroupSection.tsx`, `StandaloneAppItems.tsx` | Grouped and flat sidebar items |
| `apps/web/src/workspaces/useSidebarSettings.ts` | Each workspace's saved sidebar order and heights |
| `apps/web/src/workspaces/taskbar.tsx` | Open, front and minimized state, and status lines |
| `packages/apps/index.ts` | App settings format, validation and associations, shared with the host |
| `apps/host/app-settings.ts` | Host storage in `app-settings.json`, served at `/api/app-settings` |

## Shared services

Apps that need the same live workspace data share a service provider, created
with `defineServices({ id, useServices })` and named in the app's `uses`.
`defineApp` checks the app's components against its type. Services run while an
app that uses them is on. Return the same object while nothing changed (for
example with `useMemo`): each new object re-renders the desktop.

| Provider | Services | Used by |
| --- | --- | --- |
| `terminalServices` | `Sessions`: terminals, refresh, errors | Terminal |
| `fileServices` | `Files`: library, browse, open, new, save as, unsaved documents, notes, web apps | File browser, the editors, Note editor, Web apps |
| `repoServices` | `Repos`: linked repositories | Git graph |

For each window, an app gives `describe` (title, detail and icon kind) and,
optionally, `status`: a short live line such as "Working", "Needs input" or
"Unsaved changes", with a `tone` that colors it. The sidebar shows it under the
item. `status` is recomputed whenever the services change, so derive it from them.

## Settings

An app's page is the same in dashboard and workspace settings. These choices apply
to every workspace on the dashboard, remote ones included, and are kept by this
computer's host:

- **On** — an app that is off isn't offered in "Open with", and its
  windows are hidden. They keep their saved positions and return when it is
  turned on. The application launcher still lists it with an explanation.
- **Flat** or **Grouped** — how the sidebar and dashboard cards list its items.
- **File types** — for apps that open files: extensions associated with the app.
  An extension belongs to one app, so adding it moves it. Associations win over
  the apps' built-in rules, and the longest matching extension wins
  (`.tar.gz` over `.gz`). Extensions compare without case on every platform.

Terminal's page also has **Terminal buttons**, which chooses the optional buttons
on open terminals: separately for AI sessions and plain terminals, on every
device. All of them show by default except **Commit & push**, which sends "Commit
and push" to the AI session when its prompt is empty. **Press Enter after** sets whether
Dictate, inserted file paths and Commit & push are also sent: only Commit & push
does so by default. In AI sessions Enter is withheld, with a warning, unless the
text is in a recognized prompt; a plain terminal has no prompt to check. Only choices that differ
from a default are stored (as `buttons`). **Auto-approve** still appears while it is on, and Chat always
keeps **Send**. Temporary actions such as **Take control** always show.

Hold any button (or right-click it) to move buttons within their
bar by dragging, or with the left and right arrow keys. Each move is saved as
`order`, separately for the Terminal view, Chat and plain terminals; **Reset**
restores the built-in order.

An app can add its own options to its page: Terminal has [terminal
types](terminal-types.md), and Git graph has history options kept by each
workspace. [Special agents](special-agents.md) have their own section.

Older versions grouped apps in AppHubs. Their settings are still read, and kept
for older clients, but no longer affect the sidebar.

On/off is presentation, not access control. The host APIs behind apps
stay available, and AI clients using the Viffr MCP server are unaffected.

Settings use revision checks: a save based on stale settings fails with a
conflict and the tab reloads the latest values. A host that predates app
settings answers 404; the UI then uses built-in settings and asks for a restart.
Hosts keep settings for app IDs they don't know, so newer clients don't lose
choices made by others.

## Files and associations

Apps that open files set `opensFiles: true` and have a file handler with the same
ID in `apps/web/src/extensions/index.ts` (see [extensions](extensions.md)), which
provides the viewer and the built-in matching rules. Host file windows keep their
`host-file:<path>` resource IDs; the app that owns one is decided by the rules
for the file name (`AppRules.fileApp`). Clicking a file in the file browser
opens it in that app, and "Open with" in the window can still switch to another
app's viewer. An associated app is offered even when its own rules don't name
the extension, as long as it handles that kind of content (text or binary).
Untitled documents belong to the app that created them.

Launching Hex viewer asks for a file and saves an explicit `app-file:hex:<path>`
window. This preserves the selected app on reload without changing extension
associations or the ordinary `host-file:` window for that file.

## Application launcher

**Launch app** stays at the bottom of the workspace sidebar while resources
scroll above it, or at the desktop's bottom left when the sidebar is collapsed.
It lists every registered app, with search and keyboard access.
Disabled apps remain discoverable with a reason; settings are not changed
implicitly.

Item history lives inside the launcher, above the app list. The sidebar footer
contains only the Launch app button. **Frequently opened** lists reopenable saved
files, notes, viffs and `.vapp` apps, ranked by use. Terminals, repository views,
file browsers and unsaved documents are excluded, including older shortcuts
already stored in browser history. Search matches item names, paths and app
names. Selecting a history entry restores its existing window or reopens that
exact resource. Files keep explicit viewer choices (such as Hex) and otherwise
follow current file associations.

Frequently opened items appear first. Workspace apps that are already shown there
are omitted from the discovery list below, so each app appears only once. Other
workspace apps remain discoverable before their first use.

Item counts are separate for each host/workspace and saved in this browser's local
storage (`viffr.item-launches.v1:<host/workspace key>`). The latest 100 distinct items
are retained; frequency wins, followed by recency, then alphabetical order. App
counts (`viffr.app-launches.v1`) still sort the app list across workspaces. Earlier
app-only counts cannot reconstruct which files were opened; items accumulate as
they are opened or saved from now on.

Opening a resource counts, including from launch history; automatic layout
restoration, sidebar minimize/restore, and canceled or failed launches do not.
Untitled documents are excluded until saved to a file. Removed files or unavailable
resources report errors when reopened; the × beside an item removes only its
shortcut. Storage failures leave launching available and report that usage cannot
be saved. History is not synced to other browsers or machines.

## Adding an app

1. Create `<feature>/<name>-app.tsx` and export an app built with `defineApp`.
   Give it a stable lowercase ID (`a-z`, digits and `-`, up to 64 characters),
   a title, a one-sentence description and an icon. Set `grouped` to group its
   items by default, `uses` for shared services, and `Settings` for extra options
   on its settings page.
2. Add it to `apps/web/src/apps/registry.ts`.
3. Implement `windows`:
   - `owns(resourceId, rules)` — resource IDs are saved in layouts. Use a prefix
     of your own (`note:`, `terminal:`) and keep the format stable.
   - `describe` and `status` — they must work while `services` is undefined.
     Keep them and ID parsing in a plain `.ts` module, such as
     `notes/note-windows.ts`, so unit tests can use them without React.
   - `Content`, `initialSize`, and `beforeClose` (return false to keep a window
     open; by default the desktop asks about unsaved documents).
4. Provide `launch(context, services)` for a direct action, or `LaunchDialog`
   receiving `{ context, services, onClose }` when setup is needed. The shared
   launcher handles discovery; call `context.open` only when ready to open the
   window so usage records actual launches.
5. For persistent items, implement `windows.history.accepts(resourceId)` and
   `windows.history.reopen(resourceId, context, services)`. Accept only IDs that
   survive closing a window; validate availability before calling `context.open`.
   The launcher uses `windows.describe` for current names, icons and details.

Windows can be minimized. A minimized window stays mounted but hidden, so its
content keeps unsaved state; a terminal view releases input control as it does
in a hidden workspace. The layout stores `minimized: true`, which older clients
ignore. Opening a resource restores its window.

Sidebar entries use depth to distinguish window state. Items with no visible window (minimized or windowless) appear as solid raised
cards; only visible desktop windows appear as recessed slots with subdued titles.
The same treatment applies to flat and grouped items.
Click actions and precise state remain available in tooltips and accessible labels;
there are no extra visible state/action words. Terminal activity remains separate
and readable regardless of window state.

`context` lets apps open resources, close or update windows, and open settings
(`openSettings('app:<id>')` opens an app's page). `ready` indicates that layout and
desktop size are available. `initialLocation` carries a dashboard request to
browse a path. Host operations belong behind validated routes and the host
mutation queue. Apps can expose `DashboardStatus` for card-header activity.

## Tests

`tests/apps.test.ts` covers app settings, associations, the rules and host
storage. `tests/workspace-tools.test.ts` covers sidebar order and heights, and
`tests/integration/workspace-state.test.ts` their host storage. Unit-test each
app's resource ID parsing, `describe` and `status` (see `tests/open-items.test.ts`).
