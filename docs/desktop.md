# Electron desktop client

The desktop client is an Electron application in `apps/desktop`. It loads the
existing Viffr web UI from the independently managed service. Its connection
page is bundled locally, so a service that's offline shows an actionable Retry
message instead of trying to launch another host. The service continues to own
workspace data, APIs and terminal keepers. The shell has no commands to start,
stop, kill, install or upgrade the service or its processes.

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

Installers contain only the desktop client. It needs a full Viffr service (with
the web UI) on this computer, from the full release archive (see
[releases](releases.md)) or a development checkout. Otherwise it needs an SSH
tunnel that forwards a local port to such a service. Windows can use the native
[Windows hosting preview](windows-hosting.md) on the same computer.

The **Checks** workflow uploads a `viffr-desktop-windows-preview` artifact with
the Windows `.exe` installer and its SHA-256 checksum after installing and
checking it on a native Windows runner. Download and extract the artifact, run
the installer as your normal user, then open **viffr** from the Start menu.
It connects to your existing local service on port 5173. Keep the host ZIP's
extracted folder in place; the desktop installer adds the app window and shortcuts.
Closing the desktop leaves the host and terminals running. Browser-local drafts
and preferences belong to the original browser; save edits there before switching.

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
npm run desktop:package   # installer for this platform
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

The shell never starts or restarts the service. It opens the local service on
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
browser, and all other new windows and webviews are denied. Only the selected
service may use the clipboard and fullscreen permissions; every other
permission is denied. Spellchecking is off, so typed text is never sent to a
dictionary service.

On close or quit, Electron runs the web application's existing `beforeunload`
handler, which flushes drafts and layouts. If unsaved changes remain, a native
dialog offers Cancel or Close anyway. Closing the shell exits only the shell;
terminals keep running. A second launch focuses the existing window.

The `--describe` launch argument prints
`{"application":"viffr-desktop","protocol":1}` and exits without a display or
service. CI runs it on every built app (`scripts/desktop-smoke.mjs`).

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
code signing, automatic updates, and installers that also set up the service.
Updates must preserve the independently managed service and old keeper
binaries; a desktop updater alone cannot safely upgrade all Viffr components.
