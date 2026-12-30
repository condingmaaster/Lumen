// Files into and out of Lumen through the system.
//  In:  "Senden an → Lumen" (Windows, a shortcut the installer puts in the SendTo folder) and "Öffnen mit
//       Lumen" (Linux file managers) start Lumen with the files as arguments, or hand them to the running
//       one. The client asks where they should go (apps/client/src/lib/shareIn.ts).
//  Out: a picture dragged out of the window becomes a real file for the desktop, a file manager or another
//       app (Electron's own drag, from a temporary copy).
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { fileURLToPath } = require('node:url')

const MAX_FILES = 10
const MAX_BYTES = 100 * 1024 * 1024
/** All files of one share together (they travel to the page in one piece). */
const MAX_TOTAL = 250 * 1024 * 1024
/** Our own fresh folder for dragged-out copies (made on first use, private to this user). */
let dragDir = null

/** Absolute paths (or file:// URIs from a .desktop %U) of real files among the arguments. */
function filesIn(argv) {
  const out = []
  for (const a of argv) {
    if (typeof a !== 'string' || a.startsWith('-')) continue
    let p = a
    try {
      if (a.startsWith('file://')) p = fileURLToPath(a)
    } catch {
      continue
    }
    if (!path.isAbsolute(p)) continue
    try {
      if (fs.statSync(p).isFile()) out.push(p)
    } catch {
      /* not there */
    }
  }
  return out
}

function register({ ipcMain, nativeImage, iconPath }) {
  let target = null
  const queue = []

  // The client takes what came before it was ready, and from then on gets new ones pushed.
  ipcMain.handle('share:take', (event) => {
    target = event.sender
    // A reload or new page (not an in-page navigation or an embed): the client asks again once it is ready.
    target.once('did-navigate', () => (target = null))
    target.once('destroyed', () => (target = null))
    return queue.splice(0)
  })

  /** Hands the files among these arguments to the client (read without blocking the app). */
  async function fromArgs(argv) {
    const files = []
    const skipped = []
    let total = 0
    for (const f of filesIn(argv).slice(0, MAX_FILES)) {
      try {
        const size = (await fs.promises.stat(f)).size
        if (size > MAX_BYTES || total + size > MAX_TOTAL) {
          skipped.push(path.basename(f))
          continue
        }
        total += size
        files.push({ name: path.basename(f), data: await fs.promises.readFile(f) })
      } catch {
        skipped.push(path.basename(f))
      }
    }
    if (!files.length && !skipped.length) return
    const payload = { files, skipped }
    if (target && !target.isDestroyed()) target.send('share:in', payload)
    else queue.push(payload)
  }

  let icon = null
  ipcMain.on('share:drag', (event, name, bytes) => {
    try {
      dragDir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'lumen-drag-'))
      // Only the bare file name, inside our own folder.
      const safe = path.basename(String(name || 'datei')).replace(/[\\/:*?"<>|]/g, '_') || 'datei'
      const file = path.join(dragDir, safe)
      fs.writeFileSync(file, Buffer.from(bytes))
      icon ??= nativeImage.createFromPath(iconPath).resize({ width: 48 })
      event.sender.startDrag({ file, icon })
    } catch (e) {
      console.error('[share] drag', e)
    }
  })

  return { fromArgs }
}

/** Removes the temporary copies of dragged-out files. */
function cleanup() {
  if (!dragDir) return
  try {
    fs.rmSync(dragDir, { recursive: true, force: true })
  } catch {
    /* already gone */
  }
}

module.exports = { register, cleanup, filesIn }
