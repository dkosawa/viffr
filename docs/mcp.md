# Viffr MCP

Viffr provides one stdio MCP server, named `viffr`, for workspaces, terminals,
window layouts, special agents, [debates](debates.md), notes and viffs. It uses the same authenticated host API, services,
runtime identities and persisted data as the UI. Domain tool implementations
remain separate modules behind one connection and transport.

## Connect a client

Open **Settings → MCP** on the dashboard or in a workspace, copy the
configuration into an MCP client on the same machine as the host, and reconnect
that client. Restart an older application host to expose the configuration
panel; detached terminals keep their existing runtimes. The bridge itself can
use the existing terminal/layout APIs without replacing a keeper.

For a managed installation, the configuration uses the stable installed command:

```json
{
  "mcpServers": {
    "viffr": {
      "command": "/your/home/.local/bin/viffr",
      "args": ["mcp"]
    }
  }
}
```

Settings supplies your actual stable command path. Using an absolute launcher
path also works for desktop clients that do not inherit your shell's PATH.
`viffr mcp` rereads the registered service configuration on each connection,
selects the current checkout or release, and supplies its data directory and
host port. It uses the Node runtime maintained by the installed launcher.
Switching releases or changing service data/ports does not require editing the
MCP client configuration. Existing connections retain the source they loaded;
reconnect them after a switch.

Run `npm run service -- install` from an updated development checkout to upgrade
an older installed launcher. Release setup installs it too. Reinstall the
launcher when replacing or moving its Node executable; clients retain the same
launcher path. The command only starts the MCP bridge, never the host, service
manager, or terminals. Keep Viffr running. Errors go to stderr, leaving stdout
for MCP protocol messages.

**Settings → MCP** lists every tool with a short description, filtered by the
chosen access. Those descriptions live in `packages/mcp/index.ts`; a test
requires an entry there for each tool.

Presets and workspace scope can be specified as arguments:
`viffr mcp --access read-only --workspace WORKSPACE_ID`.
The source CLI also supports `node scripts/viffr.ts mcp --config /path/service.json`
for explicit configurations. Command flags take precedence over inherited MCP
access/scope environment settings; the selected service config always supplies
the data directory and port.

For a manually started host, or a launcher that has not been upgraded, Settings
falls back to the actual Node executable and absolute `apps/host/mcp/stdio.ts`
path with `WORKSPACE_DATA_DIR` and `WORKSPACE_HOST_PORT`. This avoids directing a
custom host to another managed instance. That fallback must be regenerated if
its paths move. `npm run mcp` is also available for source-checkout use.
The bridge reads `host.token` privately; no token belongs in client configuration.

Replace previous `viffr-terminals` and `workspace-notes` registrations with
`viffr`. There are no legacy server aliases, separate Notes entry point, or old
configuration endpoints. Existing terminal processes and note files are unchanged.

Access is host-wide by default, including notes, terminal input and process cleanup.
`WORKSPACE_MCP_ACCESS` selects a preset:

- `full` (default): all tools.
- `read-only`: discovery, terminal/output reads, layout reads, note reads/search, viff reads and debate progress.
- `notes`: the eight note tools, plus workspace and connection discovery.
- `viffs`: the nine [viff](viffs.md) tools, plus workspace and connection discovery.

Presets filter tool discovery and are enforced again during dispatch. An unknown
preset fails startup. Settings provides the same choices and an optional
**Limit to this workspace** checkbox.
An optional `WORKSPACE_MCP_WORKSPACE_ID` restricts discovery and operations to
one workspace and disables remote access. A workspace argument cannot override
that scope. Native host availability and cleanup capabilities still apply.

`connections_list` discovers configured remote connections. Each operation can
explicitly select `target: { connectionId, hostId }` to use an already connected
machine through Viffr's existing identity-checked gateway. Disconnected targets
fail; the bridge never silently redirects a command to another machine.

## Tools

