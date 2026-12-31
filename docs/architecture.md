# Architecture

This describes both what is built and where the design is heading. The browser app, Node host, Rust terminal runtime, MCP server and SSH connections are implemented. SQLite storage, public shares and negotiated multi-protocol upgrades are not; storage is currently private, versioned JSON. See [terminal runtime](terminal-runtime.md) for its upgrade contract.

## Product model

A Host owns Workspaces. Each Workspace has a root directory, one implicit Session, and first-class Notes, Repos, Files, and Shares. The Session groups all normal and AI terminals; users add terminals directly without creating or selecting session groups. Each terminal has its own persistent runtime. Legacy session groups are consolidated by metadata only, preserving terminal/runtime IDs and saved layouts. Windows display resources and do not own their execution.

Workspace IDs are stable and independent of directory names. The host allocates a normalized name-based directory on first terminal launch, persists its assignment, and resolves collisions with numeric suffixes. Existing ID-based directories are retained to avoid disrupting running work. Renaming a display label does not silently move an existing root.

Workspace deletion requires explicit confirmation of the workspace name in the UI and workspace ID in the authenticated host request. The host serializes deletion with creation, records progress, stops the workspace's keeper process trees, then removes its root, runtime files, sessions, and terminal records. A tombstone blocks stale clients from recreating deleted work. Failed operations remain visible for retry; unknown runtime ownership blocks file removal. Host catalog/layout removal follows successful runtime deletion; the durable deletion journal reconciles interruptions between those commits. The Linux prototype uses process identities (PID plus start time), matching keeper command lines, and a cleanup journal; OS-managed process containment remains a production requirement.

Files shows the workspace root tree and a separate recent-files view, including authorized paths outside the root. Repos links existing repositories anywhere permitted on the host. A repository view exposes commits, parent selection for merge comparisons, changed paths, staged/unstaged changes, and Monaco text diffs. Binary, renamed, and deleted files receive explicit handling. Historical revisions are read-only.

The implemented repository slice now provides host-persisted links, a lazy tool
registry, workspace settings, a commit graph, merge-parent comparisons and
Monaco historical diffs. `packages/repositories` owns pure contracts/parsers;
`apps/host/repos` owns metadata and Git services; `apps/host/platform/git.ts`
owns execution; `apps/web/src/repos` owns views. Staged/unstaged tools and Git
write operations remain future work. See [repository usage and limits](repositories.md).

Notes provides rich documents stored as `.vnote` files in the workspace (images included), immutable snippet snapshots, workspace search and a stdio MCP bridge. The editor adapter is separate from the framework-independent document contract, persistence and AI tools; schema round-trip and official SDK protocol tests cover their integration. See [Notes architecture and limits](notes.md). Notes have stable IDs, revisions, and AI-readable interfaces. Highlighted selections produce unique reference IDs retaining note/revision, selected text, surrounding context, and current resolution status. Reference IDs are not bearer credentials. Revision checks prevent concurrent edits from silently overwriting one another. Markdown is a first-class source/preview experience shared with ordinary `.md` files.

The global dashboard shows local and remote workspaces, activity, and attention requests. Selecting an item opens quick interaction; entering a workspace restores the desktop and focuses the same resource. Floating, left/right snapped, maximized, and minimized windows share a durable presentation model. Layouts are scoped to a user/device or named arrangement, with undo and optional AI layout locks.

## Deployment and ownership

- TypeScript/React browser: dashboard, window management, Monaco, xterm.js, file/note views.
- TypeScript/Node application service: resources, permission checks, file/Git services, API, MCP, remote routing, metadata persistence.
- Replaceable workers: provider-specific adapters, headless terminal projections, automation and notifications.
- Small Rust runtime per terminal: PTY/process ownership, input arbitration, versioned IPC, sequence-numbered output journal, child exit status.
- SQLite per host: resource records, revisions, saved layouts/drafts, durable event indexes and processing checkpoints.
- Separate disk artifacts: terminal journals, snapshots, attachments, immutable published share content.
- Restricted public sharing service: token-authorized published content only; no terminal or private application endpoints.

