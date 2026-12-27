// Minimal, read-only bridge. The client detects the desktop app via window.lumenDesktop.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('lumenDesktop', {
  platform: process.platform,
  version: process.versions.electron,
  // Screenshare source picker (see main.cjs). Absent on Wayland, where the system picker is used.
  ...(ipcRenderer.sendSync('screen:picker-supported')
    ? {
        getScreenSources: (opts) => ipcRenderer.invoke('screen:sources', opts),
        getDisplays: () => ipcRenderer.invoke('screen:displays'),
        selectScreenSource: (id, opts) => ipcRenderer.invoke('screen:select', id, opts),
      }
    : {}),
})
