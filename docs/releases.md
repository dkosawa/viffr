# Native preview releases

The release workflow targets Linux x64/ARM64, macOS Intel/Apple Silicon and
Windows x64. It
publishes a GitHub **pre-release** only after all five native jobs pass checks,
integration tests, web builds and extracted-package smoke tests. The latter
exercise the bundled Node runtime, a real PTY, built-in Whisper with synthetic
English speech, the CLI, web/API startup and
graceful shutdown. They do not prove browser behavior or login/logout survival.

Each native job packages and smoke-tests both the full service archive (with
the web UI) and a `viffr-service` archive with no frontend. A successful workflow produces eight tar archives and two Windows ZIPs
across five native targets. Service-only archives are detected by the
installer and start an API-only gateway; see [headless setup](remote-machines.md).

The same jobs bundle the full release into Electron desktop installers for Linux `.deb` (x64, ARM64),
macOS `.dmg` (Intel, Apple Silicon) and Windows `.exe` (x64). Each runs the
built app's `--describe` check, verifies the bundled service CLI and publishes a `.sha256`. See
[the desktop client](desktop.md).

Each version needs its own successful workflow; older published versions do
not validate the new Rust runtime.
The workflow uploads packages to the development repository. Public downloads
are published separately on [GitHub Releases](https://github.com/dkosawa/viffr-releases/releases).
For a public release, copy the 15 packages and their 15 checksum files to a
draft with the same tag in `dkosawa/viffr-releases`. Verify all digests against
the original assets before publishing the prerelease. Update both README
download tables and the website, then test the links while signed out.

## Choose a download

For the recommended all-in-one setup, go to [Desktop installers](#desktop-installers).
Use the steps below for a standalone service.

## Install a standalone archive

Use Linux Ubuntu 24.04 or a compatible glibc distribution, or macOS 15+. Alpine
is not a target for these archives. For Windows x64 ZIP installation, use the
[Windows preview guide](windows-hosting.md). Mac builds are
experimental, ad-hoc signed and not notarized. Review macOS security prompts; the
installer does not disable system security controls.

1. Download the matching `.tar.gz` and `.sha256` files. On Linux run
   `sha256sum -c <archive>.sha256`; on macOS run `shasum -a 256 -c <archive>.sha256`.
2. Extract with `tar -xzf <archive>` into a permanent directory, for example
   `~/.local/share/viffr/releases/`. Keep releases **outside workspace data**.
3. Move the extracted directory to its permanent location **before** installing.
   Run `./install.sh` without sudo. Node, the built UI and runtime
   dependencies are included. Git and AI CLIs are separate installations.
4. For the full distribution, open **http://localhost:5173** in a browser. For a service-only installation, add the machine
   from another Viffr dashboard. Closing the desktop leaves terminals running.

The installer creates a private data directory at `~/.local/share/viffr/data`
and configuration at `~/.config/viffr/service.json` (XDG overrides are respected).
Use `./install.sh --data-dir /absolute/path` to choose another location. Existing
configuration causes setup to stop before replacing it. If registration fails
after configuration is written, correct the reported service-manager issue,
then run `./bin/node ./viffr.mjs install` and `~/.local/bin/viffr enable`.

On Linux, the service is a systemd **user** unit. For boot/logout persistence,
run `loginctl enable-linger "$USER"` in a normal terminal; it may request system
authorization. On macOS, installation registers
`~/Library/LaunchAgents/org.viffr.server.plist` in the current desktop login.
Start it from that user's logged-in desktop session. It starts on subsequent
logins; logout persistence is not promised. Mac logs are under
`~/.local/share/viffr/logs/`; Linux logs use
`journalctl --user -u viffr.service`.

Common commands:

```bash
~/.local/bin/viffr status
~/.local/bin/viffr stop
~/.local/bin/viffr start
~/.local/bin/viffr restart
```

Stopping the server retains detached keepers. Ending individual terminals is a
separate action. Rebooting, logout/session cleanup or keeper crashes can end live
work. Mac workspace deletion with terminal records is blocked until verified
process cleanup exists. After a Mac host crash, a stale `host-owner.sock` may
block startup; verify that no host owns the data before manually removing it.
Very long Mac data paths can exceed Unix socket limits; use a short data path.

The server binds to loopback. Add remote services through **Machines** in your
local dashboard. Direct browser access to a full remote distribution also works
with SSH forwarding using the same numeric local and remote web port. Do not expose the web/API ports publicly.
Workspace catalog and window layouts are stored on the host. After upgrading,
refresh the original browser URL/profile once to import its legacy records.
Editor drafts and appearance preferences remain browser-local. See
[workspace migration](workspace-persistence.md) before changing browsers.

## Desktop installers

**Recommended:** Download just Viffr Desktop. It includes the full local service
and dashboard. For browser-only use, the separate `viffr-VERSION-PLATFORM-ARCH`
archive includes the same web UI. Headless `viffr-service-...` archives omit it.

- **Linux:** `sudo apt install ./viffr-desktop-VERSION-linux-ARCH.deb`. apt
  installs Chromium's sandbox helper and an AppArmor profile; the app lives in
  `/opt/viffr`.
- **macOS:** open the `.dmg` and drag the app to Applications. It is ad-hoc
  signed, **not Developer ID signed or notarized**; approve it once with
  Control-click > Open. Nothing disables Gatekeeper.
- **Windows:** run the per-user `.exe` installer. See the
  [Windows guide](windows-hosting.md) for preview limitations.

Verify the checksum before installing. Launch Desktop to finish automatic
service setup on port 5173. For an existing service on a different port,
choose Local service settings. Closing or removing Desktop leaves the service
and its workspaces in place. Electron's license and
Chromium's notices ship inside the app (`LICENSE.electron.txt`,
`LICENSES.chromium.html`).

## Upgrades and development

Extract each new version into a **new** permanent directory. Do not replace an
active release or delete old releases while their keepers are running. Back up
important work before switching an alpha installation. Preserve the existing
data directory and browser URL.

```bash
~/.local/bin/viffr mode release --source /absolute/path/to/new-release
```

This validates compatibility markers, preserves data/ports, records trusted old
keeper roots and restarts the web/API service. Rust releases additionally
validate the selected executable checksum before changing service configuration. It continues using the Node
runtime captured by the installed launcher. If the new release requires a new
runtime or launcher, run its `./bin/node ./viffr.mjs install` and then
`~/.local/bin/viffr restart` explicitly. Keep the previous runtime installed
while its keepers exist. No migration or data rollback is performed.

To develop using the same running instance, clone the source separately, install
its dependencies with Node 24, and run:

```bash
~/.local/bin/viffr mode development --source /absolute/path/to/checkout
```

Install Rust and run `npm run runtime:build` in the checkout before selecting
the new runtime. Builds install a separate executable by content hash; existing
terminals retain their original executable and protocol. Never remove old
source/release directories or runtime binaries while they own live terminals.

UI changes use Vite live updates; backend changes require an explicit restart.
Development uses real workspace data. Return to the registered release using
`~/.local/bin/viffr mode release`. See [service modes](service-modes.md).

## Maintainer release procedure

Commit and push the complete source and reviewed lockfile. On GitHub, open
**Actions → Preview release → Run workflow**, select the intended branch and
enter a new version such as `0.1.0-alpha.5`. Leave **publish** disabled to build
and download candidate archives from the workflow artifacts. Enable it only
when publishing the tested preview is intended. Alternatively push a tag with the
same version prefixed by `v`. Never reuse a published version. All five jobs
must succeed before publishing; a failure leaves diagnostic Actions artifacts
but does not publish a partial release.

Each archive includes Apache-2.0, integration notices, runtime dependency texts,
Node's license and bundled notices, Rust dependency/standard-library notices,
a dependency inventory and CycloneDX SBOM. Public packages include the standalone
Rust runtime and exclude node-pty; the development dependency remains for legacy
compatibility fixtures. CI requires Rust formatting, Clippy, unit/native PTY tests,
Node/Rust host handoff tests and an extracted Rust-runtime smoke test.
License text checks reject missing texts or changed locked versions. Review
embedded assets and dependency changes before distribution; automated checks
do not resolve trademark questions or replace legal review.

Runner choices follow [GitHub's supported runner labels](https://docs.github.com/en/actions/reference/runners/github-hosted-runners).
The LaunchAgent follows [Apple's launchd model](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html).