Use one repository and modular services. Separate processes where preserving execution, containing failures, or separating public access requires it. Do not split every domain module into a network service.

Source checkouts use a detached Node keeper until a Rust build is selected; releases include the Rust runtime. The Rust implementation lives in `crates/terminal-runtime`; builds are installed by content hash and selection only affects newly created terminals. OS-specific host policy lives behind `apps/host/platform`, and Rust OS operations behind its platform module. Linux, macOS, and Windows are architectural targets, with per-operation capabilities and explicit limitations. See [platform implementation and validation status](platforms.md). A host platform is independent of the browser platform; replacements must preserve protocol and upgrade guarantees.

## Persistence contract

The implemented catalog/layout store is private, versioned JSON in
`workspace-state.json`, serialized through the host mutation queue and replaced
atomically. `packages/workspace-state` owns migration contracts/validation;
`apps/host/workspaces` owns persistence and routes; browser hooks use that API.
Catalog ordering and per-workspace layouts use independent revisions. Browser
imports retain identities, preserve host records on collision and keep legacy
browser data as a backup. The current single-user implementation shares one
layout per workspace; named/device layouts and host-backed drafts remain future
work. See [migration and failure behavior](workspace-persistence.md).

Closing a panel/browser, changing workspaces, and losing SSH connectivity do not terminate work. Application-service and monitoring-worker restarts leave runtimes alive. OS service/cgroup configuration must preserve this separation. A runtime crash can lose its live process connection; a host reboot loses process memory. Restore durable records honestly and offer provider-supported resume where available, not a claim of arbitrary live recovery.

Each entity has a stable ID; each execution has a new runtime instance ID. Reconnect obtains a terminal snapshot at sequence N, subsequent ordered output, then a live stream without gaps/duplicates. PTY resizes and terminal state must be recorded sufficiently to reproduce supported applications. Snapshots must be validated against alternate screens, modes, cursor state, and partial escape sequences. Only one designated component answers terminal queries; replaying output must not issue duplicate replies or commands.

Readers cannot block PTY draining. Slow clients get bounded buffers and snapshot resynchronization. Storage quotas, journal retention, disk-full behavior, crash durability boundaries, and output throughput targets must be specified before the runtime milestone is accepted.

## AI and command coordination

Support native AI CLIs in PTYs and separate structured integrations. Prefer documented provider events for turn completion, approval requests, and messages. Generic text matching handles chunk boundaries, redraws, ANSI sequences, and echoed input, and reports inferred status explicitly.

All input passes through a per-terminal arbiter. Commands identify their target runtime and carry idempotency IDs. Human typing has explicit control ownership; automation cannot silently interleave keystrokes. Writing text, submitting, sending keys/signals, structured messages, and answering approvals are distinct operations. Lost acknowledgements to arbitrary CLIs produce delivery-uncertain state rather than blind retries. A stopped or replaced runtime invalidates pending input.

Events carry host/workspace/entity/runtime IDs, sequence, type, timestamp, and source. Automation checkpoints and deduplicates actions, restricts loops, and revalidates current state on replay. Process monitoring continues without browsers. Silence is not proof of completion.

## MCP framework

The implemented [Viffr MCP bridge](mcp.md) uses the existing host
APIs for workspace/type discovery, terminal I/O and lifecycle, and persistent
window/grid layouts, plus the Notes service for note/snippet operations. It is host-wide by default, with optional workspace scope
and explicitly selected connected remote targets. Access presets are enforced
at discovery and dispatch. It preserves existing runtime
protocols and input leases. The broader framework below remains the target.

