// Lumen desktop shell: a hardened Electron window around the web client in apps/client.
const { app, BrowserWindow, desktopCapturer, ipcMain, screen, session, shell } = require('electron')
const http = require('node:http')
const path = require('node:path')

const DEV_URL = process.env.LUMEN_DEV_URL
// Packaged builds ship the client in ./renderer (copied by `npm run dist`); a source checkout uses apps/client/dist.
const CLIENT_DIST = app.isPackaged
  ? path.join(__dirname, 'renderer', 'index.html')
  : path.join(__dirname, '..', 'client', 'dist', 'index.html')

// Permissions the client may use; everything else is denied.
const ALLOWED_PERMISSIONS = new Set(['media', 'display-capture', 'notifications', 'clipboard-sanitized-write', 'fullscreen'])

if (!app.requestSingleInstanceLock()) app.quit()

// Linux (seen on AMD/VA-API): hardware video encode/decode turns screen-share frames green-yellow and
// smeared, both in the local preview and for viewers. Software codecs are fine at these resolutions.
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('disable-accelerated-video-decode')
  app.commandLine.appendSwitch('disable-accelerated-video-encode')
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
  win.once('ready-to-show', () => win.show())

  // Open external links in the system browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    const allowed = DEV_URL ? url.startsWith(DEV_URL) : url.startsWith('file://')
    if (!allowed) {
      event.preventDefault()
      if (/^https?:\/\//.test(url)) shell.openExternal(url)
    }
  })

  if (DEV_URL) win.loadURL(DEV_URL)
  else win.loadFile(CLIENT_DIST)
  return win
}

/* ------------------------------------------------------------- screenshare */

// Source picked in the client's ScreenPicker; consumed by the next getDisplayMedia() call.
let screenSelection = null // { id, audio, at }
const SELECTION_TTL_MS = 10_000

function takeScreenSelection() {
  const sel = screenSelection
  screenSelection = null
  return sel && Date.now() - sel.at < SELECTION_TTL_MS ? sel : null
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

app.whenReady().then(() => {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(ALLOWED_PERMISSIONS.has(permission)))
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission))

  // Screenshare: the client shows its own source picker (ScreenPicker.tsx), stores the pick via
  // `screen:select` right before calling getDisplayMedia(), and this handler hands that source over.
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    const pick = takeScreenSelection()
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
      let video
      if (pick) {
        video = sources.find((s) => s.id === pick.id)
        // The picked window/screen is gone: never silently share something else instead.
        if (!video) return callback({})
      } else {
        video = sources[0]
      }
      if (!video) return callback({})
      // System audio loopback only exists on Windows; the audio key must be omitted elsewhere.
      const wantAudio = process.platform === 'win32' && request.audioRequested && (pick ? pick.audio : true)
      callback(wantAudio ? { video, audio: 'loopback' } : { video })
    } catch (e) {
      console.error('[screenshare]', e)
      callback({})
    }
  })

  const win = createWindow()
  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore()
    win.focus()
  })
})

app.on('window-all-closed', () => app.quit())
