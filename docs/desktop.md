# Viffr Desktop

Download one Desktop installer for your computer. It includes the Electron
window and the complete Viffr service with the web dashboard, Node, the Rust
runtime and local voice transcription. Open Viffr as your regular user to
finish setup. Closing the window leaves your service and terminals running.
You can also open http://localhost:5173 in a browser. Phone access requires
[private remote access setup](remote-machines.md#private-browser-access-from-a-phone-with-tailscale).

Viffr moved from Tauri to Electron on 2026-10-20. On Linux, WebKitGTK presented
every WebGL terminal frame on the main thread that handles input (~17 ms per
frame on the Linux ARM64 development machine), and no WebKit setting removed that
cost. Chromium does this work on separate threads and processes: with the same
terminal output, the input thread measured ~9% busy in Electron against ~65%
in Tauri. See [the latency investigation](linux-tauri-terminal-latency.md).

## Installers

The release workflow builds installers natively on each platform with
electron-builder:

| Platform | File | Notes |
| --- | --- | --- |
| Linux x64/ARM64 | `viffr-desktop-VERSION-linux-ARCH.deb` | Installs to `/opt/viffr` with a launcher and AppArmor profile |
| macOS Intel/Apple silicon | `viffr-desktop-VERSION-mac-ARCH.dmg` | Ad-hoc signed; not notarized |
| Windows x64 | `viffr-desktop-VERSION-win-x64.exe` | Per-user NSIS installer |

On first launch Desktop checks for a running dashboard. If the default
connection is refused and no installation exists, it extracts the full
release using the system tar utility and runs the same per-user setup as the
standalone archive. The service starts immediately and at future sign-ins.
The release stays in the `releases` directory beside Viffr's data directory.
Keep that copy in place. Removing Desktop leaves the service installed.

On Windows, choose **Personal** for sign-in startup or **Always On** for
boot startup on a trusted PC. Open Desktop after installing to finish setup.
In builds after Alpha 6, approve the Windows prompts and Desktop applies the
choice immediately. It reconnects automatically without rebooting Windows.
Press **Alt** and select **Viffr → Windows startup** to change it later.
See [Windows startup modes](windows-hosting.md#windows-startup-modes).

## Service updates

In builds after Alpha 4, open Desktop to automatically update an older registered
full service on this computer, even when the dashboard is already running. For
a custom web port, enter it under **Local service settings**. The update uses
the bundled release and requires no separate download. Alpha 4 and earlier
require a [manual service upgrade](releases.md#upgrades-and-development).

Keep Desktop open during the update. It unpacks a separate copy, switches the
registered release and restarts the web service. Other devices may briefly
disconnect. Your data directory, ports and detached terminal sessions stay in
place. Keep the old release folders. The launcher and its Node runtime can still
use an earlier release. Back up important work before updating a preview.

Desktop waits for the new version to respond. If startup fails after the switch,
it tries to restore the previous release and reports the result. The recovery
changes which release serves the dashboard and leaves workspace data intact.

Desktop skips newer or unknown versions, development checkouts, remote and
headless hosts, and older configurations with a separately pinned web directory.
Start development services and SSH tunnels separately.

## Check what is running

Open **Dashboard settings → About** and choose **Copy versions** for a bug
report. The service reports the release it loaded at startup. Desktop reports
its own version in the window title and connection screen. In a browser,
About identifies the browser as the client. It cannot inspect a separate
Desktop installation.

About also lists the host runtime for new terminals, Node.js, bundled voice
components and available AI tools. Tool versions come from normal launch
checks. A running terminal may still use an older copy. An older service
may have no About section.

The installed launcher has its own version. Run `viffr --version` to check it.
`viffr status` reports the configured release, which can differ from the
running service until the service restarts. On Windows, run these commands
in PowerShell.

```powershell
& "$env:LOCALAPPDATA\Viffr\bin\viffr.exe" --version
& "$env:LOCALAPPDATA\Viffr\bin\viffr.exe" status
```

If Desktop stays on the connection screen, open http://localhost:5173 on
the same computer. If your dashboard opens, check **Local service settings**
in Desktop for the same port. Close and reopen just the Desktop window.
Leave the registered service, release folders and workspace data in place.

Linux ships as a `.deb` because the system package manager installs Chromium's
sandbox helper as root and adds an AppArmor profile that allows user namespaces.
Ubuntu 24.04 restricts unprivileged user namespaces, so a user-extracted
Electron copy cannot start its sandbox there. AppImage and tarball builds would
have to run with `--no-sandbox` and are deliberately not provided.

macOS builds have no Developer ID signature or notarization yet. After copying
the app from the disk image, open it once with Control-click > Open, or remove
the quarantine attribute.

## Development setup

The desktop has its own npm project and lockfile, so the service's dependencies
and `npm ci` never download Electron. From the source checkout:

```bash
npm run desktop:install   # npm ci in apps/desktop, then fetch Electron
npm run desktop:doctor
npm run desktop:dev       # open the shell against the running service
npm run desktop:build     # unpacked app in apps/desktop/dist
# After building the web app and native runtime, use the same preview version for both
node scripts/package-release.mjs 0.1.0-alpha.2
npm run desktop:package -- 0.1.0-alpha.2
node scripts/desktop-smoke.mjs --bundle 0.1.0-alpha.2
```

npm does not run dependency install scripts. `desktop:install` runs Electron's
own downloader, which verifies the binary's checksum. Review changes to
`apps/desktop/package-lock.json` like any other dependency update.

`desktop:prepare` (run by `dev`, `build` and `package`) generates startup
branding from `packages/branding` and copies the project icon. The Linux
launcher icons in `apps/desktop/icons` are pre-sized copies of the brand icon;
regenerate them when the icon changes. The app identifier `org.viffr.desktop`
stays stable even if display branding changes.

On Linux distributions that restrict user namespaces, `desktop:dev` asks you to
make the development copy's sandbox helper root-owned:

```bash
sudo chown root:root apps/desktop/node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 apps/desktop/node_modules/electron/dist/chrome-sandbox
```

Alternatively, set `VIFFR_DESKTOP_NO_SANDBOX=1` to accept an unsandboxed
development window. Installed packages never need either.

Frontend edits appear through the development service's Vite connection.
Restart only the desktop to load shell changes. Host and runtime changes keep
their existing explicit upgrade rules. In development (unpackaged) builds, F12
or Ctrl+Shift+I opens developer tools.

Development builds without a bundled release require a running service. It opens the local service on
port **5173**, or a previously saved local port. If that service is offline,
the bundled page offers Retry and advanced local port settings. Use the web
port, not private API port 4317. Manage remote machines from **Machines** in the
dashboard; see [remote machines and headless services](remote-machines.md).

The desktop has its own browser storage. It uses the host's workspace catalog
and layouts, but browser-local drafts and appearance preferences from other
browsers or the former Tauri app do not transfer.

## Connection and security boundary

The bundled connection page is served from `viffr://desktop/` with a strict
content security policy. Its sandboxed preload exposes a single `connect(port)`
call, and only on that page; the main process also verifies the calling page.
The main process probes IPv4 loopback directly, with connect and read timeouts
and an 8 KiB HTTP-header limit. It requests `/api/host` through the existing
web proxy, which holds the private host token. A successful response must
include the `x-viffr-host: 1` marker. This identifies a ready service; it isn't
cryptographic server authentication, and a trusted local machine or tunnel
remains the trust model. No bearer token is passed to the page, and no
host/origin/CORS checks are relaxed.

Pages run with context isolation, Chromium's sandbox and no Node integration.
The window navigates only to bundled assets or the selected
`http://localhost:PORT` origin. Other `http`/`https` links open in the system
browser, and all other new windows and webviews are denied. Only the selected service may use the clipboard and fullscreen.
Microphone access requires explicit permission for the current app session
and an audio-only request from the main dashboard. Camera access is denied. Spellchecking is off, so typed text is never sent to a
dictionary service.

On close or quit, Electron runs the web application's existing `beforeunload`
handler, which flushes drafts and layouts. If unsaved changes remain, a native
dialog offers Cancel or Close anyway. Closing the shell exits only the shell;
terminals keep running. A second launch focuses the existing window.

The `--describe` launch argument prints
`{"application":"viffr-desktop","protocol":1}` and exits without a display or
service. CI runs it on every built app (`scripts/desktop-smoke.mjs`). Release checks also extract the bundled service to a temporary directory and run its CLI.

## Native acceptance

Built and exercised on Linux ARM64 (Ubuntu 24.04, NVIDIA Jetson Orin). macOS and
Windows installers are built and `--describe`-checked by CI only. On each
platform, still verify:

- Initial connection, offline Retry, incorrect port, outdated host detection,
  host restart while connected, and dashboard machine reconnection.
- Monaco editing, xterm input/resize/reconnect, Notes clipboard and image
  paste, drag and drop, IME input and keyboard shortcuts.
- Dirty editor Cancel/Close through the window close button and native Quit.
- Closing and relaunching the desktop while a terminal command keeps running.

Remaining distribution work: Developer ID signing and notarization, Windows
code signing, and automatic updates.
Updates must preserve the independently managed service and old keeper
binaries; a desktop updater alone cannot safely upgrade all Viffr components.
