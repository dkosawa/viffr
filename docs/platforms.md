# Platform layer and support status

The Rust preview implementation lives in `crates/terminal-runtime`; see
[its implementation and upgrade contract](terminal-runtime.md). Until built and
selected, the Node keeper remains the source-checkout default. Existing sessions
never change engines automatically. Linux ARM64 native PTY, host/socket handoff
and selected-runtime smoke tests pass. Extracted-package and macOS validation
remain required.

Linux, macOS, and Windows are design targets. The browser's operating system is
independent of the host that owns files, shells, and terminal processes. A Mac or
Windows browser can connect to a Linux host without a native Mac/Windows host.

## Current implementation

| Area | Linux | macOS | Native Windows |
| --- | --- | --- | --- |
| Shared UI, domain rules, editor | Shared implementation | Shared implementation | Shared implementation |
| Host shell/PTY and keeper adapter | Implemented; development platform | POSIX implementation; native verification pending | Opt-in Rust ConPTY preview |
| Private keeper communication | Existing Unix socket, unchanged | Unix socket; native verification pending | Private authenticated named pipes |
| Verified process-tree cleanup | Existing `/proc` implementation | Unavailable | Verified Job Object cleanup |
| Terminal CPU and resident memory | Read-only `/proc` sampler | Reports unavailable | Rust process sampler |
| CI unit checks and web build | Configured | Configured | Configured |
| CI native host integration | Configured | Configured; cleanup tests skipped | Native runtime, host, lifecycle and files |

CI configuration is not a claim that those jobs have run successfully. Local
validation runs on the Linux development host. Production build and actual PTY
tests may also be limited by its memory and authoring sandbox.

Windows hosting is opt-in with `VIFFR_WINDOWS_PREVIEW=1` and requires the verified
Rust runtime. The packaged Windows installer records this opt-in in its private
launcher registration. POSIX permission modes are never used as a substitute for
Windows ACL checks. See [Windows hosting](windows-hosting.md) for installation,
validation scope and preview limitations.

macOS can use the POSIX implementation experimentally. Deleting a workspace
containing terminal records fails during preflight, and the individual terminal
Kill action is disabled, because process-tree cleanup
is unavailable; files and running work are preserved. Closing a view is not
process-tree cleanup. Native service restart and disconnect survival have not
been verified on macOS.

## Interface and boundaries

`apps/host/platform/index.ts` exports `hostPlatform`, `createHostPlatform`, and
the public types. It owns capability reporting, executable/shell discovery,
keeper launching, local runtime endpoints, endpoint permissions, shutdown
signals, and verified runtime cleanup. `platform/runtime.ts` selects and verifies immutable Rust executables. Rust
PTY and Unix policy live in `crates/terminal-runtime/src/platform.rs`.
`platform/pty.ts` remains the legacy Node PTY entry point for compatibility
fixtures and source checkouts without a selected Rust build. `platform/linux-cleanup.ts` contains the existing
Linux implementation and is private to the layer.

`GET /api/host` retains version 1 and the existing profile list, adding
`platform` and `capabilities` fields. Capability availability means an operation
has an implementation, not that it has passed every native acceptance test.
Missing capabilities fail before destructive operations. Existing clients can
ignore the additive fields.

The resolver accepts an explicit environment and executable probe for tests.
POSIX defaults to `$SHELL`, otherwise Bash on Linux or Zsh on macOS. Windows
policy recognizes native `.exe`/`.com` programs and searches PowerShell before
the command prompt. Windows environment-key casing and PATH delimiters are
handled explicitly. Batch/PowerShell script shims are deliberately unresolved
until an argument-safe launcher is designed. Commands are argument arrays;
never concatenate user input into a shell command. Relative PATH entries are
not searched from the host service's working directory. Configured
[terminal types](terminal-types.md) resolve their program with the same rules,
plus `~/.local/bin`, through `resolveProgram`.

