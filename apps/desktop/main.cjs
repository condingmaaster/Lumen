// Lumen desktop shell: a hardened Electron window around the web client in apps/client.
const { app, BrowserWindow, Menu, clipboard, desktopCapturer, globalShortcut, ipcMain, nativeImage, powerMonitor, screen, session, shell } = require('electron')
const { randomUUID } = require('node:crypto')
const http = require('node:http')
const net = require('node:net')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const downloads = require('./downloads.cjs')
const minecraft = require('./minecraft.cjs')
const rgb = require('./rgb.cjs')
const share = require('./share.cjs')

const DEV_URL = process.env.LUMEN_DEV_URL
const startup = require('./startup.cjs')
startup.early()
let startHidden = false
// Packaged builds ship the client in ./renderer (copied by `npm run dist`); a source checkout uses apps/client/dist.
const CLIENT_DIST = app.isPackaged
  ? path.join(__dirname, 'renderer', 'index.html')
  : path.join(__dirname, '..', 'client', 'dist', 'index.html')

// Permissions the client may use; everything else is denied.
const ALLOWED_PERMISSIONS = new Set(['media', 'display-capture', 'notifications', 'clipboard-sanitized-write', 'fullscreen'])

// Linux (seen on AMD/VA-API): hardware video encode/decode turns screen-share frames green-yellow and
// smeared, both in the local preview and for viewers. Software codecs are fine at these resolutions.
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('disable-accelerated-video-decode')
  app.commandLine.appendSwitch('disable-accelerated-video-encode')
}

// Right-click menu for text fields, selected text and links (main window and the chat windows it opens).
function editMenu(win, p) {
  const items = []
  if (p.isEditable && p.misspelledWord) {
    for (const word of p.dictionarySuggestions.slice(0, 4)) items.push({ label: word, click: () => win.webContents.replaceMisspelling(word) })
    items.push({ label: 'Zum Wörterbuch hinzufügen', click: () => win.webContents.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: 'separator' })
  }
  if (p.isEditable)
    items.push(
      { label: 'Ausschneiden', role: 'cut', enabled: p.editFlags.canCut },
      { label: 'Kopieren', role: 'copy', enabled: p.editFlags.canCopy },
      { label: 'Einfügen', role: 'paste', enabled: p.editFlags.canPaste },
      { type: 'separator' },
      { label: 'Alles auswählen', role: 'selectAll' },
    )
  else if (p.selectionText.trim()) items.push({ label: 'Kopieren', role: 'copy' })
  if (/^https?:\/\//.test(p.linkURL)) {
    if (items.length) items.push({ type: 'separator' })
    items.push({ label: 'Link im Browser öffnen', click: () => shell.openExternal(p.linkURL) }, { label: 'Link kopieren', click: () => clipboard.writeText(p.linkURL) })
  }
  if (items.length) Menu.buildFromTemplate(items).popup({ window: win })
}

