// Large-file downloads (up to 5 GB): the renderer asks for one with `download:start`, the user picks
// where to save it, and Electron's DownloadItem streams it straight into that file (never through the
// renderer's memory). Progress goes back as `download:event` { id, state, received, total }, with
// state 'progressing' | 'completed' | 'cancelled' | 'interrupted'. Network hiccups are resumed (the
// gateway supports Range requests).
//
// The server forgets a large file once everyone has it, but the chat keeps showing it: this device
// remembers where each one lives (saved here, or sent from here) in large-files.json, so the card
// can still open the file or show it in its folder.
const { BrowserWindow, app, dialog, ipcMain, session, shell } = require('electron')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

// Only gateway attachment links (`/attachments/<uuid>/<name>?d=<token>`) over http(s).
const ATTACHMENT_URL = /^https?:\/\/[^/]+(\/[^?#]*)?\/attachments\/[0-9a-f-]{36}\/[^/?#]+\?d=[\w-]+$/i
const ATTACHMENT_ID = /^[0-9a-f-]{36}$/i
// Opened with a click only for pictures, sound, video and documents; anything else (programs, scripts, unknown types)
// is shown in its folder. A list of what is allowed, not of what is dangerous: such a list always misses one.
const OPENABLE = /\.(png|jpe?g|gif|webp|bmp|avif|heic|mp4|webm|mov|mkv|avi|mp3|wav|ogg|opus|flac|m4a|aac|pdf|txt|md|csv|log|docx?|xlsx?|pptx?|odt|ods|odp|rtf|zip|7z|rar)$/i
const MAX_RESUMES = 20
const PROGRESS_INTERVAL_MS = 250

/** Requested downloads by URL until Electron's `will-download` picks them up. */
const pending = new Map()
/** Running downloads by id. */
const active = new Map()

/** Attachment id → absolute path of this device's copy. */
let local = null
const localFile = () => path.join(app.getPath('userData'), 'large-files.json')
function localCopies() {
  if (!local) {
    try {
      local = JSON.parse(fs.readFileSync(localFile(), 'utf8'))
    } catch {
      local = {}
    }
  }
  return local
}
function rememberCopy(id, filePath) {
  localCopies()[id] = filePath
  try {
    fs.writeFileSync(localFile(), JSON.stringify(local))
  } catch {
    /* read-only profile: remembered until the app quits */
  }
}
/** The remembered copy, if it still exists. */
function copyOf(id) {
  const p = typeof id === 'string' && ATTACHMENT_ID.test(id) ? localCopies()[id] : undefined
  return typeof p === 'string' && fs.existsSync(p) ? p : null
}

const safeName = (name) => {
  const clean = String(name || 'datei')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/^\.+/, '')
    // Windows drops trailing dots and spaces itself: "setup.exe." would be saved as setup.exe.
    .replace(/[. ]+$/, '')
    .trim()
  return clean.slice(-200) || 'datei'
}

function onWillDownload(_event, item) {
  const job = pending.get(item.getURL())
  if (!job) return // ordinary downloads keep Electron's default behaviour
  pending.delete(item.getURL())
  item.setSavePath(job.filePath)
  active.set(job.id, item)
  let resumes = 0
  let lastSent = 0
  const send = (state) => {
    if (job.sender.isDestroyed()) return
    job.sender.send('download:event', { id: job.id, state, received: item.getReceivedBytes(), total: item.getTotalBytes() })
  }
  item.on('updated', (_e, state) => {
    if (state === 'interrupted') {
      if (item.canResume() && resumes++ < MAX_RESUMES) setTimeout(() => item.resume(), Math.min(1000 * resumes, 10_000))
      return
    }
    const now = Date.now()
    if (now - lastSent >= PROGRESS_INTERVAL_MS) {
      lastSent = now
      send('progressing')
    }
  })
  item.once('done', (_e, state) => {
    active.delete(job.id)
    if (state === 'completed' && job.attachmentId) rememberCopy(job.attachmentId, job.filePath)
    send(state)
  })
}

function register() {
  session.defaultSession.on('will-download', onWillDownload)

  ipcMain.handle('download:start', async (event, url, filename, attachmentId) => {
    if (typeof url !== 'string' || !ATTACHMENT_URL.test(url)) return { ok: false }
    const id = randomUUID()
    const win = BrowserWindow.fromWebContents(event.sender)
    const defaultPath = path.join(app.getPath('downloads'), safeName(filename))
    const { canceled, filePath } = win
      ? await dialog.showSaveDialog(win, { defaultPath })
      : await dialog.showSaveDialog({ defaultPath })
    if (canceled || !filePath) return { ok: false }
    const key = typeof attachmentId === 'string' && ATTACHMENT_ID.test(attachmentId) ? attachmentId : null
    pending.set(url, { id, filePath, attachmentId: key, sender: event.sender })
    event.sender.downloadURL(url)
    return { ok: true, id }
  })

  ipcMain.handle('download:cancel', (_event, id) => {
    active.get(id)?.cancel()
  })

  // The sender's own file (path taken from the picked/dropped File in the preload).
  ipcMain.handle('download:remember', (_event, attachmentId, filePath) => {
    if (typeof attachmentId !== 'string' || !ATTACHMENT_ID.test(attachmentId)) return
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || !fs.existsSync(filePath)) return
    rememberCopy(attachmentId, filePath)
  })
  ipcMain.handle('download:local', (_event, attachmentId) => {
    const p = copyOf(attachmentId)
    return p ? { name: path.basename(p) } : null
  })
  // Programs and scripts from someone else are never started by a click in the chat: show them instead.
  ipcMain.handle('download:open', async (_event, attachmentId) => {
    const p = copyOf(attachmentId)
    if (!p) return false
    if (!OPENABLE.test(p.replace(/[. ]+$/, ''))) {
      shell.showItemInFolder(p)
      return true
    }
    return (await shell.openPath(p)) === ''
  })
  ipcMain.handle('download:reveal', (_event, attachmentId) => {
    const p = copyOf(attachmentId)
    if (p) shell.showItemInFolder(p)
    return !!p
  })
}

module.exports = { register }