| Tool | Purpose |
| --- | --- |
| `workspaces_list` | Discover workspace IDs and current card theme revisions on the selected host |
| `workspace_create` | Create a workspace with optional terminals and return its ID |
| `workspace_theme_set` | Set, replace or remove a dashboard card image theme |
| `special_agents_list` | Read the host’s agent presets and library revision |
| `special_agent_create` | Create one preset with a name, icon, description and prompt |
| `special_agent_update` | Update one preset while preserving other agents |
| `terminal_types_list` | Discover built-in/custom types, arguments and availability |
| `terminals_list` | Read terminal IDs, runtime IDs, state and window layouts; omit workspaceId for all workspaces |
| `terminal_create` | Start a configured type, visible, minimized, or without a view |
| `terminal_auto_approval_set` | Set, turn off or extend auto-approval for a specific terminal runtime |
| `terminal_read` | Read a plain-text screen/scrollback or incremental ANSI output |
| `terminal_write` | Send exact text/control characters, optionally followed by a separate Enter |
| `terminal_resize` | Resize the PTY in character columns/rows |
| `terminal_rename` | Rename with an expected-name concurrency check |
| `terminal_stop` | Stop the process while retaining its terminal record/output |
| `terminal_kill` | Remove the terminal and perform verified process-tree cleanup |
| `terminal_windows_list` | Read the saved layout and revision |
| `terminal_windows_set` | Move, resize, minimize, restore, or close selected terminal views |
| `terminal_grid_create` | Create a set of terminals and place them in one grid layout commit |
| `terminal_grid_arrange` | Arrange existing terminals in a grid |
| `connections_list` | Discover remote targets without connecting them |
| `debate_agents_list` | List the agents that can debate, special agents and round limits |
| `debate_start` | Start a debate, optionally with `independentOpenings` or a completed `previousDebateId` from the same workspace |
| `debate_wait` | Wait for public turns and the next action. Pass the returned turnsDone as seen, even while it stays zero during independent openings |
| `debate_reply` | Give the calling session's own argument |
| `debate_finish` | Record the final result and show the returned viffLink to the user |
| `debate_stop` | Stop a debate early |
| `debates_list` | List recent debates |

