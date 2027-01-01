[Choose your download and follow the installation guide](https://github.com/dkosawa/viffr-releases#download-viffr) · [Watch the demos](https://viffr.com/#demos)

## What's new in Alpha 4

- **See what’s running.** Open **Dashboard settings → About** to compare the service and Desktop versions. Use **Copy versions** to share a bug report. About includes the terminal runtime, Node.js, bundled dictation components and AI tool versions when available.
- **Follow Desktop startup.** Desktop shows its version in the window title and reports progress while it unpacks, installs and starts the service. It can open a verified dashboard while the launcher is still finishing. If startup takes longer, the screen shows the local address to try in a browser.
- **Check the launcher.** Run `viffr --version` to identify the launcher and `viffr status` to inspect the configured release.

**Already have Viffr?** Updating Desktop reuses the existing service and workspaces. To get the new About panel, the service providing the dashboard must also be on Alpha 4. Back up your work and follow the [service upgrade guide](https://github.com/dkosawa/viffr/blob/v0.1.0-alpha.4/docs/releases.md#upgrades-and-development). Keep older release folders while their terminals are running.

**New installation?** Desktop includes the service. Choose the `.exe` for Windows 11 x64, `.dmg` for macOS 15+ or `.deb` for Ubuntu 24.04. For browser access without the app, choose a `viffr-0.1.0-alpha.4-…` archive. A `viffr-service-…` archive is for a remote host without a dashboard.

This is a prerelease. Windows and macOS hosting are experimental. [Verify the matching SHA-256 checksum](https://github.com/dkosawa/viffr-releases#verify-your-download) before installing. The Windows installer is unsigned and the Mac app is ad-hoc signed without notarization.

Viffr is [Apache-2.0 licensed](https://github.com/dkosawa/viffr/blob/main/LICENSE). Keep the [project notice](https://github.com/dkosawa/viffr/blob/main/NOTICE) and the third-party notices included with your download.
