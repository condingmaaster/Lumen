// RGB lighting ("Licht"): runs rgb/lumen_rgb.py, which talks to HID LampArray keyboards over
// hidraw (Linux only), and bridges it to the renderer. The renderer computes the colours; this
// file only forwards frames and makes sure the keyboard goes back to its own effect whenever
// Lumen stops driving it (quit, crash, reload, helper death). See docs/rgb.md.
const { app, BrowserWindow, ipcMain } = require('electron')
const { spawn } = require('node:child_process')
const path = require('node:path')
const readline = require('node:readline')

// LUMEN_NO_RGB=1: a second (test) instance must leave the keyboard to the one already running.
const SUPPORTED = process.platform === 'linux' && !process.env.LUMEN_NO_RGB
const PING_MS = 1000 // the helper restores the lamps after 3 s without a message
const MAX_RESTARTS = 5
const MAX_QUEUE = 256 * 1024 // bytes waiting in the pipe; frames beyond that are dropped

let child = null
let seq = 0
const pending = new Map() // req -> { resolve, reject, timer }
let devices = []
let error = null // why the helper is unavailable (German, shown in the UI)
let restarts = 0
let quitting = false
let pinger = null
// Devices whose firmware effect a volatile hardware effect replaced; kept here so it survives
// renderer reloads and helper restarts. Cleared by replug (device vanishes) or the user.
const hwVolatile = new Set()

