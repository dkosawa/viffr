// Sandboxed preload. Exposes one narrow call; the main process also checks the calling page.
const { contextBridge, ipcRenderer } = require('electron');

// The dashboard gets read-only version strings, never the connection IPC.
const prefix = '--viffr-desktop-version=';
if (process.isMainFrame && (location.protocol === 'viffr:' || (location.protocol === 'http:' && location.hostname === 'localhost'))) {
  contextBridge.exposeInMainWorld('viffrVersions', {
    desktop: process.argv.find(arg => arg.startsWith(prefix))?.slice(prefix.length),
    electron: process.versions.electron,
  });
}

if (location.protocol === 'viffr:') {
  contextBridge.exposeInMainWorld('viffrDesktop', {
    /** Probe the local Viffr web port and return its URL, or reject with a readable message. */
    connect: async (port, progress) => {
      const update = (_event, message) => progress(message);
      ipcRenderer.on('viffr:progress', update);
      try {
        const result = await ipcRenderer.invoke('viffr:connect', port);
        if (result.error) throw new Error(result.error);
        return result.url;
      } finally {
        ipcRenderer.removeListener('viffr:progress', update);
      }
    },
  });
}
