// Minimal, read-only bridge. The client detects the desktop app via window.lumenDesktop.
const { contextBridge, ipcRenderer, webFrame, webUtils } = require('electron')

contextBridge.exposeInMainWorld('lumenDesktop', {
  platform: process.platform,
  version: process.versions.electron,
  // Seconds without any input on the computer (automatic "Abwesend").
  systemIdle: () => ipcRenderer.invoke('system:idle'),
  // Login with Discord through the system browser (see main.cjs).
  discordListen: () => ipcRenderer.invoke('discord:listen'),
  discordOpen: (url) => ipcRenderer.invoke('discord:open', url),
  discordCancel: () => ipcRenderer.invoke('discord:cancel'),
  // Unread count on the taskbar / dock icon (0 clears it) and a blinking taskbar entry for a new notification.
  setBadge: (count) => ipcRenderer.send('app:badge', Math.max(0, Math.floor(Number(count) || 0))),
  flash: () => ipcRenderer.send('app:flash'),
  // "Beim Anmelden starten", "Minimiert starten", "Im Infobereich weiterlaufen" (startup.cjs), and the window back from the tray.
  startup: {
    get: () => ipcRenderer.invoke('startup:get'),
    set: (patch) => ipcRenderer.invoke('startup:set', patch),
    show: () => ipcRenderer.send('startup:show'),
    restart: () => ipcRenderer.send('startup:restart'),
  },
  // Custom app icon: PNG data URL for the window/taskbar icon, or null for the default.
  setIcon: (png) => ipcRenderer.send('app:set-icon', png),
  // "Senden an Lumen" / "Öffnen mit Lumen" (share.cjs): files waiting from the start, then new ones as they come.
  onShareIn: (cb) => {
    const h = (_e, p) => cb(p)
    ipcRenderer.on('share:in', h)
    ipcRenderer.invoke('share:take').then((list) => list.forEach(cb))
    return () => ipcRenderer.removeListener('share:in', h)
  },
  // A picture dragged out of the window: handed to the system as a real file.
  startDrag: (name, bytes) => ipcRenderer.send('share:drag', String(name), bytes),
  // Einblendung über anderen Apps (client lib/overlay): show/hide it, and hear when the mouse is over it.
  overlay: ipcRenderer.sendSync('overlay:supported') && {
    show: (on) => ipcRenderer.send('overlay:show', !!on),
    /** Takes the overlay key system-wide; which key, or null when another app has it. */
    shortcut: (on) => ipcRenderer.invoke('overlay:shortcut', !!on),
    onToggle: (cb) => {
      const h = () => cb()
      ipcRenderer.on('overlay:toggle', h)
      return () => ipcRenderer.removeListener('overlay:toggle', h)
    },
    onHover: (cb) => {
      const h = (_e, inside) => cb(!!inside)
      ipcRenderer.on('overlay:hover', h)
      return () => ipcRenderer.removeListener('overlay:hover', h)
    },
  },
  // Zoomstufe (client lib/reading): the whole window's zoom, 1 = 100 %.
  setZoom: (f) => webFrame.setZoomFactor(Math.min(2, Math.max(0.5, Number(f) || 1))),
  // Ctrl +/−/0 from the main process (1, -1, 0); registering takes those keys away from the default menu.
  onZoomKey: (cb) => {
    const h = (_e, dir) => cb(dir)
    ipcRenderer.on('zoom:key', h)
    ipcRenderer.send('zoom:own')
    return () => ipcRenderer.removeListener('zoom:key', h)
  },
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
    start: (url, filename, attachmentId) => ipcRenderer.invoke('download:start', url, filename, attachmentId),
    cancel: (id) => ipcRenderer.invoke('download:cancel', id),
    // This device's copy of a large file (saved here or sent from here), kept after the server drops it.
    rememberSent: (attachmentId, file) => {
      let filePath = ''
      try {
        filePath = webUtils.getPathForFile(file)
      } catch {
        return Promise.resolve()
      }
      return filePath ? ipcRenderer.invoke('download:remember', attachmentId, filePath) : Promise.resolve()
    },
    local: (attachmentId) => ipcRenderer.invoke('download:local', attachmentId),
    open: (attachmentId) => ipcRenderer.invoke('download:open', attachmentId),
    reveal: (attachmentId) => ipcRenderer.invoke('download:reveal', attachmentId),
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
