[Choose your download and follow the installation guide](https://github.com/dkosawa/viffr-releases#download-viffr) · [Watch the demos](https://viffr.com/#demos)

## What's new in Alpha 5

- **One Desktop download updates the dashboard too.** Open the new Desktop and it automatically updates an older registered full service on this computer, even if the service was already running. No separate Browser ZIP is needed for a standard Desktop upgrade.
- **Keep your workspaces and sessions.** Desktop unpacks a separate release, keeps your data and ports, and restarts the web service. Connected devices may briefly disconnect. Existing terminal processes keep running.
- **Verify the result.** Open **Dashboard settings → About**. Viffr Service and Viffr Desktop should both show `0.1.0-alpha.5`. The launcher and Node.js can keep their previous versions.

Back up important work before upgrading. Keep Desktop open during the update and retain your old service folders. If the new service fails to start, Desktop tries to restore the previous release. Development hosts, headless and remote services, unknown versions, and legacy hosts with a separately configured dashboard need [manual upgrades](https://github.com/dkosawa/viffr/blob/v0.1.0-alpha.5/docs/releases.md#upgrades-and-development).

**New installation?** Desktop includes the service. Choose the `.exe` for Windows 11 x64, `.dmg` for macOS 15+ or `.deb` for Ubuntu 24.04. For browser access without the app, choose a `viffr-0.1.0-alpha.5-…` archive. A `viffr-service-…` archive is for a remote host without a dashboard.

This is a prerelease. Windows and macOS hosting are experimental. [Verify the matching SHA-256 checksum](https://github.com/dkosawa/viffr-releases#verify-your-download) before installing. The Windows installer is unsigned and the Mac app is ad-hoc signed without notarization.

Viffr is [Apache-2.0 licensed](https://github.com/dkosawa/viffr/blob/main/LICENSE). Keep the [project notice](https://github.com/dkosawa/viffr/blob/main/NOTICE) and the third-party notices included with your download.
