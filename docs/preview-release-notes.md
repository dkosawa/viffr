[Choose your download and follow the installation guide](https://github.com/dkosawa/viffr-releases#download-viffr) · [Watch the demos](https://viffr.com/#demos)

## What's new in Alpha 7

**Switch Windows startup modes without rebooting.** Choose a mode in the installer and open Desktop. Viffr applies your choice without asking you to select it again. It restarts the local service and checks that the same dashboard comes back online.

- **Personal** starts Viffr when you sign in. Closing Desktop leaves it running. Signing out can end your sessions.
- **Always On** starts immediately and at boot, before sign-in. Approve Windows Task Scheduler and enter your Windows account password in the Windows prompt. A PIN won't work. Desktop checks that the scheduled task is running.

**Upgrading?** Your current setting is preserved by default. Select **Always On** to activate it now. If a previously scheduled task is idle, press **Alt** in Desktop and choose **Viffr → Windows startup → Start Always On now**. If activation fails, Desktop tries to restore access in your current session and reports the problem.

Use Always On only on a trusted PC. Other local users may be able to use your dashboard while you're signed out. Keep the PC awake and configure private access separately. Terminals opened before switching can end at sign-out. Start new terminals after switching for unattended work. [Read the Windows startup guide](https://github.com/dkosawa/viffr/blob/v0.1.0-alpha.7/docs/windows-hosting.md#windows-startup-modes).

Desktop still upgrades older registered full services automatically. Keep previous release folders for existing terminals. Check **Dashboard settings → About** for service and Desktop versions.

**New installation?** Desktop includes the service. Choose the `.exe` for Windows 11 x64, `.dmg` for macOS 15+ or `.deb` for Ubuntu 24.04. For browser access without the app, choose a `viffr-0.1.0-alpha.7-…` archive. A `viffr-service-…` archive is for a remote host without a dashboard.

This is a prerelease. Windows and macOS hosting are experimental. [Verify the matching SHA-256 checksum](https://github.com/dkosawa/viffr-releases#verify-your-download) before installing. The Windows installer is unsigned and the Mac app is ad-hoc signed without notarization.

Viffr is [Apache-2.0 licensed](https://github.com/dkosawa/viffr/blob/main/LICENSE). Keep the [project notice](https://github.com/dkosawa/viffr/blob/main/NOTICE) and the third-party notices included with your download.