The boundary checker rejects process-launching and native PTY imports outside
the layer, direct OS-policy checks, and imports of private adapter modules.
Ordinary portable Node filesystem/path APIs remain available to host services.
Browser/domain packages must not import the host layer.

`platform/git.ts` is the public Git read transport. It resolves the host's Git
executable and uses argument arrays without a shell, a timeout and output cap.
Repository services construct fixed operations; clients cannot submit command
arrays. Inherited `GIT_*` environment overrides are removed, prompts are
disabled, and diff operations disable external diff/text conversion helpers.
The folder picker uses the host's returned parent path rather than parsing
paths according to the browser platform. Repository integration tests run on
Linux; native macOS/Windows Git behavior remains unverified and does not change
the hosting support gates above.

## Compatibility with running terminals

The refactor retains `control.sock` in each existing runtime directory, keeper
entry-point/config arguments, bearer authentication, config/checkpoint formats,
and Linux PID/start-time cleanup journals. A host restart can still communicate
with keepers launched before this change. Existing keepers keep running their
loaded code; newly created terminals use the new adapter. No automatic runtime
replacement, migration, or shutdown is performed.

## Windows runtime preview

The native implementation remains opt-in. `VIFFR_WINDOWS_PREVIEW=1` enables the
Rust host adapter and managed installation. Windows x64 ZIP packaging bundles
Node and Rust and records the opt-in for the installed native launcher.

The Rust adapter creates owner/SYSTEM-only ACLs, rejects broad ACLs and reparse
points, serves authenticated HTTP over local-only named pipes, and assigns the
keeper to a kill-on-close Job Object before creating ConPTY or a shell. Cleanup
uses the private job and confirms its process count reaches zero; it never kills
by a saved PID. A cleanup marker prevents a delayed launch after deletion starts.
Existing POSIX endpoints, arguments and version-1 files remain unchanged.

`tests/integration/windows-runtime.test.ts` exercises native ACLs, junction
rejection, ConPTY, input leases, resizing, client exit, duplicate launch, detached
descendant cleanup and refusal to restart a deleted runtime. CI runs it on Windows;
compiling that target from Linux does not count as executing these tests.

See [Windows hosting](windows-hosting.md) for installation and remaining manual
acceptance work.

## Remaining native work

- macOS: process ownership/containment and cleanup, LaunchAgent lifecycle validation, Unix
  socket path-length handling, and real disconnect/restart/cleanup tests.
- Windows: real sign-in and interactive browser acceptance, safe npm CLI shim
  launching, and signed installer distribution. Hosting runs in a user login
  session; unattended boot/sign-out persistence is not implemented.
- Files: native UNC network-share, case-sensitive volume and lock acceptance.
  Browser drive/UNC helpers are independent of browser OS; host operations use
  native `node:path` and preserve permission failures.
- Installation: signing/notarization and service-manager login/logout acceptance.

Future features must either work through a portable interface or document and
report the missing platform capability. Native support requires real host and
browser acceptance testing in addition to unit tests and a web build.

## Managed service modes

Linux and experimental macOS service configuration and installation are implemented in
`apps/host/platform/service.ts`, with common configuration/selection logic in
`apps/host/service`. The CLI installs a standalone launcher and a user systemd
unit or macOS LaunchAgent; development and release modes share explicit data paths and ports.
`KillMode=process` preserves detached keepers; boot/logout persistence requires
user lingering. The user confirmed Linux service activation, and native
integration tests verify live Node/Rust work across application service
stop/start. A real Linux systemd user-service restart also preserved all five running
terminals and their runtime identities on 2026-10-16. Boot/logout behavior still
requires service-manager acceptance testing. macOS uses a login
LaunchAgent with `AbandonProcessGroup`, with no logout-persistence promise.
Windows uses a native launcher, private named-pipe ownership lock, authenticated
managed shutdown and per-user sign-in startup. Its lifecycle preserves keepers
across host stop/start; sign-out persistence is not promised. macOS hosting has a conservative
filesystem ownership socket; Linux uses a crash-released abstract socket.