MCP exposes resource discovery; Session and terminal lifecycle; incremental output reads/current screen/bounded waits; input; note creation/reading/editing/reference resolution; file/repo access; windows/geometry; and shares. Use the same services and authorization as the UI. Tool names are resource-based, not branded. Scoped credentials identify actor and workspace; arguments cannot widen permissions. Cross-host requests require explicit grants. Deleting a terminal is separate from stopping it or closing its view; retention rules and destructive behavior must be explicit.

## Remote hosts

Every host executes autonomously and owns its data. A local application service can act as a connection hub over SSH tunnels to other host services. IDs include host context. Cached remote summaries are labeled stale on disconnection. Reconnect catches up through durable cursors. Reject disconnected input in the initial version. Monitoring, interaction, and administration capabilities are separate. Protocol negotiation allows mixed host versions.

## Sharing

Publish immutable snapshots by default; live-file sharing is an explicit later mode. Shares have stable IDs, unguessable access tokens, enabled state, optional expiry, and copyable URLs. Token lookup maps to published content, never arbitrary filesystem paths. Disable/delete prevents future access but cannot revoke already downloaded bytes. Public connectivity or a configured relay is needed; an SSH tunnel alone does not create a public URL. Render potentially active content on a separate origin or offer safe downloads.

## Upgrade model

Install runtime binaries in versioned directories. Existing instances keep their version while newly created instances use the update. Application services maintain a supported protocol compatibility window. Workers checkpoint and replay without duplicate side effects. Persist formats with versions; database migrations use backups and a defined rollback boundary.

If replacement must interrupt work, show affected terminals and alternatives: defer, wait for an explicit safe point, provider-supported resume, or terminate/restart. An idle prompt is not necessarily a lossless checkpoint. Arbitrary process migration is outside initial scope.

## Extensibility and tests

Apps (Terminal, File browser, the editors, Note editor, Viff editor, Git graph, Web apps) open desktop windows, listed flat or grouped by app in the sidebar and on dashboard cards. They are plugins in a registry, with on/off, grouping and file-association settings, and share live data through service providers. See [apps](apps.md). Built-in viewers use the same registry as future contributions. Selection uses metadata and preference; loading is lazy. Modules expose public interfaces and avoid database/UI coupling. Start with trusted build-time extensions; third-party runtime plugins require a separate isolation design.

Test pure behavior with unit tests, adapters with shared contracts, process ownership with actual PTYs and service restarts, remote routing with disconnections, and window workflows in browser tests. Add mixed-version runtime tests before promising nondestructive upgrades. Each feature reports verified behavior and remaining limits.

## Open decisions

The outbound license is Apache-2.0. Remaining decisions: permanent project name; single-user vs shared trust model; Linux-only first release; exact runtime PTY/parser library; multi-device layout policy; journal durability/retention defaults; external-file grants; provider versions and distribution terms. These do not block the initial framework-independent UI and extension scaffold.

## Service execution modes

A standalone launcher selects either a development checkout or a built release
snapshot. The selection has explicit data paths and stable web/API ports. The
selected implementation runs both listeners in one service process, with
independent detached keepers. A host ownership lock prevents cooperating hosts
from opening the same store concurrently. The browser API proxy and origin
validation are shared between Vite development and production asset serving.
Mode selection never implies a data migration or live keeper replacement.
See [service lifecycle and installation](service-modes.md).

## Local dashboard and remote machines

The Electron desktop shell opens the local full service. `apps/host/connections` manages
remote catalogs and a bounded JSON API gateway; `platform/ssh.ts` owns OpenSSH
launch policy. The browser routes workspace requests through its local origin,
using composite remote workspace identities to isolate caches and drafts. Each
remote host checks its pinned identity before serving a forwarded request.

A service-only release runs the same host and loopback API gateway without
loading Vite, serving UI assets or shipping frontend dependencies. Remote data
and PTYs remain owned by that machine. Connection settings and mixed dashboard
order live in the local `connections.json`; per-workspace state stays on its
owning host. See [remote machines](remote-machines.md) for the protocol, SSH
setup, persistence and platform limits.
