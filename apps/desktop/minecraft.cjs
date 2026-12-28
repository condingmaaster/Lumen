// "Minecraft live": receives the game state from the Lumen Licht Fabric mod
// (integrations/minecraft-fabric/PROTOKOLL.md) and forwards it to the renderer, which draws it on
// the keyboard (apps/client/src/lib/rgb/minecraft.ts).
//
// Security: listens on 127.0.0.1 only and only while the renderer asks for it (effect chosen and
// Lumen-Licht on). Every request needs the token from the token file (random, mode 0600, created
// here); compared in constant time. Only POST /minecraft/state, at most 64 KB, no CORS (a browser
// page cannot even send the custom header without a preflight, which is refused).
const { app, BrowserWindow, ipcMain } = require('electron')
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')

const PORT = 47823
const MAX_BODY = 64 * 1024
const SEND_MS = 50 // at most 20 messages a second to the renderer; events in between are merged
const MAX_EVENTS = 64
const RETRY_MS = 5000
const SCAN_MS = 5000

let server = null
let wanted = false
let retry = null
let scanner = null
let token = null
let pending = null // { msg, events } waiting for the throttle
let flushTimer = null
let lastSend = 0
let lastBadEmit = 0
const status = { listening: false, error: null, lastAt: 0, badTokenAt: 0, minecraft: null }

// Same place on every platform as the mod looks: appData is $XDG_CONFIG_HOME or ~/.config on Linux,
// %APPDATA% on Windows and ~/Library/Application Support on macOS. Not userData: that is named
// after the package ("lumen-desktop") in a source checkout.
const tokenPath = () => path.join(app.getPath('appData'), 'Lumen', 'minecraft-token')

function emitStatus() {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('mc:status', { ...status })
}

/** Reuses a valid token from the file (the mod may already have read it), else writes a new one. */
function ensureToken() {
  const file = tokenPath()
  try {
    const old = fs.readFileSync(file, 'utf8').trim()
    if (/^[\x21-\x7e]{32,4096}$/.test(old)) {
      if (process.platform !== 'win32') fs.chmodSync(file, 0o600)
      return old
    }
  } catch {}
  const fresh = crypto.randomBytes(32).toString('hex')
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  fs.writeFileSync(file, `${fresh}\n`, { mode: 0o600 })
  if (process.platform !== 'win32') fs.chmodSync(file, 0o600)
  return fresh
}

const digest = (s) => crypto.createHash('sha256').update(s).digest()
// Hashing first gives equal lengths, so timingSafeEqual neither throws nor leaks the length.
const sameToken = (given) => typeof given === 'string' && !!token && crypto.timingSafeEqual(digest(given), digest(token))

function flush() {
  flushTimer = null
  if (!pending) return
  const { msg, events } = pending
  pending = null
  lastSend = Date.now()
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('mc:state', { ...msg, events })
}

function accept(msg) {
  const fresh = Array.isArray(msg.events) ? msg.events.filter((e) => e && typeof e === 'object').slice(0, MAX_EVENTS) : []
  const events = [...(pending?.events ?? []), ...fresh].slice(-MAX_EVENTS)
  pending = { msg: { v: msg.v, seq: msg.seq, time: msg.time, state: msg.state ?? null }, events }
  const first = status.lastAt === 0
  status.lastAt = Date.now()
  if (first) emitStatus()
  const wait = SEND_MS - (Date.now() - lastSend)
  if (wait <= 0) flush()
  else flushTimer ??= setTimeout(flush, wait)
}

function reply(req, res, code, headers = {}) {
  res.writeHead(code, { connection: 'close', ...headers }).end()
  req.resume() // drain (bounded by the timeouts below) instead of reading it
}

