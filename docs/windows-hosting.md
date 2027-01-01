# Native Windows hosting preview

The Windows x64 preview includes a Rust ConPTY runtime, private named-pipe IPC,
verified Job Object cleanup, a native `viffr.exe` launcher, and a per-user
background host. Its ZIP includes Node and Rust; neither toolchain is needed to
run a packaged installation. Windows source hosting remains opt-in with
`VIFFR_WINDOWS_PREVIEW=1`. The packaged installer records that opt-in for the
installed launcher.

The release executable uses Rust's [static C runtime linkage](https://doc.rust-lang.org/reference/linkage.html#static-and-dynamic-c-runtimes),
so a separate Visual C++ redistributable is not required for the keeper or launcher.

## Install and run

Use Windows 11 x64 and an ordinary user account. For the simplest setup, run
the Viffr Desktop `.exe` and open Viffr from the Start menu. It includes and
starts the local service automatically.

For a standalone service, download the Windows preview
ZIP from a matching [GitHub release](https://github.com/dkosawa/viffr/releases), or from a successful **Checks**
workflow on `main` (artifact `viffr-windows-preview`; needs a GitHub sign-in). Move the
extracted directory to a permanent location outside workspace data before
installing. From PowerShell in that directory:

```powershell
.\install.ps1
& "$env:LOCALAPPDATA\Viffr\bin\viffr.exe" status
```

The installer creates private storage, registers startup at sign-in, and starts
the service. Open **http://localhost:5173**. Git and AI CLI executables are
separate installations. Use a native `.exe`/`.com` CLI; `.cmd`, `.bat` and `.ps1`
shims are deliberately rejected until an argument-safe shim launcher exists.
If Windows blocks the unsigned download or PowerShell script, inspect the
package and follow your machine's security policy; the installer does not
change execution policy or disable Windows security controls.

If PowerShell reports that scripts are disabled, run the same setup directly
from the extracted package directory:

```powershell
$env:VIFFR_WINDOWS_PREVIEW = '1'
.\bin\node.exe .\viffr.mjs setup
```

To use a desktop window, install the `.exe` from the **Checks** workflow's
`viffr-desktop-windows-preview` artifact, then open **viffr** from the Start menu.
It connects to this same host, with the same workspaces and terminals. The host
still uses localhost internally; you no longer need to open a browser. Keep the
host package directory in place. See [desktop setup](desktop.md).

All installation files use `%LOCALAPPDATA%\Viffr`: configuration in
`config\service.json`, private workspace data in `data`, launcher in
`bin\viffr.exe`, and diagnostics in `logs\server.log`. Use
`.\install.ps1 --data-dir C:\your\new-data-directory` to select another new
private directory. Existing broad-access directories are rejected instead of
silently changing their permissions. Setup refuses an existing configuration.

```powershell
$viffr = "$env:LOCALAPPDATA\Viffr\bin\viffr.exe"
& $viffr stop
& $viffr start
& $viffr restart
& $viffr mcp --access read-only
```

Stop/restart affect the web/API host and preserve detached terminal keepers.
The native executable forwards argument arrays and MCP stdio directly to the
registered Node executable. It does not invoke a command shell. Use its full
path in MCP client configuration or add its directory to your user PATH.

`enable` writes the current user's `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
value named `Viffr`. Startup runs within that user's login session, not as a
Windows service account. **Sign-out and reboot can end live terminals.** There
is no unattended boot or sign-out persistence promise. To disable future
sign-in startup, disable Viffr in Windows Startup apps; `stop` only stops the
current host.

## Runtime and filesystem guarantees

Private files and directories receive owner/SYSTEM-only ACLs at creation.
The runtime rejects unexpected ownership, broad grants and reparse points.
Named pipes reject remote clients and require bearer authentication. A Job
Object contains the keeper before ConPTY or shell creation, including child
processes. Cleanup verifies the runtime marker and job identity, terminates
that job, waits for zero processes, and prevents delayed relaunch. It never
kills by a saved PID alone. Keeper failure closes the job and ends its children.

Remote drive and UNC paths are handled independently of the browser OS.
Directory listings retain inaccessible entries with an unavailable message;
opening or modifying them still reports the native permission error.
Linux/macOS socket names, keeper arguments and version-1 formats are unchanged.
Builds and upgrades do not migrate or stop existing terminals.

## Build from source

Install Node 24, Git and the Rust MSVC toolchain with Visual Studio C++ build
prerequisites. From a checkout:

```powershell
npm ci
npm run runtime:build
npm run check
node --test --test-isolation=none tests/integration/windows-runtime.test.ts tests/integration/windows-host.test.ts tests/integration/files.test.ts
$env:VIFFR_WINDOWS_PREVIEW = '1'
$env:WORKSPACE_DATA_DIR = Join-Path $env:LOCALAPPDATA 'Viffr\preview-data'
npm run host
```

Use a new private data directory. In another PowerShell at the same checkout,
run `npm run dev` and open its printed URL. For source-managed hosting, use
`npm run service -- init --checkout C:\path\to\source --data-dir C:\new-data`
then `npm run service -- install` and the installed executable's `enable` command.

## Validation scope

Native Windows CI exercises ACLs and junction rejection, authenticated IPC,
ConPTY input/output and resize, detached descendants, verified cleanup,
host-process replacement, native file operations, and managed start/stop/restart.
The installed launcher test also checks MCP stdio. Packaging CI builds a ZIP,
extracts it, and tests the bundled Node/Rust runtime, web/API, workspace creation
and graceful shutdown. Only successful jobs validate their exact commit.

Linux and macOS run their own native CI. A Windows cross-compile on Linux is
only a compile check. Real Windows sign-in startup, an interactive browser,
UNC network shares, case-sensitive volumes, and installer security prompts still
need machine acceptance. These are preview limits, not claims of verification.
