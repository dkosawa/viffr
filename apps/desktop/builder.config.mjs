// electron-builder configuration. Installers are built natively on each platform.
export function builderConfig({ productName, version, bundleService }) {
  return {
    appId: 'org.viffr.desktop',
    productName,
    executableName: 'viffr-desktop',
    artifactName: 'viffr-desktop-${version}-${os}-${arch}.${ext}',
    directories: { output: 'dist', buildResources: 'build' },
    files: ['package.json', 'src/**', 'ui/**'],
    // Window manager class matches the installed launcher so the taskbar groups windows.
    extraMetadata: { version, desktopName: 'viffr-desktop.desktop' },
    extraResources: [
      { from: '../../LICENSE', to: 'LICENSE' },
      { from: '../../NOTICE', to: 'NOTICE' },
      ...(bundleService ? [
        { from: 'build/desktop-service.mjs', to: 'desktop-service.mjs' },
        { from: 'build/service.tar.gz', to: 'service.tar.gz' },
      ] : []),
    ],
    // English UI only; other Chromium locales add ~40 MB.
    electronLanguages: ['en-US'],
    publish: null,
    linux: {
      target: ['deb'],
      syncDesktopName: true,
      // Standard sizes so icon themes find the launcher icon; regenerate when the brand icon changes.
      icon: 'icons',
      category: 'Development',
      synopsis: 'Workspaces, terminals and AI tools',
      maintainer: 'Viffr contributors',
    },
    // Installed by the system package manager, so Chromium's sandbox helper is set up as root.
    deb: { packageName: 'viffr-desktop' },
    mac: {
      target: ['dmg'],
      icon: 'build/icon.png',
      category: 'public.app-category.developer-tools',
      extendInfo: { NSMicrophoneUsageDescription: 'Viffr uses your microphone for voice input when you start dictation.' },
      minimumSystemVersion: '15.0',
      // Ad-hoc signature only: no Developer ID or notarization yet.
      identity: '-',
      hardenedRuntime: false,
    },
    win: { target: ['nsis'], icon: 'build/icon.png' },
    nsis: { include: 'installer/windows-startup.nsh', oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, shortcutName: productName },
  };
}
