<div align="center">

<img src="apps/web/public/brand/icon-v1.png" alt="" width="96">

# Viffr

**A place to vibe and riff in an organized way.**

One browser workspace for your terminals, AI coding agents, files, notes and Git history.<br>
Close the tab, pick up your phone, and everything is still running.

[Quick start](#quick-start) · [User guide](docs/user-guide.md) · [MCP tools](docs/mcp.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

[![Checks](https://github.com/dkosawa/viffr/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/dkosawa/viffr/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

</div>

![A Viffr workspace with two terminals beside a Git graph](docs/images/workspace.webp)

> [!NOTE]
> Viffr is an early **alpha**, built for one person on their own computers. Linux is
> the main platform. macOS and Windows hosting are experimental.

## Why Viffr

Running several AI agents at once usually means a pile of terminal tabs, and
losing track of which one needs you. Viffr gives each project its own workspace,
shows them all on one dashboard, and runs every terminal in its own background
process, separate from the browser and the server.

- **Your work keeps running.** Close the browser, switch devices or restart the
  Viffr server; your terminals carry on.
- **Works with the agents you already use.** Codex, Claude Code, Antigravity and
  Grok CLI run in real terminals, with an optional Chat view on top.
- **Made for phones too.** Check on an agent, answer its question or dictate the
  next prompt from the sofa.
- **Agents can use it.** A built-in MCP server lets an AI open terminals, arrange
  windows, write notes and work with other agents.
- **It's yours.** Viffr runs on your computer, with no Viffr account or hosted
  service. Speech recognition is local by default.

## What's inside

| | |
| --- | --- |
| **Dashboard** | See every workspace and which terminals are busy, quiet or waiting for approval. |
| **Terminals** | Floating, snapping windows for shells and AI CLIs, plus [your own terminal types](docs/terminal-types.md). |
| **Chat view** | Read an agent's replies as a conversation, and switch to the raw terminal at any time. |
| **Dictation** | Speak prompts using built-in Whisper, or [choose another provider](docs/voice-prompts.md). |
| **Auto-approve** | Accept an agent's one-time approval prompts for a set time. [Off by default](docs/terminal-approvals.md). |
| **Files and editors** | Browse, preview, upload and download files; edit with Monaco and live Markdown. |
| **Git graph** | Explore branches, commits and diffs in [linked repositories](docs/repositories.md). |
| **Notes and viffs** | [Rich notes](docs/notes.md), and [shared logs](docs/viffs.md) that both you and your agents add to. |
| **Debates** | Have agents [argue a question](docs/debates.md) in rounds and record the verdict. |
| **Other machines** | Add [remote computers over SSH](docs/remote-machines.md) to the same dashboard. |

<table>
<tr>
<td width="62%"><img src="docs/images/dashboard.webp" alt="Dashboard with three workspaces and their terminals"></td>
<td width="19%"><img src="docs/images/phone-dashboard.webp" alt="The dashboard on a phone"></td>
<td width="19%"><img src="docs/images/phone-terminal.webp" alt="A terminal on a phone, with Dictate, Enter, Esc and Files buttons"></td>
</tr>
</table>

## Quick start

### Run from source

This is the way to get everything described here. You need:

- [Node.js 24](https://nodejs.org/) and Git
- Build tools: `build-essential` and `python3` on Ubuntu, or the Xcode Command
  Line Tools on macOS
- [Rust](https://rustup.rs/) 1.85 or later, for the terminal runtime

```bash
git clone https://github.com/dkosawa/viffr.git
cd viffr
npm ci                  # also downloads a 57 MiB English speech model
npm run runtime:build
npm run host            # leave this running
```

In a second terminal:

```bash
npm run dev
```

Open **http://localhost:5173** and create your first workspace. To use an AI
agent, install its CLI and sign in first; Viffr runs whatever is on your computer.

To skip the speech model, run `VIFFR_SKIP_WHISPER=1 npm ci`. To run Viffr in the
background and start it automatically, see [service setup](docs/service-modes.md).

### Install a release

Download [Viffr Desktop](docs/desktop.md) from
[GitHub Releases](https://github.com/dkosawa/viffr/releases) and open the app.
It includes the web dashboard and sets up the background service on first launch.

For a browser-only setup, the standalone service archive includes
Node, so there is nothing to compile. Verify the checksum, extract the archive
somewhere permanent, then run this inside it:

```bash
./install.sh
```

See [installation and upgrades](docs/releases.md),
[Windows setup](docs/windows-hosting.md) and the optional
[desktop app](docs/desktop.md).

### Platform support

| | Linux | macOS 15+ | Windows 11 x64 |
| --- | --- | --- | --- |
| Use it from a browser | Yes | Yes | Yes |
| Host terminals and files | Yes, x64 and ARM64 | Experimental | Opt-in preview |
| Delete a workspace that has terminals | Yes | Not yet | Opt-in preview |

[Platform details](docs/platforms.md) explains what has been tested where.

## Let your agents use Viffr

Viffr includes an [MCP](https://modelcontextprotocol.io/) server with 50 tools.
Open **Dashboard settings → MCP**, choose how much access to give, and copy the
configuration into your AI client. You can then ask for things like:

> Start Claude Code and Codex side by side in the Trail Finder workspace.
>
> Read what the API tests terminal says and add the cause to my notes.
>
> Debate whether we should drop SQLite, with yourself and Codex.

<img src="docs/images/mcp-settings.webp" alt="MCP settings listing the available tools" width="640">

Access is **full** by default, which includes typing into any terminal. Pick
**Read only**, or limit the connection to one workspace, for an agent you don't
want in control. See the [MCP guide](docs/mcp.md).

## Use it from your phone

Viffr only listens on your own computer. To reach it from elsewhere, connect it
to [Tailscale](https://tailscale.com/), a private network between your devices.
Go to **Dashboard settings → Remote access** and follow the
[phone setup guide](docs/remote-machines.md#private-browser-access-from-a-phone-with-tailscale).
You don't need to open any router ports.

## Security

**Anyone who can open your Viffr can run commands as you.** It is a tool for one
trusted person, not a shared or public server. Never expose its ports to the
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
  H -->|SSH| M["Viffr on another machine"]
  R1 --> S["Shell"]
  R2 --> C["Coding agent"]
```

Each terminal belongs to its own small Rust process, so restarting the server
doesn't stop it. The interface is React and TypeScript. Read the
[architecture](docs/architecture.md) or the
[terminal runtime design](docs/terminal-runtime.md) for more.

## Contributing

Bug reports, ideas and pull requests are welcome. Testing on macOS and Windows is
especially useful. Start with [CONTRIBUTING.md](CONTRIBUTING.md), and run this
before you send a change:

```bash
npm run check
```

To add an app, file viewer or repository tool, see the
[extension guide](docs/extensions.md).

## License

[Apache-2.0](LICENSE). Dependencies keep their own licenses, listed in the
[third-party notices](apps/web/public/third-party-notices.txt).

Viffr is an independent project. It is not affiliated with or endorsed by OpenAI,
Anthropic, Google, xAI or Tailscale, whose names and logos belong to them.
