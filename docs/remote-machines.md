# Remote machines and headless services

The desktop opens the local Viffr dashboard automatically. Use **+ New workspace → Machine → Connect another machine…** to add another
computer, or manage saved connections under **Machines**. Each workspace card shows its machine;
**New workspace** lists this computer, saved machines and the option to add a new one. Files, shells, Notes,
repository links and window layouts live on the selected machine. A remote
workspace does not copy its files or run its shell on the dashboard computer.

The local computer needs the full Viffr service for its dashboard, whether opened
in the desktop app or a browser. Remote machines can run either the full distribution or
the service-only distribution. Both sides need this version's machine connection
protocol. On first launch, Desktop sets up the local service if needed.
Desktop can update an older registered local dashboard service. Install and upgrade each remote
service on its own computer.

## Install on a headless Linux machine

Choose the `viffr-service-VERSION-linux-ARCH.tar.gz` archive, verify its checksum,
and extract it into a permanent directory outside workspace data. Run:

```bash
./install.sh
loginctl enable-linger "$USER"
```

The service-only archive includes Node, the Rust terminal runtime and server
dependencies. It omits the web application, desktop app, React, Monaco and Vite. It
requires no desktop login, GUI libraries or compilation on the destination.
Linux still needs a working systemd user manager, a supported glibc environment
and SSH access. Git and AI command-line tools are installed/authenticated
separately under the service account. Lingering may require system authorization.
See [release installation](releases.md) for platform and upgrade requirements.

The installer detects the service-only distribution automatically. For a source
checkout, `viffr init ... --headless` selects the same API-only mode. A full
release also accepts `./install.sh --headless`; that suppresses its UI but does
not remove files from the full archive. Existing configuration is never silently
replaced. The optional configuration field `interface: "headless"` persists
across mode changes; absent that override, service-only releases infer headless
mode from their release manifest.

The API gateway still listens on loopback port **5173**; port **4317** remains
the private authenticated host API. Opening `/` on a service-only gateway returns
a message explaining that it has no UI. Keep both listeners private and forward
the gateway through SSH. No remote bearer token needs to be copied to clients.

## Add the machine to your dashboard