function handle(req, res) {
  if ((req.url ?? '').split('?')[0] !== '/minecraft/state') return reply(req, res, 404)
  if (req.method !== 'POST') return reply(req, res, 405, { allow: 'POST' })
  // Browsers always send Origin on such requests; the mod never does.
  if (req.headers.origin) return reply(req, res, 403)
  const host = String(req.headers.host ?? '').replace(/:\d+$/, '')
  if (host !== '127.0.0.1' && host !== 'localhost') return reply(req, res, 403)
  if (!sameToken(req.headers['x-lumen-token'])) {
    status.badTokenAt = Date.now()
    if (status.badTokenAt - lastBadEmit > 1000) {
      lastBadEmit = status.badTokenAt
      emitStatus()
    }
    return reply(req, res, 401)
  }
  if (Number(req.headers['content-length']) > MAX_BODY) return reply(req, res, 413)
  const chunks = []
  let size = 0
  let done = false
  req.on('data', (c) => {
    if (done) return
    size += c.length
    if (size > MAX_BODY) {
      done = true
      res.writeHead(413, { connection: 'close' }).end()
      req.destroy()
      return
    }
    chunks.push(c)
  })
  req.on('end', () => {
    if (done) return
    done = true
    let msg
    try {
      msg = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      return res.writeHead(400, { connection: 'close' }).end()
    }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || (msg.state != null && typeof msg.state !== 'object')) return res.writeHead(400, { connection: 'close' }).end()
    accept(msg)
    res.writeHead(204).end()
  })
  req.on('error', () => {})
}

/** Is a Minecraft (Java) process running? Only on Linux (/proc), for the "Mod fehlt?" hint. */
async function scanMinecraft() {
  if (process.platform !== 'linux') return null
  try {
    const pids = (await fs.promises.readdir('/proc')).filter((p) => /^\d+$/.test(p))
    for (const pid of pids) {
      let cmd
      try {
        cmd = await fs.promises.readFile(`/proc/${pid}/cmdline`, 'utf8')
      } catch {
        continue
      }
      // The game client (vanilla or Fabric's Knot launcher), not e.g. a Gradle daemon building the mod.
      if (/java/.test(cmd.split('\0')[0]) && /net\.minecraft\.client\.main\.Main|KnotClient|--gameDir\0|org\.prismlauncher\.|org\.multimc\./.test(cmd)) return true
    }
  } catch {
    return null
  }
  return false
}

async function scanTick() {
  const found = await scanMinecraft()
  if (found !== status.minecraft) {
    status.minecraft = found
    emitStatus()
  }
}

function listen() {
  clearTimeout(retry)
  retry = null
  if (!wanted || server) return
  try {
    token = ensureToken()
  } catch (e) {
    status.error = `Der Schlüssel für Minecraft ließ sich nicht anlegen: ${e.message}`
    emitStatus()
    return
  }
  const srv = http.createServer(handle)
  srv.requestTimeout = 5000
  srv.headersTimeout = 3000
  srv.keepAliveTimeout = 5000
  server = srv
  srv.on('error', (e) => {
    if (server !== srv) return
    server = null
    status.listening = false
    status.error =
      e.code === 'EADDRINUSE'
        ? `Port ${PORT} ist belegt – läuft noch ein anderes Programm dafür (z. B. test_receiver.py)? Lumen versucht es weiter.`
        : `Minecraft-Empfang: ${e.message}`
    emitStatus()
    if (wanted) retry = setTimeout(listen, RETRY_MS)
  })
  srv.listen(PORT, '127.0.0.1', () => {
    if (server !== srv) return
    status.listening = true
    status.error = null
    emitStatus()
  })
  scanner ??= setInterval(() => void scanTick(), SCAN_MS)
  void scanTick()
}

function stop() {
  clearTimeout(retry)
  retry = null
  clearInterval(scanner)
  scanner = null
  clearTimeout(flushTimer)
  flushTimer = null
  pending = null
  if (server) {
    server.close()
    // The mod's HTTP client keeps its connection open; without this close() would wait for it.
    server.closeAllConnections()
    server = null
  }
  status.listening = false
  status.error = null
  emitStatus()
}

function register() {
  ipcMain.handle('mc:enable', (_e, on) => {
    wanted = on === true
    if (wanted) listen()
    else stop()
    return { ...status }
  })
  ipcMain.handle('mc:status', () => ({ ...status }))
  app.on('before-quit', () => {
    wanted = false
    if (server) stop()
  })
}

module.exports = { register }
