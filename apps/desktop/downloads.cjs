// Large-file downloads (up to 5 GB): the renderer asks for one with `download:start`, the user picks
// where to save it, and Electron's DownloadItem streams it straight into that file (never through the
// renderer's memory). Progress goes back as `download:event` { id, state, received, total }, with
// state 'progressing' | 'completed' | 'cancelled' | 'interrupted'. Network hiccups are resumed (the
// gateway supports Range requests).
const { BrowserWindow, app, dialog, ipcMain, session } = require('electron')
const { randomUUID } = require('node:crypto')
const path = require('node:path')

// Only gateway attachment links (`/attachments/<uuid>/<name>?d=<token>`) over http(s).
const ATTACHMENT_URL = /^https?:\/\/[^/]+(\/[^?#]*)?\/attachments\/[0-9a-f-]{36}\/[^/?#]+\?d=[\w-]+$/i
const MAX_RESUMES = 20
const PROGRESS_INTERVAL_MS = 250

/** Requested downloads by URL until Electron's `will-download` picks them up. */
const pending = new Map()
/** Running downloads by id. */
const active = new Map()

const safeName = (name) => {
  const clean = String(name || 'datei')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/^\.+/, '')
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
    send(state)
  })
}

function register() {
  session.defaultSession.on('will-download', onWillDownload)

  ipcMain.handle('download:start', async (event, url, filename) => {
    if (typeof url !== 'string' || !ATTACHMENT_URL.test(url)) return { ok: false }
    const win = BrowserWindow.fromWebContents(event.sender)
    const defaultPath = path.join(app.getPath('downloads'), safeName(filename))
    const { canceled, filePath } = win
      ? await dialog.showSaveDialog(win, { defaultPath })
      : await dialog.showSaveDialog({ defaultPath })
    if (canceled || !filePath) return { ok: false }
    const id = randomUUID()
    pending.set(url, { id, filePath, sender: event.sender })
    event.sender.downloadURL(url)
    return { ok: true, id }
  })

  ipcMain.handle('download:cancel', (_event, id) => {
    active.get(id)?.cancel()
  })
}

module.exports = { register }
