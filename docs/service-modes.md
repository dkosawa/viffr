# One Viffr service, release and development modes

Viffr can use one data directory and one browser address while switching between
an editable checkout and a built local release. Development mode intentionally
uses real workspace data. The installed launcher lives outside the checkout so
it can still select a release if development code breaks. Linux uses a systemd user service; experimental macOS uses a LaunchAgent.
See [preview packages](releases.md) for download/install instructions and Mac
limitations. The [Windows preview](windows-hosting.md) uses a native launcher
and per-user sign-in startup, with no sign-out persistence promise.

## Initial setup

From the checkout, after `npm install` and `npm run check`:

```bash
npm run service -- init --checkout /absolute/path/to/source --data-dir /absolute/path/to/existing/data --legacy-source /absolute/path/to/previous/app
npm run service -- install
```

`init` requires an existing data directory and refuses to overwrite an existing
configuration. Omit `--legacy-source` for a new installation. It records trusted
old keeper entry points so terminals started by the previous app can still be
managed after the host switches directories. It never relocates workspace data.
A new empty setup can explicitly create its data directory before initialization.

Stop the old manual host and Vite server with Ctrl+C in their respective
terminals. Leave workspace terminals and keepers running. Then, in a normal
terminal with access to the user service manager:

```bash
loginctl enable-linger "$USER"
systemctl --user daemon-reload
~/.local/bin/viffr enable
```

Lingering starts the user manager at boot and keeps it running after logout;
without it, an enabled user service does not meet the boot/logout persistence
requirement. The host may request system authorization for changing linger.
The service runs as the current user, not root. Closing the browser or SSH
connection does not stop it. No graphical login is needed when lingering works.

Use the same browser URL as before (`http://localhost:5173` or
`http://127.0.0.1:5173`). Refresh the original browser/profile once after upgrading to import its legacy
workspace catalog/layouts into host storage. Drafts and appearance preferences
remain browser-origin-specific; changing hostname, port or browser profile does
not transfer them. See [workspace migration](workspace-persistence.md).
Both modes keep the configured ports. The service binds only to loopback; remote
clients continue using an SSH tunnel with the same local port.

## Service-only operation

The optional `--headless` flag on `init` or release `setup` starts only the host
and loopback API gateway. It never imports Vite or serves UI assets. Separate
service-only release archives select this mode automatically and omit frontend
packages. The gateway retains the configured web port for SSH connections from
a dashboard on another machine. See [remote machines](remote-machines.md).

## Configuration locations

A managed installation records:

- Checkout: the absolute source path supplied to `init` or `mode development`
- Data: the explicit directory selected during initialization
- Trusted legacy sources: previous keeper entry-point roots selected explicitly
- Configuration: `~/.config/viffr/service.json`
- Launcher: `~/.local/bin/viffr`
- Standalone launcher code: `~/.local/share/viffr/launcher/viffr.mjs`
- User unit: `~/.config/systemd/user/viffr.service`
- Browser/API ports: 5173 and 4317

XDG configuration/data roots are respected. The CLI also supports an explicit
`--config` for initialization or foreground runs. Managed commands refuse a
configuration different from the one registered by `install`. Installation
captures the current Node executable and PATH so user-installed AI tools remain
discoverable; reinstall the launcher after moving/removing that Node installation
or changing the service's tool search path.

The Linux development service was restarted through its user service manager
on 2026-10-16. API checks before and after confirmed that all five running
terminals retained their runtime identities and running state. Boot/logout
persistence still requires separate acceptance testing.

## Daily development

Edit only the Git checkout. Source files are no longer copied to the old app
folder. In development mode Vite serves live UI updates, and the API runs from
that same checkout. Restart deliberately after backend changes:

```bash
~/.local/bin/viffr restart
~/.local/bin/viffr status
journalctl --user -u viffr.service -n 100 --no-pager
```

`status` prints the selected source, data directory and browser URL as well as
systemd status. The host API also reports `executionMode`. The selection is
configuration, not proof that a service which failed to restart is running.
Startup errors and readiness messages are visible in the journal.

`viffr stop` stops the web/API service, leaving detached terminal keepers running.
`viffr start` starts it again. Rebooting cannot preserve live OS processes;
terminal resume after reboot remains separate future work.

For diagnostics, stop the managed service and use `viffr run` in the foreground.
Do not run a second host against the same data. New host entry points acquire a
kernel-owned lock before loading/mutating the catalog, even on different API
ports. Symlink aliases use the same canonical directory. Old versions predate
that lock, so stopping the old manual host once is required during migration.

## Stable MCP launcher

`viffr mcp` starts the unified MCP bridge from the selected development checkout
or release, with the current service data directory and host port. It does not
start, stop or restart the application service. Each new connection rereads the
configuration, so MCP client setup survives release switches. Use
`--access full|read-only|notes` and `--workspace ID` to restrict a connection;
`--config PATH` selects a configuration when invoking the source/standalone CLI.
The installed shell command uses its registered configuration.