The same connection also includes `notes_list`, `notes_search`, `notes_read`,
`notes_create`, `notes_append`, `notes_update`, `notes_create_snippet` and
`notes_get_snippet`. See [Notes](notes.md#ai-integration) for their semantics.
The nine viff tools (`viffs_list`, `viff_create`, `viff_read`, `viff_entry_create`,
`viff_entry_read`, `viff_entry_describe`, `viff_file_read`, `viff_file_write`,
`viff_file_delete`) are described in [Viffs](viffs.md#ai-access).
Notes accept the same optional remote `target`; snippet IDs resolve within that
selected host, and configured workspace scope is enforced for snippet lookups.

## Start a workspace with terminals

Use `workspace_create` with full, unscoped access. Supply a unique
`operationId`, a name and an optional description. Omit `terminals` for an
empty workspace. For example, the following request starts a Codex terminal
with one hour of auto-approval and a minimized Shell.

```json
{
  "operationId": "start-research-001",
  "name": "Research",
  "terminals": [
    { "name": "Analyst", "typeId": "codex", "autoApproval": "1h" },
    { "name": "Shell", "typeId": "shell", "minimized": true }
  ]
}
```

Choose available types from `terminal_types_list`. Each of up to 64 entries
can specify `specialAgentId`, `bounds`, `minimized` and `visible`. The response
includes `workspaceId`, `workspace` and `terminals`. Each terminal has an `id`
and a `runtimeId`. Use `terminal_create` or `terminal_grid_create` to add more
terminals to an existing workspace. If a launch fails partway through, retry
the identical request with the same operation ID. Check the returned IDs
before starting new work.

## Auto-approval

`terminal_create` and each entry in `workspace_create` or `terminal_grid_create`
accept `autoApproval`. Choose `off` (default), `30m`, `1h`, `6h`, `24h` or
`always`. Enable it only at the user's request. It accepts recognized one-time
confirmations in Codex, Claude Code and Antigravity profiles, using the same
checks as the terminal UI. Shell and Grok CLI profiles cannot enable it. Grok handles its own tool permissions. An older host
must be updated before it can apply an enabled setting at launch.

Retries preserve the original deadline and subsequent manual changes.
To change an existing terminal, call `terminal_auto_approval_set` with
`workspaceId`, `terminalId`, `runtimeId` and one of the same values in `choice`.
To add time, use `choice: "extend"`, `minutes` (30–1440 in steps of 30) and
`expectedUntil` from `terminals_list` → `autoApproval.until` in epoch milliseconds.
A stale deadline fails. Timed presets start a new timer, so check the current
setting after an uncertain response. The tool returns `autoApproval: null`
when switched off.

## A 3×3 grid

First use `workspaces_list` and `terminal_types_list` to obtain the workspace
and type IDs. Call `terminal_grid_create` with the following arguments, replacing
the example workspace ID and choosing bounds that fit the desktop:

```json
{
  "workspaceId": "my-workspace",
  "operationId": "grid-2026-10-21-1",
  "columns": 3,
  "bounds": { "x": 0, "y": 0, "width": 1200, "height": 810 },
  "gap": 8,
  "minimized": false,
  "terminals": [
    { "typeId": "shell", "name": "Shell 1" },
    { "typeId": "shell", "name": "Shell 2" },
    { "typeId": "shell", "name": "Shell 3" },
    { "typeId": "shell", "name": "Shell 4" },
    { "typeId": "shell", "name": "Shell 5" },
    { "typeId": "shell", "name": "Shell 6" },
    { "typeId": "shell", "name": "Shell 7" },
    { "typeId": "shell", "name": "Shell 8" },
    { "typeId": "shell", "name": "Shell 9" }
  ]
}
```

Entries can mix any available terminal types. A grid can contain up to 64
terminals, with cells at least 240×180 pixels. Coordinates are CSS pixels
relative to the workspace desktop (excluding the sidebar/header), independent
of the browser and host operating systems. They are not PTY rows/columns.
The caller supplies the rectangle; a headless bridge cannot know a browser's
current viewport. Opening a view still respects the user's app visibility
settings. Open browser desktops refresh saved layouts every two seconds.

`terminal_windows_set` accepts a `windows` array containing `terminalId`,
optional `bounds`, and optional `minimized`. Set `minimized: false` to restore
a minimized window. `visible: false` closes the view while keeping the terminal
running. Other applications and terminal windows retain their geometry.
Layout writes use revision checks; simultaneous browser edits are not discarded.
On conflict, inspect the current layout and apply a fresh operation deliberately.

## Reading and input

Use `terminalId`, `workspaceId` and `runtimeId` from discovery. Reads release
their temporary input lease immediately. `mode: "screen"` renders ANSI cursor
edits and alternate screens into plain text, defaulting to the last 200 retained
lines (`maxLines` up to 2200). It is a screen projection, not an unlimited
conversation log. `mode: "output"` returns ANSI output after `after`, or a
replacement snapshot when that cursor is no longer retained. Continue from the
returned `sequence`. `waitMs` (up to 10000) waits for a sequence change or process
exit; silence does not establish that an AI turn has completed.

`terminal_write` sends `data` exactly: `"\r"` is Enter, `"\u0003"` is Ctrl+C,
and escape sequences can represent other keys. `submit: true` sends Enter as a
separate write after a short delay, matching the startup-prompt behavior.
Configured terminal startup prompts still run through the normal host service.

Input, resize and stop require the existing input lease. By default these
operations fail without sending input if another client controls the terminal.
When the user explicitly requests a handoff, inspect the terminal for any
partially typed command, then pass `takeControl: true` to `terminal_write`,
`terminal_resize` or `terminal_stop`. The browser keeps showing output.
The bridge holds control through the operation, including a separate Enter,
then releases it so an open view can resume. The saved workspace layout
doesn't change.

Startup prompts, other MCP operations and unrecognized clients cannot be
displaced. Wait for them to finish or minimize the owning view. If control
changed during the request, inspect the latest output before trying again.
Restart an older host and reconnect the bridge to enable handoffs.

Creation, input and layout tools take caller-generated `operationId` values. Keep the
same ID and arguments on retries. Creation uses the host's durable request
records; input uses the keeper's bounded command deduplication, which is not an
unlimited exactly-once guarantee. A lost input acknowledgment is uncertain:
inspect output before deciding what to do, and never blindly resend with a new
ID. Runtime replacement invalidates stale operations.

Grid creation is not a transaction across process launches. All arguments and
type availability are checked first, but launch, storage or layout conflicts
can still cause a partial result. The response retains created terminal IDs and
an error/recovery explanation. Already launched processes keep running. Retry
the identical creation request with its original operation ID, or finish
placement using the returned terminal IDs. No automatic rollback kills work.

## Verification

Portable tests cover unified discovery, preset enforcement, notes/terminal workspace
scope, note schema validation, remote routing, stale runtime
rejection, input ownership, stable input IDs, ANSI screen projection, grid
geometry and layout conflict handling. The Linux native integration fixture
uses an official SDK client over stdio, a temporary host, nine custom-type PTYs
and a second workspace, and creates/reads a note through the same connection. It checks grid creation/retry, input/output, minimize,
restore, resize, stop and ownership-checked cleanup. Native lifecycle coverage
requires a host with verified cleanup; macOS/Windows hosting limitations remain
documented in [platform support](platforms.md). Browser rendering and actual
remote-machine execution require separate acceptance checks.

## Workspace card themes

`workspace_theme_set` sets a subtle image across a workspace dashboard card's
header and body. It requires the `full` access preset, respects workspace scope,
and accepts the same optional remote `target` as the other tools.

Read `workspaces_list` first. Use the workspace's `theme.revision`, or `0` when
there is no theme. Supply the image bytes as a base64 data URL in `src`, for
example `data:image/jpeg;base64,<base64-encoded image bytes>`. PNG, JPEG, WebP and
GIF images under 2 MB are accepted. `opacity` is an integer percentage from 4
to 28, defaulting to 21. No external image URL or host file path is fetched.
An agent with a local image should read and base64-encode it before calling.

```json
{
  "workspaceId": "recipes",
  "revision": 0,
  "src": "data:image/png;base64,<base64-encoded image bytes>",
  "opacity": 21
}
```

Use `src: null` and the current revision to remove the image. A stale revision
fails without overwriting another editor's changes. After an uncertain response,
read the catalog before retrying. Browser dashboards pick up agent changes on
their normal polling cycle. People can right-click a card and choose **Add card
theme…**, or use its **Theme** button, to upload, preview, adjust or remove an image.

## Special agents

Read `special_agents_list` before creating or editing a preset. Call
`special_agent_create` with `revision`, a caller-generated stable `agentId`,
`name`, `description` (empty is allowed), `icon`, and `prompt`.
Icons accept `{ "kind": "glyph", "glyph": "robot" }`, short text or emoji such
as `{ "kind": "text", "text": "📊" }`, or an uploaded image data URL. Prompts
may contain up to 8,000 characters. `special_agent_update` takes the same fields
and requires an existing ID. These tools preserve unrelated presets and reject
stale revisions. After an uncertain response, list the library and inspect that
ID before retrying; do not create a duplicate with a new ID.

Both mutations require full, unscoped access because presets are shared across
all workspaces on the selected host. Read-only connections can list presets;
notes-only and viffs-only connections cannot access the library. Optional
`target` uses the existing pinned remote host identity. Workspace-scoped
connections can read the local shared library but cannot modify it or target
another host.

Agent configurations are runtime data in `<dataDirectory>/special-agents.json`,
not source files. The default `.local/` data directory is Git-ignored. For a
custom data directory, keep it outside the source checkout or explicitly ignore
it in that directory’s repository. Do not add personal prompts to source files.

`terminal_create` and each `workspace_create` or `terminal_grid_create` entry accept an optional
`specialAgentId`. Select an available AI console with `terminal_types_list`;
the host validates eligibility and sends the agent prompt using the same path
as the UI. Creating a preset does not launch it. Reconnect existing MCP clients
to load newly added tools; restarting the host alone does not reload an existing
stdio bridge.
