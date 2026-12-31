# Independent terminal runtime

Status: preview implementation and packaging are present. Linux ARM64 unit and
native PTY tests pass. The maintainer also verified all 35 host integration
tests and the selected-runtime smoke test outside the sandbox. Extracted-package
and macOS acceptance remain required before publication. The existing Node keeper remains
in the tree as a compatibility fixture; running keepers are never converted.

## Ownership and upgrades

One Rust process owns one terminal's PTY and child process. A workspace's implicit
Session groups these runtimes; minimizing a view, leaving a workspace, disconnecting
SSH or restarting the application service does not own their lifetime.

`npm run runtime:build` tests and builds the executable, copies it into
`bin/runtimes/<sha256>/viffr-runtime`, then atomically selects it in
`runtime-manifest.json`. It never overwrites old binaries, deletes installations,
signals processes, or restarts services. The manifest and generated binaries
are installation artifacts, not source-controlled files.

During development, a checkout without a selected Rust manifest continues using
the existing Node keeper. A present but corrupt/incompatible manifest fails new
launches instead of silently falling back. This transition keeps the installed
development server usable while Rust native verification is pending.

The host verifies the checksum and `--describe` protocol before allocating a
terminal. It records the exact selection in the terminal's existing version-1
configuration and launches that executable detached. Selection is captured once
per creation, so a concurrent build cannot change the executable midway through
creation. Existing runtime configuration, socket and process are untouched.

Host updates continue using protocol 1 for both the original Node keeper and
Rust runtime. An unsupported binary prevents **new** launches; it must not stop
old work. Keep previous source/release directories registered as trusted runtime
roots. Linux runtimes adopt orphaned descendants as child subreapers, keeping them
attached for verified workspace cleanup. Linux deletion recognizes the exact
old Node command line or exact Rust
executable/config tuple, plus PID/start-time identities. Unknown ownership blocks
deletion. There is no automatic pruning of old runtime binaries.

Runtime upgrades affect new terminals. Arbitrary live process migration is not
implemented. A future incompatible protocol requires a parallel client adapter
or an explicit user-assisted restart path; raising a version and reconnecting
blindly is not an upgrade strategy. Rollback is allowed only to a host that can
communicate with every live runtime protocol. Old hosts may lack cleanup support
for newer runtimes and must preserve their files.

## Modules

- `core.rs`: bounded replay, resource validation, UTF-8 decoding, monotonic input
  leases and deduplication. Tests require no operating-system processes.
- `screen.rs`: the replaceable `vt100` screen adapter, bounded scrollback,
  complete escape-sequence framing and terminal-query responses.
- `runtime.rs`: `portable-pty` ownership and serialized control operations.
- `http.rs`: bounded authenticated local HTTP RPC. Four workers, 32 queued
  connections, two-second read/write deadlines, 8 KiB headers and 64 KiB bodies.
  HTTP pipelining and chunked requests are deliberately unsupported.
- `journal.rs`: asynchronous, bounded output history and checkpoint writes.
- `platform.rs`: private files, atomic replacement, PTY descriptor policy.
- `apps/host/platform/runtime.ts`: executable selection and protocol checks.

The browser continues using xterm.js. The Rust projection is responsible for
answering terminal queries even with no browser attached. Provider-specific
activity detection, notifications, automation and MCP remain application
services. They must distinguish inferred screen activity from authoritative
provider events.

## Protocol 1

Configuration contains version, runtime ID, private bearer token, directory,
absolute command, argument array and working directory. The additive `runtime`
field records engine, executable, checksum and protocol. A private `started.json`
marker prevents reusing an identity to launch a second process after a crash.
Binding an existing socket fails; startup never unlinks another runtime's socket.

All requests use the private `control.sock`, bearer authentication, explicit
Content-Length and JSON. The parent directory must be owned by the current user
with no group/other permissions. The socket and runtime files use mode 0600.

| Request | Meaning |
| --- | --- |
| `GET /status` | Runtime identity, engine version, state, exit code, screen tail, output time and storage/read errors |
| `GET /read?client=ID&after=N` | Acquire/renew five-second input lease; return output after N or a snapshot at the returned cursor |
| `GET /events?after=N` | Read output/snapshot without acquiring or renewing input control |
| `POST /write` | Write bounded input, carrying runtime ID, client and command ID |
| `POST /resize` | Resize PTY and projection; invalidate prior output cursors |
| `POST /release` | Release only the caller's lease |
| `POST /stop` | Explicitly stop the owned child; retain the runtime for final inspection |