// Ctrl +/−/0 for a page that handles zoom itself (preload onZoomKey; same test as client zoomDir).
function zoomKey(win, event, input) {
  if (input.type !== 'keyDown' || win.isDestroyed() || !ownZoom.has(win.webContents) || !(input.control || input.meta) || input.alt) return
  const dir = input.key === '+' || input.code === 'NumpadAdd' || (input.key === '=' && !input.shift) ? 1 : input.key === '-' || input.code === 'NumpadSubtract' ? -1 : input.code === 'Digit0' && !input.shift ? 0 : null
  if (dir === null) return
  event.preventDefault()
  win.webContents.send('zoom:key', dir)
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 940,
    minHeight: 600,
    title: 'Lumen',
    backgroundColor: '#0b0a12',
    autoHideMenuBar: true,
    show: false,
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      // Voice keeps running while the window is in the background (e.g. while gaming).
      backgroundThrottling: false,
    },
  })
  win.once('ready-to-show', () => {
    // Started with the computer and "Minimiert starten": in the tray when there is one, else minimized.
    if (!startHidden) return win.show()
    if (!startup.hasTray()) {
      win.showInactive()
      win.minimize()
    }
  })

  // Zoomstufe: once the page handles zoom itself (preload onZoomKey), Ctrl +/−/0 go to it instead of the default
  // menu's own zoom, which would change the zoom past the page's saved step.
  win.webContents.on('before-input-event', (event, input) => zoomKey(win, event, input))
  // A new page (reload, or an error page while offline) has to ask again; until then the menu zooms as usual.
  win.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) ownZoom.delete(win.webContents)
  })

  // Open external links in the system browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    // Multi-screen: a chat pulled out into a window of its own (client lib/osWindows). An empty page the
    // client draws the chat into itself; nothing is ever loaded into it.
    // Einblendung über anderen Apps (client lib/overlay): frameless, see-through, over everything, hidden until asked.
    if (frameName === 'lumen-overlay' && (url === '' || url === 'about:blank'))
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          frame: false,
          transparent: true,
          backgroundColor: '#00000000',
          hasShadow: false,
          alwaysOnTop: true,
          skipTaskbar: true,
          resizable: false,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
          show: false,
        },
      }
    if (/^lumen-pop-[\w-]+$/.test(frameName) && (url === '' || url === 'about:blank'))
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { minWidth: 320, minHeight: 240, backgroundColor: '#0b0a12', autoHideMenuBar: true, icon: path.join(__dirname, 'icon.png') },
      }
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('did-create-window', (child, { frameName }) => {
    if (frameName === 'lumen-overlay') overlay.adopt(child, win)
    // Chat windows drawn by the main page: their Ctrl +/−/0 set the same saved step.
    child.webContents.on('before-input-event', (event, input) => zoomKey(win, event, input))
    // … and the same right-click menu for their text fields (spelling suggestions, copy, paste).
    if (frameName !== 'lumen-overlay') child.webContents.on('context-menu', (_event, p) => editMenu(child, p))
    // They live off Lumen's page: when it reloads or its window goes, they go too (an empty one left over
    // would also keep the app from quitting).
    const drop = () => !child.isDestroyed() && child.destroy()
    win.webContents.once('did-navigate', drop)
    win.webContents.once('render-process-gone', drop)
    win.once('closed', drop)
    child.once('closed', () => {
      if (win.isDestroyed()) return
      win.webContents.removeListener('did-navigate', drop)
      win.webContents.removeListener('render-process-gone', drop)
      win.removeListener('closed', drop)
    })
    // It stays the empty page: links open in the browser, nothing navigates it, nothing opens from it.
    child.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) shell.openExternal(url)
      return { action: 'deny' }
    })
    child.webContents.on('will-navigate', (event, url) => {
      event.preventDefault()
      if (/^https?:\/\//.test(url)) shell.openExternal(url)
    })
  })
  win.webContents.on('will-navigate', (event, url) => {
    // Only the app's own page: not another local file (it would get the desktop bridge), not a look-alike host.
    const allowed = DEV_URL ? new URL(url).origin === new URL(DEV_URL).origin : url.split(/[?#]/)[0] === pathToFileURL(CLIENT_DIST).href
    if (!allowed) {
      event.preventDefault()
      if (/^https?:\/\//.test(url)) shell.openExternal(url)
    }
  })

  // Electron has no right-click menu of its own: text fields, selected text and links get the usual one.
  // Lumen's own menus (messages, channels …) cancel the event in the page, so this only shows where they don't.
  win.webContents.on('context-menu', (_event, p) => editMenu(win, p))

  rgb.attach(win)
  if (DEV_URL) win.loadURL(DEV_URL)
  else win.loadFile(CLIENT_DIST)
  return win
}

/* ------------------------------------------------------------- screenshare */

// Source picked in the client's ScreenPicker; consumed by the next getDisplayMedia() call.
// Einblendung über anderen Apps: the one overlay window (opened by the page, see setWindowOpenHandler).
// Clicks go through it to the app below, except while the mouse is over it: Linux can't pass mouse moves
// through a click-through window, so the cursor is looked at here instead.
const overlay = {
  win: null,
  adopt(child, owner) {
    this.win = child
    child.setAlwaysOnTop(true, 'screen-saver')
    child.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    child.setIgnoreMouseEvents(true, { forward: true })
    let inside = false
    let last = null
    const timer = setInterval(() => {
      if (child.isDestroyed()) return
      // Only a mouse moved onto it counts: the window appearing or growing (a new message) under a resting
      // mouse doesn't. So the mouse is followed also while it is hidden.
      const p = screen.getCursorScreenPoint()
      const moved = !!last && (last.x !== p.x || last.y !== p.y)
      last = p
      if (!inside && !child.isVisible()) return
      const b = child.getBounds()
      const over = child.isVisible() && p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height
      const now = over && (inside || moved)
      if (now === inside) return
      inside = now
      child.setIgnoreMouseEvents(!now, { forward: true })
      if (!owner.isDestroyed()) owner.webContents.send('overlay:hover', now)
    }, 120)
    child.on('closed', () => {
      clearInterval(timer)
      if (this.win === child) this.win = null
    })
  },
}
// Alt+Shift+L hides and shows it from inside a game; only taken while the overlay is switched on (a
// combination few apps use, as it is taken from all of them meanwhile). The key, or null when another app has it.
const OVERLAY_KEY = 'Alt+Shift+L'
ipcMain.handle('overlay:shortcut', (event, on) => {
  const sender = event.sender
  if (globalShortcut.isRegistered(OVERLAY_KEY)) globalShortcut.unregister(OVERLAY_KEY)
  if (!on) return null
  return globalShortcut.register(OVERLAY_KEY, () => !sender.isDestroyed() && sender.send('overlay:toggle')) ? OVERLAY_KEY : null
})
// Wayland lets no app see the mouse outside its own windows or keep one on top: no overlay there.
ipcMain.on('overlay:supported', (event) => (event.returnValue = !isWayland()))
ipcMain.on('overlay:show', (_event, on) => {
  const w = overlay.win
  if (!w || w.isDestroyed()) return
  if (on && !w.isVisible()) w.showInactive()
  else if (!on && w.isVisible()) w.hide()
})

let screenSelection = null // { id, audio, at }
const SELECTION_TTL_MS = 10_000

// null: nothing was picked (system picker, or a capture without a choice). A pick that went stale
// stays a pick: sharing the whole screen instead of the window the user chose must never happen.
function takeScreenSelection() {
  const sel = screenSelection
  screenSelection = null
  if (!sel) return null
  return Date.now() - sel.at < SELECTION_TTL_MS ? sel : { expired: true }
}

const isWayland = () => process.platform === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY)

ipcMain.handle('screen:sources', async (event, opts) => {
  const w = Math.max(64, Math.min(640, Number(opts?.width) || 384))
  const h = Math.max(36, Math.min(360, Number(opts?.height) || 216))
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: w, height: h },
    fetchWindowIcons: true,
  })
  // Hide our own window from the list.
  const ownId = BrowserWindow.fromWebContents(event.sender)?.getMediaSourceId()
  return sources
    .filter((s) => s.id !== ownId)
    .map((s) => ({
      id: s.id,
      name: s.name,
      display_id: s.display_id,
      kind: s.id.startsWith('screen:') ? 'screen' : 'window',
      thumbnail: s.thumbnail && !s.thumbnail.isEmpty() ? `data:image/jpeg;base64,${s.thumbnail.toJPEG(72).toString('base64')}` : null,
      appIcon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.resize({ width: 32, height: 32, quality: 'best' }).toDataURL() : null,
    }))
})

