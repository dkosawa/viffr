# Web apps

Local version 2 apps appear directly in **Launch app → Workspace apps**. See
[local workspace apps](workspace-apps.md) for the UI SDK, shared state and MCP.
The following describes the retained version 1 hosted format.

**Launch app → Web apps** opens the workspace's hosted tool library. It lists
`.vapp` descriptors at the workspace root, with **Add web app** and **Refresh**.
Discovered tools also appear as individual workspace sidebar items by default.
Click a tool to open its persistent, resizable window. **Settings → Apps → Web
apps** can group these items or turn the app off.

```json
{
  "type": "viffr-app",
  "version": 1,
  "name": "Example tool",
  "description": "A hosted workspace tool",
  "url": "https://example.com/",
  "mcp": {
    "url": "https://example.com/mcp",
    "transport": "streamable-http",
    "authentication": "oauth"
  }
}
```

MCP is optional. Addresses must be absolute HTTPS URLs without credentials, query
parameters or fragments. Unknown settings and descriptors above 16 KB are rejected.
The library scans at most 100 app descriptors; nested or additional descriptors
remain available through File browser. Refresh rescans; focusing Viffr also rescans.
Choose **Open with → Text editor** to edit a descriptor. Deleting it removes the
shortcut, not the hosted tool or its data.

Apps render in a sandboxed cross-origin iframe. No host credentials, filesystem
or terminal bridge is exposed. Same-origin apps must open externally. Hosted
authentication, framing policy and browser cookie settings may require **Open
externally**. Viffr does not proxy or bypass a site's access restrictions.

Integration uses the existing app registry, file handler, Files service and
workspace window system. New windows use `web-app:<host-returned-path>`; existing
`host-file:` app descriptors and explicit viewer choices remain supported. All
filesystem requests use the existing host API and remote workspace routing.
No host restart, terminal replacement or native process changes are required.
