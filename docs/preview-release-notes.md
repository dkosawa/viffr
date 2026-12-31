Viffr preview: a place to vibe and riff in an organized way.

The desktop app now uses Electron for responsive terminals and ships as
separate installers: Linux `.deb`, macOS `.dmg` (ad-hoc signed, not notarized)
and Windows `.exe` (client only; connect through an SSH tunnel). Full
Linux/macOS archives install the independent local service and web UI.
Headless service-only downloads remain separate.

Includes workspace dashboards, persistent terminal keepers, Monaco editors and
diffs, file browsing, Git history tools, rich searchable Notes and Notes MCP tools.

The dashboard now combines local and remote workspace cards. Add remote
machines under Machines and choose their destination when creating a workspace.
Separate `viffr-service` archives omit the frontend for headless Linux servers;
install one there, then connect from your local dashboard over SSH. Both hosts
need the updated machine-connection protocol. See `docs/remote-machines.md`.

Download the full `viffr` or headless `viffr-service` archive for your host:

| Host | Filename suffix |
| --- | --- |
| Linux Intel/AMD, Ubuntu 24.04 or compatible glibc system | `linux-x64.tar.gz` |
| Linux ARM64, Ubuntu 24.04 or compatible glibc system | `linux-arm64.tar.gz` |
| macOS 15+, Intel (experimental) | `darwin-x64.tar.gz` |
| macOS 15+, Apple Silicon (experimental) | `darwin-arm64.tar.gz` |

Node 24 and the independent Rust terminal runtime are included; new terminals
no longer require the native Node `pty.node` module. Existing Node terminal
keepers stay alive through application updates. Runtime builds are installed
separately and affect new terminals only. No clone or npm install
is required. Verify the adjacent SHA-256 checksum, extract to a permanent folder
outside workspace data, then run `./install.sh` inside it. On macOS you can also
double-click **Install Viffr.command**. Open **Viffr** from the Linux application
menu or `~/Applications/Viffr VERSION.app` on macOS. Browser access remains at
http://localhost:5173. Add a service-only installation from another dashboard.
Installation is per user; do not use sudo. See the included
`docs/releases.md` for service setup, development mode, upgrades and recovery.

The macOS app is ad-hoc signed, not Developer ID signed or notarized. macOS may
require explicit approval of downloaded executables. Mac LaunchAgents require
a desktop login and do not promise logout persistence. Deleting workspaces with
terminal records is unavailable on macOS pending verified process cleanup.

Closing the desktop app or browser leaves the server running. Reboots cannot preserve live
terminal processes. Layouts and the workspace catalog now persist on the host.
After upgrading, restart the host and refresh the original browser/profile to
import its old catalog/layouts. Original browser data stays as a backup; drafts
and appearance preferences remain browser-local. See `docs/workspace-persistence.md`.
Back up important work. The app runs with your OS user's file and terminal
permissions; keep it on loopback and use SSH tunneling for remote access.

Git, Codex and Claude Code are installed separately. Apache-2.0 applies to Viffr;
the archive includes third-party licenses, Node/Rust notices and a dependency SBOM.
