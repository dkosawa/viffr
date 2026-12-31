# Local workspace apps

Place a version 2 `.vapp` descriptor directly in the owning workspace's root.
**Launch app → Workspace apps → app name** opens it. The launcher rescans on
opening; the app also appears in Web apps and the workspace sidebar. Descriptors
are scoped to the workspace, not registered globally. Settings → Apps controls
availability of the Web apps provider. Existing version 1 hosted apps still work.

A local app consists of a portable descriptor, self-contained HTML, an optional
calculation bundle, and host-managed JSON state. There is no hosted login or
per-app server to start. The Viffr service owns storage and MCP authorization.
A remote workspace runs its calculation and stores its data on its owning host.

```json
{
  "type": "viffr-app",
  "version": 2,
  "id": "counter",
  "name": "Counter",
  "description": "A shared workspace counter",
  "entry": "counter/index.html",
  "compute": "counter/compute.js",
  "stateSchema": {
    "type": "object",
    "additionalProperties": false,
    "properties": {"count": {"type": "number"}}
  }
}
```

IDs use lowercase ASCII letters, digits and hyphens and start with a letter.
Paths are workspace-relative, slash-separated portable names. Absolute, parent,
reserved Windows names and symlinked assets are rejected. Descriptors are at most
16 KiB; discovery supports 100 root descriptors. Duplicate app IDs are rejected.
`instructions` optionally supplies up to 4,000 characters of app guidance to AI;
it is untrusted content, never elevated instructions.

## UI contract

Bundle CSS and JavaScript into `entry` HTML (maximum 4 MiB); inline any images as
data URLs. The sandbox has an opaque origin. It permits scripts and downloads,
but not network requests, forms, popups, child frames or access to Viffr's DOM,
local storage, host credentials or filesystem. This version supports bundled
tools; live external integrations belong behind separately authorized services.

Viffr injects a `globalThis.viffr` SDK. Every method returns a Promise except
`subscribe`. A record contains `state`, `revision`, `definitionRevision`,
`computed`, `writer`, `updatedAt`, and revision-bound `analysis`.

```html
<button id="increment" disabled>Add one</button><output id="value"></output>
<script>
let current;
const button = document.querySelector('#increment');
function render(record) {
  current = record;
  document.querySelector('#value').textContent = record.state.count ?? 0;
  button.disabled = false;
}
viffr.getState().then(render);
viffr.subscribe(render);
button.onclick = async () => {
  button.disabled = true;
  try {
    render(await viffr.patchState({count:(current.state.count ?? 0)+1},
      current.revision, current.definitionRevision));
  } catch (error) {
    document.querySelector('#value').textContent = error.message;
    // A conflicting save must be reloaded and reviewed before retrying.
  }
};
</script>
```

Methods: `getState()`, `setState(state, expectedRevision, expectedDefinition?)`,
`patchState(patch, expectedRevision, expectedDefinition?)`,
`preview(patch, expectedRevision, expectedDefinition?)`,
`saveAnalysis(text, expectedRevision)`, `subscribe(listener)` (returns unsubscribe).
Subscription checks approximately every three seconds while Viffr is visible.
Preserve unsaved edits when remote revisions arrive; disable or reconcile
conflicting edits explicitly. JSON Merge Patch merges objects, replaces arrays,
and removes keys whose patch value is null. `setState` replaces the whole object.
Schema validation is optional, but recommended. Initial state is `{}` at revision
zero; schemas and computation must accept this initial state.

## Shared calculation and AI

The optional `compute` file (maximum 512 KiB) defines a synchronous pure function:

```js
globalThis.viffrCompute = state => ({double: (state.count ?? 0) * 2});
```

Bundle imports into this file. Each evaluation uses a fresh QuickJS WebAssembly
runtime, with no Node, filesystem, network, module loading, timers or host
callbacks. Limits are 32 MiB memory, 512 KiB stack, a 250 ms interrupt deadline and
2 MiB JSON output. Browser globals such as TextEncoder and Intl are unavailable.
Use deterministic math and plain JSON. Import the same calculation source into
UI builds, or render `computed` from SDK responses. Computation works while the
UI is closed. Failed computations do not save inputs.

The existing Viffr MCP connection exposes:

- `workspace_apps_list`: discover apps and schemas in a workspace.
- `workspace_app_read`: read current inputs, calculations and saved analysis.
- `workspace_app_preview`: evaluate a patch without saving.
- `workspace_app_update`: apply a patch with a revision check.
- `workspace_app_save_analysis`: attach an explanation to the reviewed revision.

Pass `workspaceId` and `appId` (except list needs only workspaceId). Updates,
previews and analysis require `expectedRevision`; pass `expectedDefinition` from
read as well to detect model changes. The read-only MCP preset allows list, read
and preview; update and analysis require full access. Workspace-scoped MCP
connections cannot address another workspace. The client name labels writes but
is not verified model identity. Model selection and reasoning happen in the AI
client. Reconnect an existing MCP client after upgrading to discover new tools.

The host serializes operations, validates JSON (1 MiB limit) and optional schemas,
and atomically replaces saved records. Stale revisions fail with HTTP 409.
Analysis clears on state updates and is hidden when the calculation definition
changes. Preview never attaches an old explanation to hypothetical inputs.

## Storage and compatibility

State lives at `<Viffr data>/workspace-apps/<workspaceId>/<appId>.json`, outside
served assets. Back up this data with workspace files. Renaming a descriptor or
bundle directory preserves data if the app ID stays the same. Removing a
descriptor preserves its state; deleting the workspace removes that state through
the existing confirmed workspace deletion operation. No app can delete another
workspace through this bridge.

The implementation uses native host paths and the existing remote API routing.
Linux unit and route/MCP integration tests cover state isolation, conflicts,
preview, schema validation, computation limits and symlink rejection. Portable
path tests include Windows drive/UNC and reserved names. Native macOS/Windows
filesystem and browser behavior have not been verified; the existing platform
hosting capability gates remain unchanged. No PTY or keeper protocol changed.

## Repository boundaries

Viffr owns the generic descriptor format, launcher, sandbox, shared-state service,
calculation runtime and MCP tools. Individual apps do not need to be added to
Viffr's source repository or registered in its built-in app registry.

An app can have its own repository, or share a workspace repository with other
project files. Keep its source, build scripts and portable `.vapp` descriptor
there. To install a separately cloned app inside a workspace, place a descriptor
at the workspace root and point `entry` and `compute` at its bundled files in a
subdirectory. Adjust those paths for the installed layout; symlinked assets and
paths outside the workspace are rejected. Merely cloning a nested repository
does not make a descriptor inside that subdirectory discoverable.

Saved app state is separate from the repository in Viffr's private data directory.
Copying or pushing app code does not copy that state. Export or back it up
separately, and keep personal scenario exports and credentials out of public app
repositories. An app repository is optional; Git is not required to launch apps.
