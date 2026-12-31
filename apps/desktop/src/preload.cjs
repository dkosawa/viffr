// Sandboxed preload. Exposes one narrow call; the main process also checks the calling page.
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'viffr:') {
  contextBridge.exposeInMainWorld('viffrDesktop', {
    /** Probe the local Viffr web port and return its URL, or reject with a readable message. */
    connect: async port => {
      const result = await ipcRenderer.invoke('viffr:connect', port);
      if (result.error) throw new Error(result.error);
      return result.url;
    },
  });
}