The runtime instance is the cursor namespace. Output sequence numbers increase
monotonically; resizes invalidate older cursors. Snapshot and sequence are read
under the same state lock. UTF-8 and escape sequences are assembled before
publication, so a snapshot does not omit half a published sequence.

Control operations validate the runtime ID and lease before acting. The most
recent command IDs retain their fingerprint and result, including uncertain
writes, bounded by 2,048 entries or 2 MiB of fingerprints (whichever fills first). This is a bounded acknowledgement-recovery window, **not** an unlimited
exactly-once guarantee. Clients must not automatically retry uncertain writes or
reuse IDs outside that window. Runtime failure always requires inspecting work;
disk records cannot prove that an arbitrary CLI consumed a command.

## Switching input between devices

The application host tracks browser leases acquired on the terminal stream
or through HTTP polling with `view=1`. A waiting reader receives an opaque
`handoff` value for the current browser owner. **Take control** submits that
value, the waiting client's own ID and the expected runtime ID to the
authenticated host. The host serializes the handoff with reads, input and
approval checks. It rejects stale requests, releases only the recorded browser
lease and checks that the keeper grants the new client control. The original
view continues to receive output. The same mechanism supports an explicit
[MCP handoff](mcp.md#reading-and-input).

After an explicit handoff, a phone preview keeps its connection open while
hidden behind the dashboard or another card. It disables input and resizing
until visible again. Losing control or dismissing the preview ends this
behavior. Returning to the card never requests another handoff automatically.

This works with existing keepers. The keeper still checks every command and
the five-second expiry still applies after a disconnect. Input already received
by the terminal remains there. A viewer drops queued keystrokes when it loses
control, and a rejected command is never automatically resent.

After ten seconds without a stream message or an HTTP read response, the
browser reconnects in place. Retries back off to about eight seconds apart.
Returning to a suspended tab or coming back online prompts an immediate check.
**Reconnect now** skips the wait. The new client requests a fresh snapshot
and waits for the keeper to confirm input control. If input was pending when
the connection broke, check the restored screen before choosing **Resume typing**.

## Retention and failure semantics

The live projection retains 2,000 scrollback rows; a snapshot includes at most
512 KiB of serialized history plus its visible normal/alternate screens.
Incremental output retains 512 KiB. A slow reader receives a fresh snapshot when its cursor expires.
Monitoring reads never monopolize input ownership.

Diagnostic output/resize/exit records rotate between two 8 MiB JSONL files.
Checkpoints are queued every two seconds, written atomically and synced to disk.
The disk worker queue is bounded by 256 messages and 4 MiB; full queues or
storage errors set a visible
degraded-history flag while the PTY continues. Diagnostic journal records are
not individually fsynced, and retention is not an archival transcript promise.
The journal does not replay commands or resurrect processes after a reboot.

A browser or host crash does not stop the runtime. A runtime crash, machine
reboot, administrator kill or service-manager group kill can end work. Linux
systemd must retain `KillMode=process`; macOS LaunchAgents retain
`AbandonProcessGroup`. Never restart a runtime automatically with its old ID.

## Acceptance and limits

Local verification on Linux ARM64 (2026-10-16): 17 Rust unit tests and two
explicit native PTY/runtime tests pass; 147 TypeScript unit tests, type checks,
module boundaries and npm license checks pass. Rust formatting and Clippy with
warnings denied also pass. The maintainer ran `CI=1 npm run test:integration`
outside the authoring sandbox: all 35 tests passed with zero skips. This includes
controller exit, mixed Node/Rust service handoff, live work across a full service
stop/start, and verified workspace cleanup. The maintainer also ran
`node scripts/smoke-runtime.mjs .` successfully against the selected source build.

A local package was assembled with the previous web build, its bundled CLI and
Rust binary verified, all 33 native/build dependency notices retained, and
node-pty absent. This is packaging validation, not a release candidate: the fresh
production web build was killed under memory pressure. Full extracted-package,
native macOS, real AI CLI and browser acceptance remain outstanding. The source
runtime smoke result does not substitute for an extracted-package smoke test.

Required checks are `cargo fmt --all -- --check`, Clippy with warnings denied,
`cargo test --workspace --locked`, `npm run check`, native
integration tests and an extracted-release smoke test. Native tests must cover
controller exit, reconnect cursors, mixed Node/Rust compatibility, duplicate
startup, resize, Unicode, alternate-screen restoration, input ownership,
idempotent writes, output retention and explicit shutdown.

The screen adapter is not a claim of complete xterm emulation. Normal/alternate
screens, colors, cursor movement, Unicode, mouse and bracketed-paste modes need
cross-parser fixtures. More advanced extensions (graphics protocols, hyperlinks,
custom tab stops, margins, saved cursors, extended keyboard modes) require
additional adapter work and real Codex/Claude/editor acceptance testing before
claiming parity. Parser differences are a release gate, not a reason to silently
discard a user's live terminal during an update.

Linux and macOS use POSIX PTYs and private Unix sockets. macOS workspace deletion
with terminal records remains gated until verified descendant cleanup exists.
Windows has an opt-in ConPTY/named-pipe/Job Object implementation; see
[Windows hosting](windows-hosting.md). Rust does not
remove macOS Developer ID signing/notarization requirements.

The Rust package uses Apache-2.0. Dependency versions must be locked, license
expressions reviewed and complete required notices packaged before distribution.

Native PTY tests are opt-in because they create real processes:

```bash
cargo test --workspace --locked -- --ignored --test-threads=1
CI=1 npm run test:integration
node scripts/smoke-runtime.mjs .
```

Tests create temporary runtimes and never restart the installed service. The
first command can run without network listeners; the latter two need permission
to bind local sockets. A sandbox skip is not native lifecycle validation.

`npm run runtime:build` also packages reviewed dependency license texts, notices,
`Cargo.lock`, and Rust standard-library copyright/license files beside the
binary. Public release packaging requires this inventory, includes Rust in its
SBOM and rejects an accidentally bundled `node-pty`. Rust does not remove the
need to sign and notarize downloaded macOS executables.

## Resize regression (2026-10-16)

Manual dashboard/workspace testing exposed missing ticks 29–35 after a terminal
changed from 23 rows to 31 and back to 23. The output journal contained every
tick; upstream vt100 truncated the bottom of its normal grid when shrinking.
The reviewed local parser patch (`vendor/vt100`, version 0.16.2-viffr.1) now moves
leading rows into scrollback as needed to keep the cursor's recent output in
view, adjusting the saved normal cursor while leaving alternate-buffer resize
semantics unchanged. Unused bottom rows are removed first.

Three additional Rust regressions cover the exact grow/shrink sequence, styles
and saved normal cursor beneath an alternate screen, and shrinking unused rows.
The native integration fixture additionally reconstructs all 42 ticks in xterm.
This fix is in newly built runtime binaries; existing running binaries are not
modified or restarted. The original journal retains the missing test output.
Width reflow remains a separate terminal compatibility limitation.

## Kill a terminal

The terminal title-bar **×** immediately requests termination and removal through the host's
`POST /api/terminals/:id/kill?workspaceId=...` with `runtimeId` and
`confirmTerminalId`. This works for running, exited and unavailable terminals
when process ownership can be verified. It uses the platform's verified cleanup
adapter to stop the keeper/runtime and its tracked descendants before deleting
runtime history and removing the terminal from the catalog. Workspace files and
other terminals are retained. No input lease is required for this explicitly
requested lifecycle operation. The API identity checks remain required even though the UI does not ask for confirmation.

In the workspace sidebar or dashboard, right-click a terminal or press
Shift+F10 and choose **Exit terminal…**. The command is available for open
and minimized windows. You can also right-click the output area of an offline
terminal. These menus ask for confirmation before issuing the same request.
The host must be connected and able to verify cleanup.

On Linux, a different kernel boot ID proves the original processes cannot
survive. For terminals created before Viffr recorded boot IDs, the host can
use a later terminal's valid launch record from a previous boot. Creation is
serialized, and both the catalog and saved creation requests must agree on
the order. The host never relaunches an existing runtime. This fallback only
applies when the target has no boot record, keeper or recorded processes.
It never uses file timestamps. Without proof, cleanup preserves the entry.

Kill is serialized with terminal creation and workspace deletion. A durable
catalog journal records stopping/removing/deleted phases so retries survive a
host restart or partial disk failure. Failed cleanup retains the entry; retries
do not relaunch anything. Original creation request IDs remain reserved to
prevent a delayed creation retry from resurrecting a killed terminal. Lists
include completed deletion IDs so browser views can remove saved terminal
windows, including kills performed from dashboard previews or another tab.

The existing runtime `/stop` protocol remains for older hosts/clients; it stops
the child and retains inspection state. The terminal title-bar **×** uses the
Kill operation immediately, without a confirmation dialog.
Minimize keeps the process running; in a dashboard preview it returns to the
dashboard. The window remains open if cleanup fails, so the user can retry.
There is no separate Kill button in the terminal footer. Cleanup currently requires
the Linux cleanup capability; on macOS it is disabled with an explanatory
message until verified descendant cleanup is implemented.