These steps use SSH. To use Tailscale instead, see
[Connect hosts through Tailscale](#connect-hosts-through-tailscale).

1. Open **+ New workspace**, choose **Connect another machine…**, and enter a
   friendly name, IP address/hostname (or SSH config alias), and SSH username.
   The username may be omitted when configured in SSH. Advanced settings contain
   the SSH port (22 by default) and remote Viffr gateway port (5173 by default).
2. Choose **Save and connect**. Viffr starts and owns the SSH tunnel. On first use,
   verify the displayed SSH fingerprint with the machine’s owner, then choose
   **Trust and continue**. A changed known host key is rejected by OpenSSH.
3. Enter a password, key passphrase or verification code if SSH requests one.
   Existing SSH keys and agents are used automatically. Sign-in responses are
   kept in memory only and never saved in Viffr’s connection settings.
   If the remote computer [requires approved devices](browser-accounts.md), Viffr
   then shows an eight-digit code. Enter it there under **Dashboard settings →
   Devices → Approve a device**. This is needed once per connection; the other
   computer must run a Viffr version that supports approving computers.
4. Once connected, create a workspace or select an existing remote workspace and
   choose **Connect workspace**. Only workspaces you choose appear on this
   dashboard; newly discovered remote workspaces are not imported automatically. The machine is saved under its friendly name and is available
   next time. Choose **Reconnect** for a disconnected or failed connection, or
   **Connect another machine…** to save a different one.

Use **Machines → Workspaces on this dashboard** to change a saved selection.
For an older connection that currently shows everything, choose **Clear selection**,
check the workspace(s) you want, and **Save workspace selection**. Existing
connections retain their current cards until you make a selection. Choosing an
existing workspace from **New workspace** converts an older all-workspaces
connection to an explicit selection. New workspaces created through the
connection are added to the selection automatically. Hiding a workspace does
not delete files, layouts, terminals or conversations. This is a dashboard
preference, not a remote account authorization boundary.

The local Viffr host requires OpenSSH and the updated packaged Rust runtime for
in-app prompts. On Windows, the native Windows OpenSSH client is preferred; if
missing, Viffr explains how to install the Optional Feature. Linux and macOS use
the installed OpenSSH client. Neither a separate terminal window nor a manually
created tunnel is required. Viffr must already be installed and running remotely,
and the machine must be reachable over SSH.

SSH config aliases can provide identity files and jump hosts. The form's SSH
port explicitly overrides an alias's port; enter its configured port when it is
not 22. An SSH agent in an interactive terminal is not necessarily available to a
background user service. Unknown host keys require explicit approval; approved
keys are remembered by OpenSSH in its normal known-hosts file. Credentials are
transferred through an authenticated loopback prompt broker and the native
helper’s stdout pipe, never command-line arguments or saved files.

**Connect through → A tunnel I already run** is available for
users who already manage their own forwarding. Set its existing local forwarded
port and the remote Viffr port. The default managed flow creates its own loopback
forward automatically.

## Disconnects, identity and persistence

Offline cards stay visible using the last known remote catalog. Opening or
deleting an offline workspace is disabled. Disconnect closes Viffr's own tunnel;
Forget removes the dashboard connection. Neither action deletes remote files or
stops remote terminals. A user-managed tunnel remains the user's responsibility.
Enabled connections are restored when the dashboard loads. Temporary network or
remote-service failures retry automatically while the dashboard polls, with a
delay increasing to 30 seconds between attempts. A remote web-service outage
preserves an authenticated SSH tunnel. If SSH itself disconnects, a replacement
connection may require a password again; Viffr does not save passwords. Rejected
credentials, cancelled or expired sign-in, host-key changes, and incompatible or
changed remote identities wait for your input instead of repeatedly signing in.

Choose **Reconnect** directly on an offline workspace card to retry immediately.
The card shows **Reconnecting** or **Sign-in required** as appropriate; its
connection dialog accepts passwords, verification codes and host-trust prompts.
Once online, choose **Open workspace**. Explicitly disconnected machines remain
disconnected until you reconnect them. Normal
local service shutdown closes its managed tunnels; abrupt process termination
can leave an SSH process requiring manual cleanup.

The first successful connection pins the remote host's persistent identity.
Every subsequent workspace request includes that identity, and the remote host
checks it before performing the operation. A reused forwarded port cannot silently
redirect a saved workspace to another Viffr host. Verify a deliberately replaced
server before forgetting and adding its connection again. SSH host-key checks
provide transport authentication; the Viffr identity is an additional routing
check, not a replacement for SSH authentication.

Each connection to a computer that requires approval has its own random key,
stored in `connections.json` and never sent to a browser. The remote computer
stores only its digest. Forgetting a connection deletes the local key; remove the
computer from the remote device list as well to withdraw its approval there.

Connection settings, last known catalogs and the mixed dashboard order are stored
in `connections.json` in the local service's private data directory. Each remote
catalog and layout remains in that remote service's `workspace-state.json`.
Browser resource identities include connection, host and workspace IDs, so equal
workspace IDs on different hosts do not share layouts, models or draft caches.
Forgetting/re-adding a connection creates a new connection identity; export any
unsaved browser drafts before doing that. The local gateway forwards only
workspace API groups, never another host's machine-management API.

## Connect hosts through Tailscale

Two full Viffr hosts can connect directly over your tailnet, without SSH. The
remote computer uses the same private gateway as phone access:

1. On the remote computer, set up [Tailscale access](#private-browser-access-from-a-phone-with-tailscale)
   and check that its `https://….ts.net` address opens from another device.
2. On this computer, choose **Connect another machine…**, set **Connect through**
   to **Tailscale**, and enter that address.
3. If the remote computer requires approved devices, enter the eight-digit code
   there under **Dashboard settings → Devices**. Otherwise its allowed Tailscale
   account decides who can connect, and that account gets full access.

Workspaces, files, terminals and reconnecting then work as they do over SSH.
Traffic goes only to the saved `.ts.net` name over HTTPS with a verified
certificate. The remote gateway still checks the Tailscale identity and origin
of every request and rejects Funnel traffic. A computer signed in to Tailscale
with a tag has no user identity, so it cannot connect this way; use SSH. Only
the connecting computer needs to reach the other one, and connecting in one
direction does not grant access in the other.

A Viffr version without this feature cannot read a `connections.json` that
contains a Tailscale connection. It reports the problem and preserves the file;
forget Tailscale connections before going back to an older version.

## Private browser access from a phone with Tailscale

The optional Tailscale gateway lets Chrome, Safari or another browser reach an existing
full Viffr service over home Wi-Fi or cellular. It does not install an iOS app,
add push notifications or dedicated approval controls, or provide a mobile-specific
terminal layout. It requires the full web interface: a service-only installation
cannot render the phone dashboard. You can reach configured headless machines
through the full service's dashboard.

This gateway is Tailscale-specific: it requires a `.ts.net` HTTPS origin and
Tailscale Serve's authenticated user headers. A different VPN or reverse proxy
is not a drop-in replacement. Viffr's local desktop/browser access and SSH
machine connections remain independent of Tailscale.

### Set up the host and phone

Install [Tailscale](https://tailscale.com/download) on the host and phone and sign
in with the same account. On iPhone, allow its VPN configuration and connect.
The commands below show the Linux host setup; this gateway has not been
verified on a native Windows or macOS host. Find
the host's HTTPS name and your exact login with `tailscale status --json`
(`Self.DNSName`, without its trailing dot, and the matching `User.LoginName`).
The login can be an email address or a provider identity such as `name@github`.

On the host computer, open **Dashboard settings → Remote access → Tailscale** in Viffr:

1. Turn on **Allow access through Tailscale**.
2. Enter the host's **Tailscale HTTPS address** and **Allowed Tailscale account**.
   With device approval on, the account is asked for only during first setup.
3. Keep the default gateway port, **5180**, or choose an unused port under
   **Advanced**. It must differ from the web and API ports.
4. Click **Save**, then run the displayed Serve command on the host.

Saving applies immediately without restarting the service or terminals. The
gateway status means Viffr is listening locally; it does not verify Tailscale
installation, HTTPS consent or Serve configuration. Those steps still happen on
the host. From the phone, these settings are read-only; use the host's local
dashboard to change them. Manual `npm run host` / `npm run dev` processes do not
provide this setting; run the updated managed service.

Turning access off closes the gateway immediately and remembers the address,
account and port for next time. Existing phone connections disconnect, while
terminal processes continue running. Invalid settings, occupied ports and failed
configuration writes preserve the working gateway. If another window or CLI
changes configuration, reload settings or restart the service as directed before
trying again.

The CLI is also available for setup:

The managed Viffr service must use a source checkout or release containing the
gateway. For source development, follow [service setup](service-modes.md) to
select that checkout first. Run the following from its repository directory
(where `package.json` lives), replacing the example origin and login with yours.
Use only the HTTPS origin, with no path or trailing slash:

```bash
npm run service -- tailscale --origin https://computer.tail123.ts.net --login owner@example.com
```

For a packaged installation containing this feature, run from the extracted
release directory and use `./bin/node ./viffr.mjs` in place of
`npm run service --`. Older installed launchers may not recognize `tailscale`;
update the service and use the matching CLI. This writes the optional `tailscale` configuration
(`origin`, `login`, `port`, default 5180, and optional `enabled`; absent means
enabled for compatibility) and restarts only the application service.
Existing terminal keepers remain running. The gateway binds **127.0.0.1 only**.
Its port must differ from both existing service ports. If you choose another port
with `--gateway-port`, use that port in the Serve command too. Then configure Serve
on the host (no router port forwarding is needed):

```bash
sudo tailscale serve --bg --https=443 http://127.0.0.1:5180
```

Complete Tailscale's HTTPS consent if prompted. This command shares Viffr within
the private tailnet. Use **Serve**, not Funnel. Check `tailscale serve status`,
then open the HTTPS address on the phone with Tailscale connected. Test on Wi-Fi
first, then turn Wi-Fi off and reload over cellular. The host must stay awake
and connected. A new HTTPS browser origin has separate editor drafts and browser
preferences; the host workspace catalog and terminal identities are shared.

### Add an iPhone Home Screen shortcut

1. In Chrome on the iPhone, open your configured HTTPS address.
2. Tap **Share** beside the address bar, then **Add to Home Screen**.
3. Name the shortcut **Viffr** and tap **Add**.

The shortcut still needs Tailscale connected and the host awake with its service
running. See [Google's Chrome instructions](https://support.google.com/chrome/answer/15085120?co=GENIE.Platform%3DiOS&hl=en).

### Troubleshooting

- **`npm` cannot find `package.json`:** change to the Viffr source checkout before
  running the source CLI command.
- **The private URL does not connect:** confirm both devices are connected to
  Tailscale, the host is awake, and `tailscale serve status` forwards HTTPS to
  `http://127.0.0.1:5180` (or your chosen gateway port). Complete HTTPS consent if
  prompted. Use the configured `.ts.net` URL, rather than a raw IP address.
- **403 / configured account required:** check the exact `User.LoginName` and
  HTTPS origin configured in Viffr. The phone must use that account; tagged or
  identity-less devices are not accepted.
- **502 / web service unavailable:** check that the full Viffr service is running
  and its local dashboard opens on the host. A service-only package has no UI.

### Access policy and disabling access

The gateway checks the exact Host, HTTPS forwarding marker and authenticated
`Tailscale-User-Login` supplied by Serve on **every** HTTP/asset/websocket request.
Other users, identity-less/tagged devices and Funnel traffic are rejected.
Writes and websocket handshakes also require the exact configured Origin.
The gateway marks requests as remote; the host rejects settings changes through
this entry point even if a client tries to supply a different access marker.
After validation, the gateway translates Host/Origin for the existing local web
service, strips identity/authorization forwarding headers, and retains the API's
custom-header protection. It never manufactures that header or exposes the
private host token. Development HMR uses the same checked websocket gateway.

This trusts the installed local Tailscale daemon; arbitrary local processes
already have access to Viffr's original loopback gateway. Do not bind this proxy
to a LAN/public interface or put an untrusted proxy in front of it. Tailnet ACLs
still apply in addition to the exact login check. The allowed user has full Viffr
access, including its configured remote machines and terminal commands.

Disable the Viffr gateway under **Dashboard settings → Remote access → Tailscale**, or with
`npm run service -- tailscale off` (or the packaged CLI equivalent). The CLI
restarts the service; the dashboard applies changes live. Both retain the saved
connection details with `enabled: false`. Disable this Serve listener with
`sudo tailscale serve --https=443 off`.
Local desktop access remains available. An older Viffr version without this
gateway cannot serve the private URL.

References: [Tailscale Serve and identity headers](https://tailscale.com/docs/features/tailscale-serve).

Verification on Linux ARM64 (2026-10-17): the gateway policy tests passed as part
of `npm run check`. The gateway and service-handoff integration
tests passed, and a live service restart preserved all three running terminal
identities. The user confirmed iPhone browser access over home Wi-Fi and 5G.
Settings tests cover failed saves, occupied ports, stale edits, remote write
rejection, disabling/re-enabling access, persistence across restart and terminal
survival. Browser form verification uses an isolated preview with simulated API
responses; it does not establish native iPhone form acceptance.
Native macOS/Windows gateway behavior and iOS background notifications were not
validated; notifications are not implemented.

## Platform and verification limits

### Native host support

Linux is the current headless deployment target. macOS service-only packages use
the existing experimental LaunchAgent installation, which requires desktop login;
they do not yet provide an unattended launch daemon installer. The native
[Windows preview](windows-hosting.md#windows-startup-modes) defaults to sign-in
startup. Always On can start the host at boot with Windows Task Scheduler. The Windows
runtime and local managed host have dedicated native tests; remote gateway
and SSH acceptance must be verified separately.

The integration fixture starts two independent headless Linux hosts, with no
display environment, and exercises remote creation, equal workspace IDs,
isolated files/layouts/terminals, reconnect and wrong-host rejection. It uses a
local forwarded endpoint; an actual SSH server and native desktop interaction
require separate acceptance testing. See [platform status](platforms.md).

Local verification on Linux ARM64 (2026-10-16): `npm run check` passed with 191
unit tests, and all 43 host integration tests passed without skips. A service-only
package passed bundled CLI, Rust PTY, API-only startup, workspace creation and
graceful shutdown smoke tests. The full production web build was stopped as
available memory became low; it did not complete. No native macOS/Windows,
external SSH server or new desktop interaction acceptance is claimed.

Managed SSH acceptance uses an isolated SSH server and the real system OpenSSH
client plus Viffr’s native prompt helper. CI runs it on Linux, macOS and Windows.
It verifies explicit host trust, rejected trust, password retries, forwarding,
saved connections across restart, cancellation, changed-key rejection, recovery
from service and SSH outages, absence of saved secrets, and no replay of a failed
workspace mutation. All test keys and known-hosts files are temporary. This does
not establish native desktop GUI or external-network acceptance.

### A saved terminal refuses its local socket connection

A machine connection and a terminal process have separate lifetimes. If a host
reboots, old terminal records and socket files can remain after their processes
end. Reconnecting SSH cannot revive that process. Add a new terminal in the same
workspace; keep the old record if you need its saved history or prompt. AI CLI
conversation recovery is separate from terminal process recovery. Viffr explains
an absent/refused runtime endpoint without exposing the raw local socket path,
and never replaces or stops another live terminal to repair a saved view.
