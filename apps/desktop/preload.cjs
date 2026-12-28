// Minimal, read-only bridge. The client detects the desktop app via window.lumenDesktop.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('lumenDesktop', {
  platform: process.platform,
  version: process.versions.electron,
  // Login with Discord through the system browser (see main.cjs).
  discordListen: () => ipcRenderer.invoke('discord:listen'),
  discordOpen: (url) => ipcRenderer.invoke('discord:open', url),
  discordCancel: () => ipcRenderer.invoke('discord:cancel'),
  // Custom app icon: PNG data URL for the window/taskbar icon, or null for the default.
  setIcon: (png) => ipcRenderer.send('app:set-icon', png),
  // Rich Presence: { enabled, activity: { details, state, start } | null }.
  setDiscordActivity: (payload) => ipcRenderer.send('rpc:update', payload),
  // Self-update (update.cjs): state, settings, check, install, and live events (found / progress).
  update: {
    state: () => ipcRenderer.invoke('update:state'),
    setOptions: (o) => ipcRenderer.invoke('update:options', o),
    check: () => ipcRenderer.invoke('update:check'),
    apply: () => ipcRenderer.invoke('update:apply'),
    takeUpdated: () => ipcRenderer.invoke('update:updated'),
    onEvent: (cb) => {
      const h = (_e, d) => cb(d)
      ipcRenderer.on('update:event', h)
      return () => ipcRenderer.removeListener('update:event', h)
    },
  },
  // Screenshare source picker (see main.cjs). Absent on Wayland, where the system picker is used.
  ...(ipcRenderer.sendSync('screen:picker-supported')
    ? {
        getScreenSources: (opts) => ipcRenderer.invoke('screen:sources', opts),
        getDisplays: () => ipcRenderer.invoke('screen:displays'),
        selectScreenSource: (id, opts) => ipcRenderer.invoke('screen:select', id, opts),
      }
    : {}),
})