Upgrade an existing launcher with `npm run service -- install` from the updated
checkout. It records MCP support without restarting the host or touching keeper
processes. After the updated host is running, **Settings → MCP** advertises the
stable command only when the installed registration matches that host's data and
port. Otherwise it provides a direct-launch fallback. The installed command
retains its Node executable until reinstalled; update the launcher if that Node
installation moves. See [MCP setup](mcp.md).

## Local release snapshots and switching

A local snapshot builds the frontend, independently copies host code and
installed dependencies, and writes a compatibility marker only after success:

```bash
cd /absolute/path/to/source
npm run release:snapshot -- /absolute/path/outside/data/releases/unique-version
~/.local/bin/viffr mode release --source /absolute/path/outside/data/releases/unique-version
~/.local/bin/viffr mode development
```

Mode changes verify the target, back up the previous configuration, retain old
trusted runtime paths, and restart the managed service. Data and ports stay the
same. Release mode serves built assets without Vite. Development mode requires
Vite in the checkout. These commands do not install dependencies, run migrations,
change workspace paths, or stop terminal keepers.

Snapshots refuse an existing destination and exclude workspace data. Keep them
outside the data directory and never edit an active snapshot. A build failure
produces no usable release. Test a candidate before treating it as known-good.
The local snapshot includes the current installed dependencies and uses the
existing Node installation; it is not a signed, self-contained public installer.
Public packages use the separate native [release workflow](releases.md), which
bundles Node and production dependencies, notices and an SBOM and gates
publication on package smoke tests.

Release mode cannot be selected without a valid snapshot. The supported marker
currently requires data format 1 and runtime protocol 1. Future incompatible
changes must bump those declarations and provide a backup/migration plan.
Changing code versions is not a data rollback. For intentional data migrations,
stop the service and take a consistent backup first. Browser-held drafts/preferences and external repositories require their own
backup/export handling. Host workspace records/layouts are in workspace-state.json.

Do not delete old app/release directories or replace their dependencies while
keepers launched from them remain active. Existing keepers keep their loaded
runtime; new terminals use the selected source. Compatibility does not imply
hot replacement of live terminal runtimes.

## Process and platform details

The service runs the API and web listener in one Node process. Shutdown drains
HTTP work and queued mutations, closes both listeners, and releases ownership.
No automatic backend file watcher repeatedly restarts the host while editing.

The Linux unit deliberately uses `KillMode=process`: systemd signals the service
process, not its entire cgroup containing detached keepers. This differs from
systemd's default cleanup policy because terminal lifetimes are independent.
Service stop is therefore not an "end all sessions" command. A future dedicated
runtime service/scope hierarchy can provide more granular management; do not
change this setting to control-group/mixed without migrating active keepers.

Linux uses an abstract Unix socket for ownership, automatically released when
the host exits or crashes. Experimental macOS hosting uses a filesystem
socket; after a crash, verify that no host owns the directory before removing
`host-owner.sock`. macOS uses a LaunchAgent with `AbandonProcessGroup` to retain detached keepers;
its login/logout lifecycle remains experimental. Windows uses a private named
pipe for host ownership and authenticated HTTP for managed shutdown. A native
`%LOCALAPPDATA%\Viffr\bin\viffr.exe` launcher starts the background host;
`enable` registers the current user's sign-in startup. Logs are in
`%LOCALAPPDATA%\Viffr\logs\server.log`. Real sign-in acceptance remains separate.

## Verification

Local Linux ARM64 validation on 2026-10-16: `npm run check` passed with 191 unit
tests, and all 43 host integration tests passed without skips. A service-only
release package passed its bundled CLI, Rust PTY, API startup, workspace creation
and graceful shutdown smoke tests. The full web production build was stopped
when available memory became low; no full release candidate was produced by
that run. The Linux development service is installed. Boot/logout acceptance
and native macOS/Windows validation remain separate requirements.


Unit tests cover mode/configuration validation, compatibility rejection, path
quoting, keeper-preserving unit settings, browser-origin checks and static-file
containment. Native integration tests cover ownership exclusion and a real
release-to-development handoff with a live PTY, including cleanup of its keeper
from the old source. The sandbox skips those native tests when it denies local
listeners; CI must run them on Linux. Actual systemd boot/logout/restart and
browser HMR still require testing on the host. Do not treat prepared unit files
or a skipped test as proof of service activation or terminal survival.

References: [systemd service termination policy](https://www.freedesktop.org/software/systemd/man/latest/systemd.kill.html),
[loginctl lingering](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html),
[Node IPC ownership sockets](https://nodejs.org/api/net.html#ipc-support),
and [Vite JavaScript API](https://vite.dev/guide/api-javascript.html).
