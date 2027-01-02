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
ZIP from a matching [GitHub release](https://github.com/dkosawa/viffr-releases/releases), or from a successful **Checks**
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

If you installed the ZIP first and later want a dedicated window, download
[Viffr Desktop](https://viffr.com/#download-windows). It connects to your
existing host with the same workspaces and terminals. Keep the extracted
host directory in place. See [desktop setup](desktop.md).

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

## Windows startup modes

Choose a mode in the Windows Desktop installer. When upgrading, **Keep my
current startup setting** is selected by default. Silent installs preserve the
current choice. Open Desktop after installing to finish setup. To change the
setting later, press **Alt** and choose **Viffr → Windows startup**.

| Mode | What happens | Best for |
| --- | --- | --- |
| **Personal** (default) | Viffr starts at sign-in. Closing Desktop leaves the service running. Signing out can end your sessions. | A PC you normally use while signed in |
| **Always On** (preview) | Windows Task Scheduler starts the host under your usual Windows account at boot, before interactive sign-in. The host runs in a separate session through sign-out. | A dedicated, trusted PC that you reach from another device |

**Use Always On only on a trusted machine.** Local accounts that can access
the loopback dashboard may be able to run commands as you while you're signed
out. Review [security and device access](../SECURITY.md) first. Neither option
enables remote access. Set up [private access](remote-machines.md) separately
and keep the PC awake. For Tailscale, [enable unattended mode](https://tailscale.com/kb/1088/run-unattended)
on Windows if you need to reach the machine before signing in.

Choose **Always On** in the installer and open Desktop as your regular user.
Approve Windows Task Scheduler and enter your **Windows account password**
in the Windows prompt. A Hello PIN won't work. Windows manages the credentials.
Viffr never reads them. Passwordless accounts and policies that prohibit batch
logon may require Personal mode.

In Desktop builds after Alpha 6, the installer choice is enough. Desktop
restarts just the local Viffr service, checks the dashboard and verifies that
the scheduled task is running. **No Windows restart is required.** Connected
devices may briefly reconnect. Terminals started before the switch can still
belong to your sign-in session and end at sign-out. Start new terminals after
the switch for unattended work.

If activation fails, Desktop tries to restore access in your current session
and reports the problem. Open **Viffr → Windows startup** to retry or return
to Personal. An idle Always On task from Alpha 6 can also be started here.
The original Alpha 6 installer schedules the change for the next boot.

To test boot startup later, save work before restarting Windows. A reboot ends
live terminals. At the sign-in screen, open your private dashboard from a
previously connected device. Tools that need desktop prompts or mapped drives
may behave differently before sign-in.

The scheduled task is named `Viffr-AlwaysOn-<Windows user SID>`. You can inspect
its Last Run Result in Task Scheduler. The task uses limited permissions and
runs the registered launcher in the foreground. Viffr does not install a
LocalSystem service. The usual per-user startup entry remains in place.
If your password changes, switch back to Personal and set up Always On again.
Switch to Personal before removing Viffr if you want to remove the boot task.
Removing Desktop alone leaves the service and its startup configuration in place.

For a new Alpha 6 launcher, use `viffr.exe startup status`, `viffr.exe startup
always-on` or `viffr.exe startup personal`. For a Desktop upgrade from an
earlier release, use the Desktop menu first. Enabling Always On updates the
installed launcher script if needed. The launcher keeps the original Node
executable and data directory.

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