// Inside a packaged app the script lives in app.asar.unpacked (python cannot read the archive).
const script = () => path.join(__dirname, 'rgb', 'lumen_rgb.py').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`)

function broadcast() {
  const list = devices.map((d) => ({ ...d, hwVolatile: d.hwVolatile || hwVolatile.has(d.id) }))
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('rgb:devices', { devices: list, error })
}

function onLine(line) {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    return
  }
  if (msg.event === 'devices') {
    const ids = new Set(msg.devices.map((d) => d.id))
    for (const id of hwVolatile) if (!ids.has(id)) hwVolatile.delete(id)
    for (const d of msg.devices) if (d.hwVolatile) hwVolatile.add(d.id)
    devices = msg.devices
    broadcast()
    return
  }
  // Live data for effects: pressed keys, CPU load, audio samples, frames per second.
  if (msg.event === 'keys' || msg.event === 'sys' || msg.event === 'stats' || msg.event === 'audio') {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send('rgb:event', msg)
    return
  }
  const p = msg.re != null && pending.get(msg.re)
  if (!p) return
  pending.delete(msg.re)
  clearTimeout(p.timer)
  if (msg.ok) p.resolve(msg)
  else p.reject(new Error(msg.error || 'Das Licht-Programm hat einen Fehler gemeldet.'))
}

function write(obj) {
  if (!child?.stdin.writable) return false
  child.stdin.write(`${JSON.stringify(obj)}\n`)
  return true
}

function call(cmd, args = {}, timeout = 8000) {
  start()
  return new Promise((resolve, reject) => {
    const req = ++seq
    if (!write({ ...args, cmd, req })) return reject(new Error(error || 'Das Licht-Programm läuft nicht.'))
    const timer = setTimeout(() => {
      pending.delete(req)
      reject(new Error('Das Licht-Programm antwortet nicht.'))
    }, timeout)
    pending.set(req, { resolve, reject, timer })
  })
}

function start() {
  if (!SUPPORTED || child || quitting || restarts >= MAX_RESTARTS) return
  const cache = path.join(app.getPath('userData'), 'rgb-lamps.json')
  const proc = spawn('python3', ['-I', '-B', script(), '--cache', cache], { stdio: ['pipe', 'pipe', 'inherit'] })
  child = proc
  error = null
  proc.stdin.on('error', () => {})
  proc.on('error', (e) => {
    error = e.code === 'ENOENT' ? 'python3 ist nicht installiert – das Licht braucht python3.' : `Licht-Programm: ${e.message}`
  })
  readline.createInterface({ input: proc.stdout }).on('line', onLine)
  pinger ??= setInterval(() => write({ cmd: 'ping' }), PING_MS)
  proc.on('exit', (code, signal) => {
    if (child !== proc) return
    child = null
    for (const [req, p] of pending) {
      clearTimeout(p.timer)
      p.reject(new Error('Das Licht-Programm wurde beendet.'))
      pending.delete(req)
    }
    devices = []
    if (quitting) return
    console.error('[rgb] helper exited', code, signal)
    // A fresh helper hands every lamp back to the firmware on start (it is not "active").
    if (restarts < MAX_RESTARTS && !error) {
      restarts++
      setTimeout(start, 1000)
    } else {
      error ??= 'Das Licht-Programm ist mehrfach abgestürzt.'
      clearInterval(pinger)
      pinger = null
    }
    broadcast()
  })
}

/** Hands all lamps back to the firmware effect and stops key/CPU watching (fire and forget). */
function restore() {
  write({ cmd: 'restore' })
  write({ cmd: 'watch', keys: false, sys: false })
  write({ cmd: 'audio', source: null })
}

/** Restores the lamps when the window's page dies or reloads: its effect loop is gone. */
function attach(win) {
  if (!SUPPORTED) return
  const wc = win.webContents
  wc.on('render-process-gone', restore)
  wc.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) restore()
  })
  win.on('closed', restore)
}

function register() {
  if (!SUPPORTED) return
  ipcMain.handle('rgb:list', async (_e, rescan) => {
    try {
      const r = await call('list', { rescan: !!rescan }, 30_000)
      devices = r.devices
      error = null
    } catch (e) {
      error ??= e.message
    }
    return { devices: devices.map((d) => ({ ...d, hwVolatile: d.hwVolatile || hwVolatile.has(d.id) })), error }
  })
  ipcMain.on('rgb:frames', (_e, frames) => {
    if (!frames || typeof frames !== 'object' || !child || child.stdin.writableLength > MAX_QUEUE) return
    const clean = {}
    for (const [id, hex] of Object.entries(frames)) if (typeof hex === 'string' && /^[0-9a-f]*$/.test(hex) && hex.length <= 6 * 4096) clean[id] = hex
    write({ cmd: 'frames', frames: clean })
  })
  ipcMain.handle('rgb:restore', (_e, id) => call('restore', typeof id === 'string' ? { id } : {}))
  ipcMain.handle('rgb:status', () => call('status'))
  ipcMain.handle('rgb:watch', (_e, opts) => call('watch', { keys: !!opts?.keys, sys: !!opts?.sys }))
  ipcMain.handle('rgb:audio', (_e, source, app) => call('audio', { source: ['pc', 'app', 'mic'].includes(source) ? source : null, app: typeof app === 'string' ? app : null }))
  ipcMain.handle('rgb:audio-apps', () => call('audio_apps'))
  ipcMain.handle('rgb:hw-effect', async (_e, opts) => {
    const r = await call('hw_effect', { ...(opts && typeof opts === 'object' ? opts : {}) })
    if (typeof opts?.id === 'string') hwVolatile.add(opts.id)
    broadcast()
    return r
  })
  // The only way the keyboard's flash memory is ever written: an explicit, confirmed click.
  ipcMain.handle('rgb:save-flash', (_e, id, confirm) => call('save_flash', { id, confirm: confirm === true }))
  ipcMain.handle('rgb:hw-seen', async (_e, id) => {
    hwVolatile.delete(id)
    await call('hw_seen', { id })
    broadcast()
  })

  // Quit: close the helper's stdin (it restores on EOF) and give it a moment before exiting.
  app.on('before-quit', (event) => {
    if (quitting || !child) return
    quitting = true
    event.preventDefault()
    const proc = child
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearInterval(pinger)
      app.quit()
    }
    proc.once('exit', finish)
    // A helper stuck in a device call gets SIGTERM, which also restores before it exits.
    setTimeout(() => {
      if (proc.exitCode === null) proc.kill('SIGTERM')
      setTimeout(finish, 400)
    }, 800)
    proc.stdin.end()
  })
}

module.exports = { register, attach, start }
