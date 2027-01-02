<div align="center">

<img src="apps/web/public/brand/icon-v1.png" alt="" width="96">

# Viffr

**A place to vibe and riff in an organized way.**

Viffr runs on your computer and puts your terminals, AI agents, files and notes on one dashboard.<br>
Work across machines from the desktop app, a browser or your phone.

[**Download Viffr**](#download-viffr) · [Video tours](https://viffr.com/#demos) · [User guide](docs/user-guide.md) · [MCP tools](docs/mcp.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

[![Checks](https://github.com/dkosawa/viffr/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/dkosawa/viffr/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

</div>

![Viffr dashboard with Moon Hop on this computer, Stock Scout on Linux Lab and Family Letters waiting for input on Studio Mac](docs/images/dashboard.webp)

*Three projects on three computers. Codex is adding a jump to Moon Hop, Claude Code is checking Stock Scout’s numbers, and Family Letters needs help with three dates.*

## Download Viffr

**Most people only need Viffr Desktop.** It includes the app and the background
service that runs your workspaces. Open the app once to set up the service.
You can then use the same dashboard in the app or at [localhost:5173](http://localhost:5173).

[Browse downloads on viffr.com](https://viffr.com/#download) · [Alpha 7 release and SHA-256 checksums](https://github.com/dkosawa/viffr-releases/releases/tag/v0.1.0-alpha.7) · [All releases](https://github.com/dkosawa/viffr-releases/releases)

| Computer | Desktop · recommended | Service · browser only | Remote host |
| --- | --- | --- | --- |
| macOS 15+ · Apple silicon | [Desktop .dmg](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-desktop-0.1.0-alpha.7-mac-arm64.dmg) | [Browser tar.gz](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-0.1.0-alpha.7-darwin-arm64.tar.gz) | [Headless tar.gz](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-service-0.1.0-alpha.7-darwin-arm64.tar.gz) |
| macOS 15+ · Intel | [Desktop .dmg](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-desktop-0.1.0-alpha.7-mac-x64.dmg) | [Browser tar.gz](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-0.1.0-alpha.7-darwin-x64.tar.gz) | [Headless tar.gz](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-service-0.1.0-alpha.7-darwin-x64.tar.gz) |
| Windows 11 · Intel or AMD x64 | [Desktop .exe](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-desktop-0.1.0-alpha.7-win-x64.exe) | [Browser ZIP](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-0.1.0-alpha.7-win32-x64.zip) | [Headless ZIP](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-service-0.1.0-alpha.7-win32-x64.zip) |
| Ubuntu 24.04 · Intel or AMD x64 | [Desktop .deb](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-desktop-0.1.0-alpha.7-linux-amd64.deb) | [Browser tar.gz](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-0.1.0-alpha.7-linux-x64.tar.gz) | [Headless tar.gz](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-service-0.1.0-alpha.7-linux-x64.tar.gz) |
| Ubuntu 24.04 · ARM64 | [Desktop .deb](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-desktop-0.1.0-alpha.7-linux-arm64.deb) | [Browser tar.gz](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-0.1.0-alpha.7-linux-arm64.tar.gz) | [Headless tar.gz](https://github.com/dkosawa/viffr-releases/releases/download/v0.1.0-alpha.7/viffr-service-0.1.0-alpha.7-linux-arm64.tar.gz) |

These are **0.1.0-alpha.7** packages. Linux is the primary platform. macOS and Windows hosting are experimental. Back up important work before upgrading.

**New in Alpha 7** · Switch Windows startup modes without rebooting.
Choose **Personal** to start at sign-in or **Always On** to run before
sign-in and after sign-out. Desktop applies your choice and checks that
the same dashboard comes back online.

### Which download do I need?

- **Desktop** (`viffr-desktop-…`) gives you a dedicated window, app icon and microphone access for dictation. It sets up the full local service at first launch and normally starts it at sign-in. Desktop also upgrades an older registered full service on this computer. Closing the window or removing the app leaves the service in place.
- **Viffr Service for browser use** (`viffr-…` archive) runs the same service and web dashboard without installing the desktop app. You can create workspaces, run agents, edit files, dictate prompts and connect other machines from your browser.
- **Remote host** (`viffr-service-…` archive) runs terminals and stores files on another machine. It has no local web dashboard. Connect it through **Machines** on a computer running Desktop or the browser package. See [remote machines](docs/remote-machines.md).

All three include Node.js, the terminal runtime and built-in English dictation.
Install Git separately on each machine where you use it. If Codex, Claude Code,
Antigravity or Grok is missing, choose it in **Add terminal** and Viffr walks you
through installing it. Sign in with each tool’s own account.

### Install Desktop

Choose the file for your computer above. Before installing, [verify the download](#verify-your-download).

| Platform | Steps |
| --- | --- |
| macOS | Check **Apple menu → About This Mac** for your chip. Open the `.dmg`, drag Viffr to Applications and launch it. This preview is ad-hoc signed and has no Apple notarization. |
| Windows | Run the unsigned `.exe` as your regular user, choose a startup mode and open Viffr from Start. Upgrades default to keeping your current setting. |
| Ubuntu | Run `uname -m` to check your processor. Choose x64 for `x86_64` or ARM64 for `aarch64`. In the download folder run `sudo apt install ./viffr-desktop-0.1.0-alpha.7-linux-*.deb`, then open Viffr from Applications as your regular user. |

On the dashboard, select **+ New workspace**, name your project and open a shell or an installed agent. Closing the window leaves terminals running while the computer stays on and the user session remains active.

**Windows startup** · Choose Always On only on a trusted PC. Open Desktop,
approve Windows Task Scheduler and enter your Windows account password
in the Windows prompt. A PIN won't work. Keep the PC awake and set up
remote access separately. Other local users may have access while you're
signed out. Terminals opened before switching can end at sign-out.

To change modes later, press **Alt** in Desktop and choose **Viffr → Windows
startup**. If a task is scheduled but inactive, select **Start Always On now**.
[Windows startup guide](https://github.com/dkosawa/viffr/blob/v0.1.0-alpha.7/docs/windows-hosting.md#windows-startup-modes).

### Install a standalone archive

For browser-only or headless use, extract the archive into a permanent folder
outside your workspace data. Keep this folder in place. From inside it, run
`./install.sh` on Linux or macOS, or `.\install.ps1` in Windows PowerShell as
your regular user. For the browser package, open [localhost:5173](http://localhost:5173).
For the headless package, add the machine from your other dashboard.

### Verify your download

Download the matching `.sha256` file from the [release page](https://github.com/dkosawa/viffr-releases/releases/tag/v0.1.0-alpha.7) into the same folder. Replace `FILE` with the full name of the installer or archive, including its extension.

- On Linux, run `sha256sum -c FILE.sha256`.
- On macOS, run `shasum -a 256 -c FILE.sha256`.
- On Windows, run `Get-FileHash .\FILE -Algorithm SHA256` in PowerShell and compare the hash to the first value in `FILE.sha256`. Capitalization doesn’t matter.

If the hashes differ, discard that download.

### Already have Viffr?

**Desktop** · Back up important work, close the old Desktop window and install
Alpha 7. Open Viffr and leave the window open until the dashboard appears.
Desktop checks your registered full service and upgrades an older release,
even when it is already running. Other devices may briefly disconnect.

Open **Dashboard settings → About** and check that Viffr Service and Viffr
Desktop both show `0.1.0-alpha.7`. Keep previous release folders in place
for the launcher and running terminals. If the new service fails to start,
Desktop tries to restore the previous release.

**Manual upgrades** · Use the instructions below for a standalone browser
installation. Desktop skips development checkouts, remote and headless hosts,
unknown versions, and legacy installations with a separately configured dashboard.

**Windows 11** · To update an existing full service, back up your work, then
download and verify the **Browser ZIP** above. Extract it into a new permanent
folder outside your workspace data. Open PowerShell in the extracted folder
containing `viffr-release.json` and run the following as your regular user.

```powershell
& "$env:LOCALAPPDATA\Viffr\bin\viffr.exe" mode release --source (Get-Location).Path
```

This switches the registered service and restarts it. Keep the old folder while
its terminals are running. Reopen Desktop or refresh your browser, then check
**Dashboard settings → About**. The launcher can still be an earlier version.

**Linux and macOS** · Follow the [service upgrade guide](docs/releases.md#upgrades-and-development).
See also [Desktop setup](docs/desktop.md)
and [Windows setup](docs/windows-hosting.md).

## Why Viffr

Start Claude Code on a laptop, run tests on a Linux server and check both
from your phone. Each workspace stays on the computer you chose for it.
The dashboard shows which agents are working and which need your input.

![Space Station workspace with Codex chat, an orbital plot, ground station status and a signal monitor](docs/images/workspace.webp)

*Inside the Space Station demo, Codex finds the next relay window while three terminals track the simulated flight.*

- **Your work keeps running.** Close the browser, switch devices or restart the
  Viffr server. Your terminals carry on.
- **Works with the agents you already use.** Codex, Claude Code, Antigravity and
  Grok CLI run in real terminals, with an optional Chat view on top.
- **Made for phones too.** Check on an agent, answer its question or dictate the
  next prompt from the sofa.
- **Agents can use it.** A built-in MCP server lets an AI open terminals, arrange
  windows, write notes and work with other agents.
- **It's yours.** Viffr runs on your computer, with no Viffr account or hosted
  service. Speech recognition is local by default.

## What's inside

| Feature | What you can do |
| --- | --- |
| **Dashboard** | See every workspace and which terminals are busy, quiet or waiting for approval. |
| **Terminals** | Floating, snapping windows for shells and AI CLIs, plus [your own terminal types](docs/terminal-types.md). |
| **Chat view** | Read an agent's replies as a conversation, and switch to the raw terminal at any time. |
| **Dictation** | Speak prompts using built-in Whisper, or [choose another provider](docs/voice-prompts.md). |
| **Auto-approve** | Accept an agent's one-time approval prompts for a set time. [Off by default](docs/terminal-approvals.md). |
| **Files and editors** | Browse, preview, upload and download files, and edit with Monaco and live Markdown. |
| **Git graph** | Explore branches, commits and diffs in [linked repositories](docs/repositories.md). |
| **Notes and viffs** | [Rich notes](docs/notes.md), and [shared logs](docs/viffs.md) that both you and your agents add to. |
| **Debates** | Have agents [argue a question](docs/debates.md) in rounds and record the verdict. |
| **Other machines** | Add [remote computers over SSH or Tailscale](docs/remote-machines.md) to the same dashboard. |

## From a question to a saved report

In this Stock Scout example, two fictional companies report very different
cash flows. Ask Codex to back out a customer advance, then save the comparison,
source notes and data in a Viff. Open it beside the terminal to check the numbers.

![Stock Scout with Codex chat and a cash flow chart beside the Watchlist Viff, including source files and the adjusted comparison](docs/images/stock-scout.webp)

## Let your agents use Viffr

Viffr includes an [MCP](https://modelcontextprotocol.io/) server for working with your projects.
Open **Dashboard settings → MCP**, choose how much access to give, and copy the
configuration into your AI client. Try these prompts.

> Start Claude Code and Codex side by side in the Stock Scout workspace.
>
> Read what the API tests terminal says and add the cause to my notes.
>
> Ask Codex to debate you on whether we should replace SQLite. Save the verdict in a viff.

<details>
<summary>View the MCP settings and available tools</summary>

<img src="docs/images/mcp-settings.webp" alt="MCP settings listing the available tools" width="640">

</details>

Access is **full** by default, which includes typing into any terminal. Pick
**Read only**, or limit the connection to one workspace, for an agent you don't
want in control. See the [MCP guide](docs/mcp.md).

## Use it from your phone

Open Stock Scout from the dashboard and switch between **Chat** and **Terminal**
in the same Codex session. Read the saved Viff while the project stays on its
Linux host. Tap any screenshot to enlarge it.

<p align="center">
<a href="docs/images/phone-dashboard.webp"><img src="docs/images/phone-dashboard.webp" width="24%" alt="Stock Scout on Linux Lab with active Claude Code and Codex sessions"></a><a href="docs/images/phone-terminal.webp"><img src="docs/images/phone-terminal.webp" width="24%" alt="Codex chat on a phone showing the follow-up question about the customer advance"></a>
<a href="docs/images/phone-terminal-view.webp"><img src="docs/images/phone-terminal-view.webp" width="24%" alt="Codex in Terminal view running the cash flow comparison and saving Watchlist.viff"></a><a href="docs/images/phone-viff.webp"><img src="docs/images/phone-viff.webp" width="24%" alt="Watchlist report on a phone with the cash flow table and two attached files"></a>
</p>

Viffr only listens on your own computer. To reach it from elsewhere, connect it
to [Tailscale](https://tailscale.com/), a private network between your devices.
Go to **Dashboard settings → Remote access → Tailscale** and follow the
[phone setup guide](docs/remote-machines.md#private-browser-access-from-a-phone-with-tailscale).
You don't need to open any router ports.

## Security

**Anyone who can open your Viffr can run commands as you.** Keep access
limited to your own trusted devices. Never expose its ports to the
internet or a local network. Read [SECURITY.md](SECURITY.md) for how access is
protected and how to report a problem privately.

## Good to know

- Terminals survive closing the browser and restarting Viffr. They do not survive
  a reboot.
- Agent status and Chat are worked out from what's on the terminal screen, so a
  CLI update can confuse them. The Terminal view always shows the real thing.
- Deleting a file in Viffr is permanent.

The [user guide](docs/user-guide.md#persistence-and-limits) has the full list.

## How it works

```mermaid
flowchart LR
  B["Browser or desktop app"] --> H["Viffr server<br/>(Node.js)"]
  A["AI client"] -->|MCP| H
  H --> R1["Terminal process<br/>(Rust)"]
  H --> R2["Terminal process<br/>(Rust)"]
  H -->|SSH or Tailscale| M["Viffr on another machine"]
  R1 --> S["Shell"]
  R2 --> C["Coding agent"]
```

Each terminal belongs to its own small Rust process, so restarting the server
doesn't stop it. The interface is React and TypeScript. Read the
[architecture](docs/architecture.md) or the
[terminal runtime design](docs/terminal-runtime.md) for more.

## Contributing

**Feature requests, bug reports and even a quick “this looks odd” are welcome.**
[Open an issue](https://github.com/dkosawa/viffr-releases/issues/new) and tell us what you saw or what you’d like Viffr to do.
No code, pull request or proposed fix needed. If you can share steps to reproduce
a problem, they help, but it’s fine if you only saw it once.

**Vibe-coded improvements and bug fixes are greatly appreciated.** We welcome
AI-generated and AI-assisted pull requests. Please review the code, test it
and tell us what changed for the user, how you tested it and which platforms
you tried. A small fix with a clear example is a great first contribution.

[Contribution guide](CONTRIBUTING.md) · [Report a security issue privately](SECURITY.md)

### Run from source

For development, install Git, [Node.js 24](https://nodejs.org/), [Rust](https://rustup.rs/) 1.85 or newer, and your platform’s build tools. On Ubuntu install `build-essential` and `python3`. On macOS use the Xcode Command Line Tools. See the [Windows hosting guide](docs/windows-hosting.md) for the Windows preview.

Use a development machine with ports 4317 and 5173 available. If you already
run the installed service, read [service modes](docs/service-modes.md) before switching.

```bash
git clone https://github.com/dkosawa/viffr.git
cd viffr
npm ci
npm run runtime:build
npm run host
```

Leave the host running. Open another terminal in the same folder, run
`npm run dev` and visit [localhost:5173](http://localhost:5173).
Run `npm run check` and `npm run build` before submitting a pull request.

To add an app, file viewer or repository tool, see the
[extension guide](docs/extensions.md).

## License

Viffr’s original code and documentation use the [Apache License 2.0](LICENSE).
See [NOTICE](NOTICE) for attribution and [REUSE.toml](REUSE.toml) for the
license of each file. Keep the applicable notices with redistributed copies.

Third-party software, fonts and logos retain their own terms. See the
[third-party notices](apps/web/public/third-party-notices.txt),
[font licenses](apps/web/public/licenses/fonts.txt) and
[licensing guide](docs/legal.md) for details.

Viffr is an independent project. It is not affiliated with or endorsed by OpenAI,
Anthropic, Google, xAI or Tailscale, whose names and logos belong to them.
