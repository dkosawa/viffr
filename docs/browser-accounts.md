# Devices on a managed Viffr host

With devices enabled, every browser must be approved once before it can use
Viffr. All devices belong to the same person: they use the same Viffr, the
same workspace folders and the same AI agent sign-ins. A device's settings
choose what its dashboard shows and how it behaves; they are not a security
boundary between people.

## Approving devices

Open Viffr on the host computer first. Its browser becomes the first admin
device. On another device, enter a name for it, such as "Sam's iPhone", and
select **Request access**. It shows an eight-digit code. On an admin device,
open **Dashboard settings → Devices**, enter the code under **Approve a
device**, optionally rename it, choose what it shows, and approve. Codes expire
in ten minutes. Select **Check again** on the new device.

### Another Viffr computer

A computer that [connects to this one](remote-machines.md) also needs approval.
Once it reaches this computer through SSH or Tailscale, it shows an eight-digit code. Enter it under **Approve a
device** in the same way; the other computer then connects by itself. It appears
in the device list as **Another Viffr computer**. It can open workspaces, files
and terminals, but cannot be an admin, manage devices or remote access, or use
this computer's own machine connections. Disabling or removing it closes its
open terminal views without stopping the terminals. Each approval covers one
connection: adding the same computer again, or changing between SSH and
Tailscale, needs a new code. Terminal typing approval
works as it does for other devices.

The browser keeps a random device key in an HTTP-only cookie for up to a
year. The server stores only its digest. Sessions expire after twelve hours
or a service restart. Approved browsers reconnect automatically without
showing the device setup screen. **Reconnect this device** starts a fresh
session and keeps the device approved.

## Managing devices

**Dashboard settings → Devices** lists every approved device on admin
devices. Each shows whether it is online, its browser, whether it last
connected on the host or through Tailscale, when it was last seen and
approved, and how many workspaces it created. Changes apply immediately:

- **Name** – rename the device.
- **Enabled** – disabling a device ends its sessions and prevents it from
  reconnecting until you enable it again. You cannot disable the device you are using.
- **Admin** – full rights: every workspace, no approval gate, and device
  management. Any device can be made an admin. Viffr keeps at least one
  enabled admin, and another admin must remove your own admin rights.
- **Shows** – the workspaces on the device's dashboard: all workspaces,
  workspaces created on this device, or chosen workspaces. This only filters
  the dashboard. The device can still reach other folders, for example from
  a shell terminal.
- **Typing into terminals needs approval** – every line typed on the device
  into a terminal or Chat waits under **Waiting for approval** on admin
  devices. **Approve** types it into the terminal and presses Enter; **Reject**
  discards it. Arrow keys, Escape, Ctrl+C and Enter on an empty line pass
  straight through, so the device can still answer an agent's menus.
  **Auto-approve** offers the same durations as terminal auto-approval; while
  it is on, typing goes straight to the terminal. The account server applies
  the gate and refuses direct terminal writes, terminal types, special agents
  and remote connections from a gated device. Waiting requests are kept in
  memory and cleared when the service restarts.
- **Remove device** – it needs a new code to connect again.

## Settings on each device

The feedback switches in **Voice** belong to the approved device. Viffr saves
them automatically and restores them even if the browser loses its local
preferences. They are independent of the dictation provider.

Every device starts with the host's Appearance, Apps and Voice settings.
Settings changed on the host computer are the host's settings. When another
device changes one of these groups, it gets its own copy of that group, kept
in `devices/<device id>/` in the data directory, and only that device
maintains it from then on. **Dashboard settings → Devices → Settings on this
device** shows which groups a device keeps for itself; **Use host settings**
returns a group to the host's. Backdrop images are shared. Terminal types and
special agents are always shared.

Device settings are stored in `browser-accounts.json` in the Viffr data
directory. Back it up with your workspaces. Files from the earlier
person-based accounts are converted on first start: each approved browser
becomes a device, and the owner's first browser stays an admin.

## Deployment

This setup is for a managed full host. It uses a built web frontend even in
development mode. A raw Vite server, manual host process, SSH service-only
deployment or an installation without the browserAccounts setting retains
its earlier access model. Tailscale Serve must provide an authenticated
identity, HTTPS and the correct origin. With devices enabled, any
authenticated peer permitted by the tailnet can reach the device page.

Build the web frontend and add a browserAccounts object to the service
configuration with the absolute path of the build, then restart the service
with its terminal-preserving launcher:

```json
{ "browserAccounts": { "webRoot": "/path/to/apps/web/dist" } }
```

Check that the private URL shows the device page and that an unauthenticated
workspace catalog request returns HTTP 401. Older configurations may also
list member sockets; they are ignored.