// Seconds since the last input anywhere on the computer: the client's automatic "Abwesend" (lib/autoIdle.ts).
ipcMain.handle('system:idle', () => powerMonitor.getSystemIdleTime())

ipcMain.handle('screen:displays', () =>
  screen.getAllDisplays().map((d) => ({ id: String(d.id), bounds: d.bounds, scaleFactor: d.scaleFactor })),
)

ipcMain.handle('screen:select', (_event, id, opts) => {
  screenSelection = typeof id === 'string' && id ? { id, audio: !!opts?.audio, at: Date.now() } : null
})

ipcMain.on('screen:picker-supported', (event) => {
  // Wayland: every getSources() call opens a portal dialog → use the system picker there.
  event.returnValue = !isWayland()
})

/* ------------------------------------------------------------ discord login */

// Login with Discord runs in the system browser. The gateway sends the browser back to a one-shot
// server on 127.0.0.1 (`discord:listen` returns its port); `discord:open` opens Discord and
// resolves with the query string of that redirect (one-time code or error), or null.
let discordServer = null
const DISCORD_TIMEOUT_MS = 10 * 60_000
const DISCORD_DONE_PAGE = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Lumen</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0a12;color:#ecebf5;font:16px/1.6 system-ui,sans-serif}
main{max-width:420px;padding:32px;text-align:center;background:#16142299;border:1px solid #ffffff17;border-radius:18px}h1{font-size:24px;margin:0 0 8px}p{color:#a3a0b8;margin:0}</style>
</head><body><main><h1>Zurück zu Lumen</h1><p>Du kannst dieses Fenster schließen. Lumen macht jetzt weiter.</p></main></body></html>`

function closeDiscordServer() {
  discordServer?.close()
  discordServer = null
}

ipcMain.handle('discord:listen', () => {
  closeDiscordServer()
  return new Promise((resolve, reject) => {
    const server = http.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve(server.address().port))
    discordServer = server
  })
})

ipcMain.handle('discord:open', (event, url) => {
  const server = discordServer
  if (!server || typeof url !== 'string' || !url.startsWith('https://discord.com/')) return null
  return new Promise((resolve) => {
    const timer = setTimeout(closeDiscordServer, DISCORD_TIMEOUT_MS)
    server.once('close', () => {
      clearTimeout(timer)
      resolve(null)
    })
    server.on('request', (req, res) => {
      // A second "discord:open" adds a second listener; only the first may answer.
      if (res.headersSent) return
      const u = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (u.pathname !== '/discord') return res.writeHead(404).end()
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' }).end(DISCORD_DONE_PAGE)
      clearTimeout(timer)
      resolve(u.search)
      if (discordServer === server) discordServer = null
      server.close()
      const win = BrowserWindow.fromWebContents(event.sender)
      if (win) {
        if (win.isMinimized()) win.restore()
        win.focus()
      }
    })
    shell.openExternal(url)
  })
})

ipcMain.handle('discord:cancel', () => closeDiscordServer())

/* ------------------------------------------------------- discord activity */

// Rich Presence over Discord's local IPC socket (frames: uint32 op, uint32 length, JSON). The
// renderer sends { enabled, activity } via `rpc:update`; without a running Discord client this
// retries quietly every 30 s.
const DISCORD_APP_ID = '1586827715900735641'
const RPC_RETRY_MS = 30_000
let rpc = null // { socket, ready }
let rpcWanted = null // last { details, state, start } from the renderer, or null
let rpcEnabled = false
let rpcRetry = null

function rpcPaths() {
  const n = [...Array(10).keys()]
  if (process.platform === 'win32') return n.map((i) => `\\\\?\\pipe\\discord-ipc-${i}`)
  const bases = [...new Set([process.env.XDG_RUNTIME_DIR, process.env.TMPDIR, '/tmp'].filter(Boolean))]
  // Plain install, Flatpak, Snap.
  const subs = ['', 'app/com.discordapp.Discord', 'snap.discord']
  return bases.flatMap((b) => subs.flatMap((s) => n.map((i) => path.join(b, s, `discord-ipc-${i}`))))
}

function rpcSend(op, data) {
  const body = Buffer.from(JSON.stringify(data))
  const head = Buffer.alloc(8)
  head.writeUInt32LE(op, 0)
  head.writeUInt32LE(body.length, 4)
  rpc?.socket.write(Buffer.concat([head, body]))
}

const clip = (s) => (typeof s === 'string' && s.length >= 2 ? s.slice(0, 128) : undefined)

function rpcPush() {
  if (!rpc?.ready) return
  const a = rpcEnabled ? rpcWanted : null
  const activity = a && {
    details: clip(a.details),
    state: clip(a.state),
    timestamps: Number.isFinite(a.start) && a.start > 0 ? { start: Math.floor(a.start) } : undefined,
    assets: { large_image: 'https://lumen.cousinsmp.de/lumen-logo-1024.png', large_text: 'Lumen' },
    buttons: [{ label: 'Download now!', url: 'https://lumen.cousinsmp.de' }],
  }
  rpcSend(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: activity || undefined }, nonce: randomUUID() })
}

function rpcScheduleRetry() {
  if (!rpcEnabled || rpcRetry) return
  rpcRetry = setTimeout(() => {
    rpcRetry = null
    void rpcConnect()
  }, RPC_RETRY_MS)
}

function tryConnect(p) {
  return new Promise((resolve) => {
    const s = net.createConnection(p)
    s.once('connect', () => resolve(s))
    s.once('error', () => resolve(null))
  })
}

async function rpcConnect() {
  if (rpc || !rpcEnabled) return
  for (const p of rpcPaths()) {
    const socket = await tryConnect(p)
    if (!socket) continue
    if (rpc || !rpcEnabled) return socket.destroy()
    const conn = { socket, ready: false }
    rpc = conn
    let buf = Buffer.alloc(0)
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      while (buf.length >= 8) {
        const op = buf.readUInt32LE(0)
        const len = buf.readUInt32LE(4)
        if (buf.length < 8 + len) break
        let msg = null
        try {
          msg = JSON.parse(buf.subarray(8, 8 + len).toString())
        } catch {}
        buf = buf.subarray(8 + len)
        if (op === 2) return socket.destroy() // CLOSE (e.g. invalid client id)
        if (op === 3) rpcSend(4, msg) // PING -> PONG
        if (op === 1 && msg?.evt === 'READY') {
          conn.ready = true
          rpcPush()
        }
      }
    })
    socket.on('error', () => {})
    socket.on('close', () => {
      if (rpc === conn) rpc = null
      rpcScheduleRetry()
    })
    rpcSend(0, { v: 1, client_id: DISCORD_APP_ID })
    return
  }
  rpcScheduleRetry()
}

// Custom app icon chosen in the client: a PNG data URL (bounded in size) or null for the default.
ipcMain.on('app:set-icon', (event, png) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win) return
  const valid = typeof png === 'string' && png.startsWith('data:image/png;base64,') && png.length < 2_000_000
  const image = valid ? nativeImage.createFromDataURL(png) : nativeImage.createFromPath(path.join(__dirname, 'icon.png'))
  if (!image.isEmpty()) win.setIcon(image)
})

const ownZoom = new WeakSet()
ipcMain.on('zoom:own', (event) => ownZoom.add(event.sender))

ipcMain.on('app:badge', (_event, count) => {
  // Linux (Unity launcher API, e.g. KDE, Ubuntu docks) and macOS; Windows has no number badge on the taskbar.
  const n = Math.max(0, Math.floor(Number(count) || 0))
  try {
    app.setBadgeCount(n)
  } catch {
    /* not supported on this desktop */
  }
})

ipcMain.on('app:flash', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win || win.isDestroyed() || win.isFocused()) return
  win.flashFrame(true)
  // One stop-listener per blinking spell, however many messages come in meanwhile.
  if (flashing.has(win)) return
  flashing.add(win)
  win.once('focus', () => {
    flashing.delete(win)
    if (!win.isDestroyed()) win.flashFrame(false)
  })
})
const flashing = new WeakSet()

rgb.register()
minecraft.register()

ipcMain.on('rpc:update', (_event, payload) => {
  rpcEnabled = !!payload?.enabled
  rpcWanted = payload?.activity ?? null
  if (rpcEnabled) {
    if (rpc) rpcPush()
    else void rpcConnect()
    return
  }
  clearTimeout(rpcRetry)
  rpcRetry = null
  if (rpc) {
    rpcPush() // clears the activity
    // Dropped right away: switched on again before the socket has closed, a new connection is made.
    const conn = rpc
    rpc = null
    conn.socket.end()
  }
})

app.whenReady().then(async () => {
  // After a self-update the old process may still hold the lock for a moment (see update.cjs); waiting
  // here keeps the main thread free, and no window exists before the lock is ours.
  await require('./update.cjs').waitForPrevious()
  if (!app.requestSingleInstanceLock()) return app.quit()

  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(ALLOWED_PERMISSIONS.has(permission)))
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission))

  // Screenshare: the client shows its own source picker (ScreenPicker.tsx), stores the pick via
  // `screen:select` right before calling getDisplayMedia(), and this handler hands that source over.
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    const pick = takeScreenSelection()
    // Refusing: callback({}) throws in Electron ≥ 30 ("no video stream was provided") and leaves
    // getDisplayMedia() hanging forever; called without arguments it rejects the request.
    const deny = () => {
      try {
        callback()
      } catch (e) {
        console.error('[screenshare] deny', e)
      }
    }
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
      if (pick?.expired) return deny()
      let video
      if (pick) {
        video = sources.find((s) => s.id === pick.id)
        // The picked window/screen is gone: never silently share something else instead.
        if (!video) return deny()
      } else {
        video = sources.find((s) => s.id.startsWith('screen:')) ?? sources[0]
      }
      if (!video) return deny()
      // System audio loopback only exists on Windows; the audio key must be omitted elsewhere.
      const wantAudio = process.platform === 'win32' && request.audioRequested && (pick ? pick.audio : true)
      callback(wantAudio ? { video, audio: 'loopback' } : { video })
    } catch (e) {
      console.error('[screenshare]', e)
      deny()
    }
  })

  downloads.register()
  const shared = share.register({ ipcMain, nativeImage, iconPath: path.join(__dirname, 'icon.png') })
  startHidden = startup.init()
  const win = createWindow()
  startup.register(win, path.join(__dirname, 'icon.png'))
  require('./update.cjs').init({ app, ipcMain, BrowserWindow, Notification: require('electron').Notification })
  // Started through "Senden an" / "Öffnen mit": the files go to the client once it is ready.
  shared.fromArgs(process.argv.slice(1))
  app.on('second-instance', (_event, argv) => {
    startup.showWindow(win)
    shared.fromArgs(argv.slice(1))
  })
}).catch((e) => {
  // Without a window nothing could ever quit the app: it would sit in the background.
  console.error('Lumen start failed:', e)
  app.quit()
})

app.on('window-all-closed', () => app.quit())

// localStorage reaches the disk only now and then. The login lives there and its refresh token rotates, so a
// session that dies before the write starts next time with an old token, which the gateway treats as stolen
// and revokes. The renderer asks for a flush after saving it; quitting flushes too.
ipcMain.on('storage:flush', () => session.defaultSession.flushStorageData())
app.on('will-quit', () => {
  session.defaultSession.flushStorageData()
  share.cleanup()
  globalShortcut.unregisterAll()
  try {
    app.setBadgeCount(0)
  } catch {
    /* no badge here */
  }
})
// Ctrl-C or kill in a terminal: quit properly (flush, lamps back to the keyboard) instead of dying on the spot.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => app.quit())