Runtime cleanup retains exact config arguments and PID/start-time validation.
It additionally accepts keeper entry points under explicitly trusted previous
source directories from service configuration. This permits migration from the
old app copy and switching releases without broadly matching arbitrary Node
processes. Existing runtime files and endpoints are not rewritten.

See [service modes](service-modes.md) for setup, native verification requirements,
mode switching, release candidates and recovery limits.

Linux x64/ARM64 and macOS Intel/Apple Silicon release jobs build native packages
with bundled Node and run extracted-package CLI/PTY/API smoke tests. These jobs
must succeed before a preview is published. See [releases](releases.md).

`platform/native.ts` retains the pinned node-pty 1.1.0 macOS launcher-helper
permission workaround for legacy source checkouts and fixtures. New public
packages include the standalone Rust runtime and omit node-pty entirely. Their
extracted-package smoke test launches that exact bundled Rust executable and a
real PTY. This removes the Node native-module ABI dependency; signing and
notarization of macOS executables remain separate distribution work.

## Optional Electron desktop client

`apps/desktop` is a separate npm project for the Electron desktop shell. It
connects to the local loopback web service; remote machines are managed from
that service's dashboard. It does not implement native Windows hosting or own
any terminal process. Its connection-policy and probe tests run with the
portable test suite on every CI host, and CI builds the app on Linux, macOS and
Windows. Installers are `.deb` (Linux), `.dmg` (macOS) and NSIS `.exe`
(Windows). On Linux the `.deb` sets up Chromium's sandbox as root, because
distributions such as Ubuntu 24.04 restrict unprivileged user namespaces. Only
the Linux ARM64 build has been run interactively. See
[desktop development](desktop.md). The server release pipeline and
terminal-runtime dependency graph remain independent.

## Remote connections and headless packages

Managed OpenSSH launching lives in `platform/ssh.ts`, exposed through the public
platform entry point. It uses argument arrays, strict known-host verification
and loopback forwarding. Linux, macOS and Windows use the system OpenSSH client,
with a verified Rust helper for in-app host verification and sign-in prompts.
The Windows native OpenSSH client is preferred over compatibility-layer clients.
Windows hosting retains its opt-in preview gate. Service-only archives omit UI code/dependencies and use
the same API gateway. Linux user lingering permits headless boot/logout use;
macOS still has the existing login LaunchAgent limitation. See
[remote-machine architecture and verification](remote-machines.md).


The managed launcher also supports `viffr mcp`, using the same Linux/macOS
service configuration and stable command location. It imports the selected
bridge in-process, with no new process launcher or terminal-runtime protocol.
Windows uses a native `viffr.exe` wrapper, preserving argument arrays and stdio;
its dedicated native integration test checks the installed MCP command. Portable tests cover
selection/registration policy; native integration tests exercise the POSIX
wrapper, stdio protocol and development/release switching.

## Transcription providers and local speech services

Provider settings, HTTP adapters, credential isolation, and transcription jobs
are portable Node/browser code. Built-in Whisper uses an isolated Node process
with a native CPU binding for Linux (glibc), macOS or Windows on x64 or ARM64.
The architecture follows the host's Node executable. Windows ARM64 engine
selection does not imply native Windows ARM64 terminal or installer support.
Full and service-only archives test real speech on their native release runners.
The desktop client uses the engine on the connected Viffr host.

The separate managed Whisper HTTP service can use CUDA. Its optional installer
exposes its capability through `platform/transcription.ts` and is currently
implemented only for Linux systemd user managers. macOS/Windows callers receive a
useful unavailable-operation error and can configure a separately managed local
server instead. Its service lifecycle is independent of terminal keepers.

Portable policy tests use explicit Linux/macOS/Windows inputs. Local CUDA and
service acceptance run on the Linux ARM64 Orin Nano; this does not establish
native macOS/Windows model or service support. See
[provider architecture](transcription-providers.md) and
[local deployment](local-transcription/README.md).
