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
  // Write localStorage to disk now (see main.cjs); used after the login is saved.
  flushStorage: () => ipcRenderer.send('storage:flush'),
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
  // RGB lighting (Linux, HID LampArray keyboards; see rgb.cjs and docs/rgb.md).
  ...(process.platform === 'linux'
    ? {
        rgb: {
          list: (rescan) => ipcRenderer.invoke('rgb:list', !!rescan),
          // { [deviceId]: hex RGB per lamp }, fire and forget; the helper rate-limits per device.
          sendFrames: (frames) => ipcRenderer.send('rgb:frames', frames),
          restore: (id) => ipcRenderer.invoke('rgb:restore', id ?? null),
          status: () => ipcRenderer.invoke('rgb:status'),
          hardwareEffect: (opts) => ipcRenderer.invoke('rgb:hw-effect', opts),
          saveToFlash: (id) => ipcRenderer.invoke('rgb:save-flash', id, true),
          confirmReplugged: (id) => ipcRenderer.invoke('rgb:hw-seen', id),
          // Pressed keys (also in games) and CPU load for effects; only read while asked for.
          watch: (opts) => ipcRenderer.invoke('rgb:watch', opts),
          audio: (source, app) => ipcRenderer.invoke('rgb:audio', source, app),
          audioApps: () => ipcRenderer.invoke('rgb:audio-apps'),
          onEvent: (cb) => {
            const handler = (_event, payload) => cb(payload)
            ipcRenderer.on('rgb:event', handler)
            return () => ipcRenderer.removeListener('rgb:event', handler)
          },
          onDevices: (cb) => {
            const handler = (_event, payload) => cb(payload)
            ipcRenderer.on('rgb:devices', handler)
            return () => ipcRenderer.removeListener('rgb:devices', handler)
          },
        },
      }
    : {}),
  // Minecraft live: receiver for the Lumen Licht mod on 127.0.0.1 (see minecraft.cjs).
  minecraft: {
    enable: (on) => ipcRenderer.invoke('mc:enable', on === true),
    status: () => ipcRenderer.invoke('mc:status'),
    onState: (cb) => {
      const handler = (_event, payload) => cb(payload)
      ipcRenderer.on('mc:state', handler)
      return () => ipcRenderer.removeListener('mc:state', handler)
    },
    onStatus: (cb) => {
      const handler = (_event, payload) => cb(payload)
      ipcRenderer.on('mc:status', handler)
      return () => ipcRenderer.removeListener('mc:status', handler)
    },
  },
  // Large-file downloads straight to disk with progress (see downloads.cjs).
  downloads: {
    start: (url, filename) => ipcRenderer.invoke('download:start', url, filename),
    cancel: (id) => ipcRenderer.invoke('download:cancel', id),
    onEvent: (cb) => {
      const handler = (_event, payload) => cb(payload)
      ipcRenderer.on('download:event', handler)
      return () => ipcRenderer.removeListener('download:event', handler)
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
