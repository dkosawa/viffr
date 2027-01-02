[Choose your download and follow the installation guide](https://github.com/dkosawa/viffr-releases#download-viffr) · [Watch the demos](https://viffr.com/#demos)

## What's new in Alpha 6

**Choose when Viffr starts on Windows.** The Desktop installer explains both options. An upgrade keeps your existing setting unless you choose a new one.

- **Personal** starts Viffr when you sign in. Closing Desktop keeps the host running. Signing out can end your sessions.
- **Always On** is an experimental option for a dedicated, trusted PC. Windows Task Scheduler starts Viffr under your Windows account at boot, before sign-in.

Open Desktop after installation to finish setup. Always On requires administrator approval and your Windows account password in a separate Windows prompt. Press **Alt** in Desktop and select **Viffr → Windows startup** to change it later.

Save your work before restarting Windows. Rebooting ends live terminals. Keep the PC awake and configure private access separately. Other local users may be able to use your dashboard while you're signed out. [Read the setup and testing guide](https://github.com/dkosawa/viffr/blob/v0.1.0-alpha.6/docs/windows-hosting.md#windows-startup-modes).

Desktop still upgrades older registered full services automatically. Keep previous release folders for existing terminals. Check **Dashboard settings → About** for service and Desktop versions.

**New installation?** Desktop includes the service. Choose the `.exe` for Windows 11 x64, `.dmg` for macOS 15+ or `.deb` for Ubuntu 24.04. For browser access without the app, choose a `viffr-0.1.0-alpha.6-…` archive. A `viffr-service-…` archive is for a remote host without a dashboard.

This is a prerelease. Windows and macOS hosting are experimental. [Verify the matching SHA-256 checksum](https://github.com/dkosawa/viffr-releases#verify-your-download) before installing. The Windows installer is unsigned and the Mac app is ad-hoc signed without notarization.

Viffr is [Apache-2.0 licensed](https://github.com/dkosawa/viffr/blob/main/LICENSE). Keep the [project notice](https://github.com/dkosawa/viffr/blob/main/NOTICE) and the third-party notices included with your download.
