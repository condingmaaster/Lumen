// Lumen self-update: checks GitHub releases, downloads the package that matches how this copy was
// installed, verifies its SHA-256 and installs it. Ported from the BuildMC Launcher.
// Only Node built-ins; Electron is passed into init() so the pure helpers can be unit-tested.
const crypto = require('node:crypto')
const fs = require('node:fs')
const http = require('node:http')
const https = require('node:https')
const path = require('node:path')
const { spawn, execFile } = require('node:child_process')

const REPO = 'condingmaaster/Lumen'
const RELEASES_URL = `https://api.github.com/repos/${REPO}/releases?per_page=20`
const DOWNLOAD_PREFIX = `https://github.com/${REPO}/releases/download/`
const AFTER_UPDATE_ARG = '--after-update'
const FIRST_CHECK_MS = 15_000
const RECHECK_MS = 3 * 60 * 60_000
const REQUEST_TIMEOUT_MS = 20_000

/* ------------------------------------------------------------ pure helpers */

/** Digits of a tag or version: copes with `v0.2.0`, `Beta-0.1.3`, `0.2` and `0.2.0-beta.1` (suffix ignored, see parsePrerelease). */
function parseVersion(text) {
  const digits = String(text ?? '').replace(/[^0-9.]/g, ' ')
  const part = digits.split(/\s+/).find((p) => p && (p.includes('.') || /^\d+$/.test(p)))
  return part
    ? part
        .split('.')
        .filter(Boolean)
        .map((n) => Number.parseInt(n, 10))
        .filter(Number.isFinite)
    : []
}

/** The semver pre-release identifiers right after the version (`0.2.0-beta.1` -> ['beta', '1']), else []. */
function parsePrerelease(text) {
  const m = /\d+(?:\.\d+)*-([0-9A-Za-z][0-9A-Za-z.-]*)/.exec(String(text ?? ''))
  return m ? m[1].split('.') : []
}

/** Semver precedence of two pre-release identifier lists: numbers numerically and below words, a longer list wins a tie. */
function comparePrerelease(x, y) {
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const [a, b] = [x[i], y[i]]
    const [na, nb] = [/^\d+$/.test(a), /^\d+$/.test(b)]
    if (na && nb) {
      const d = Number(a) - Number(b)
      if (d) return d
    } else if (na !== nb) {
      return na ? -1 : 1
    } else if (a !== b) {
      return a < b ? -1 : 1
    }
  }
  return x.length - y.length
}

/** Numbers first; at equal numbers a pre-release (`0.2.0-beta.1`) is older than the release (`0.2.0`). */
function compareVersions(a, b) {
  const x = parseVersion(a)
  const y = parseVersion(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d) return d
  }
  const [px, py] = [parsePrerelease(a), parsePrerelease(b)]
  if (!px.length || !py.length) return py.length - px.length
  return comparePrerelease(px, py)
}

/** Is `candidate` newer than `current`? Missing parts count as 0, so 0.2 equals 0.2.0. */
function isNewer(candidate, current) {
  return parseVersion(candidate).length > 0 && compareVersions(candidate, current) > 0
}

/** The first release-note lines without Markdown clutter (at most `max`, each at most 110 chars). */
function summarize(body, max = 3) {
  return String(body ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('---'))
    .map((l) => l.replace(/^[-*+ ]+/, '').replaceAll('**', '').replaceAll('`', '').trim())
    .filter(Boolean)
    .map((l) => (Array.from(l).length > 110 ? `${Array.from(l).slice(0, 107).join('').trimEnd()}…` : l))
    .slice(0, max)
}

/**
 * How this copy of Lumen was installed. Only 'nsis', 'deb' and 'appimage' can update themselves;
 * 'store' (Microsoft Store updates itself), 'dev' (unpackaged) and 'manual' (anything else) never do.
 */
function detectKind({ platform, isPackaged, env = {}, execPath = '', exists = fs.existsSync }) {
  if (!isPackaged) return 'dev'
  if (platform === 'win32') {
    if (execPath.toLowerCase().includes('\\windowsapps\\')) return 'store'
    // The NSIS setup leaves its uninstaller next to Lumen.exe; an MSI (or zip) install has none, and the
    // Setup.exe over it would install Lumen a second time: that one gets the new .msi from the website.
    return exists(path.win32.join(path.win32.dirname(execPath), 'Uninstall Lumen.exe')) ? 'nsis' : 'manual'
  }
  if (platform === 'linux') {
    if (env.APPIMAGE) return 'appimage'
    // electron-builder installs the .deb under /opt/Lumen; anything else (e.g. a manual /usr/local copy) is not dpkg's.
    return execPath.startsWith('/opt/Lumen/') ? 'deb' : 'manual'
  }
  return 'manual'
}

const SELF_UPDATING = new Set(['nsis', 'deb', 'appimage'])

/** Name suffix of the release asset that belongs to an install kind (Lumen-Setup.exe, Lumen-Linux.deb, Lumen-Linux.AppImage). */
const SUFFIX = { nsis: '-setup.exe', deb: '.deb', appimage: '.appimage' }

/** The package for this install kind, never a foreign one: a .deb over an AppImage (or vice versa) would double-install. */
function matchingAsset(assets, kind) {
  const suffix = SUFFIX[kind]
  if (!suffix || !Array.isArray(assets)) return null
  return (
    assets.find((a) => {
      const n = String(a?.name ?? '').toLowerCase()
      return n.startsWith('lumen') && n.endsWith(suffix)
    }) ?? null
  )
}

/** `sha256:ab12…` from GitHub's asset digest -> lowercase hex, or null. */
function parseDigest(digest) {
  const m = /^sha256:([0-9a-f]{64})$/i.exec(String(digest ?? ''))
  return m ? m[1].toLowerCase() : null
}

/** File names come from the network: no paths, only harmless characters. */
function safeFilename(name) {
  return typeof name === 'string' && name.length > 0 && name.length < 128 && !name.includes('..') && /^[A-Za-z0-9._+-]+$/.test(name)
}

/** The newest release that is newer than `current` and has a package for this install kind. */
function pickRelease(releases, current, kind, allowPrerelease) {
  const best = (Array.isArray(releases) ? releases : [])
    .filter((r) => r && !r.draft && (allowPrerelease || !r.prerelease))
    .filter((r) => isNewer(r.tag_name, current) && matchingAsset(r.assets, kind))
    .sort((a, b) => compareVersions(b.tag_name, a.tag_name))[0]
  if (!best) return null
  const asset = matchingAsset(best.assets, kind)
  return {
    version: String(best.tag_name).replace(/^v/i, ''),
    name: best.name || best.tag_name,
    summary: summarize(best.body, 3),
    prerelease: !!best.prerelease,
    kind,
    filename: asset.name,
    url: asset.browser_download_url,
    size: Number(asset.size) || 0,
    sha256: parseDigest(asset.digest),
  }
}

/* ----------------------------------------------------------------- network */

/** Hosts a release download may be redirected to: GitHub itself and its asset CDNs (objects/release-assets.githubusercontent.com). */
function isGithubUrl(href) {
  try {
    const u = new URL(href)
    return u.protocol === 'https:' && (u.hostname === 'api.github.com' || u.hostname === 'github.com' || u.hostname.endsWith('.githubusercontent.com'))
  } catch {
    return false
  }
}

/** `allowRedirect` decides whether a redirect target may be followed (default: https to a GitHub host only). */
function request(url, { headers = {}, redirects = 5, allowRedirect = isGithubUrl } = {}) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('http://') ? http : https
    const req = lib.get(url, { headers: { 'User-Agent': 'Lumen-Updater', ...headers }, timeout: REQUEST_TIMEOUT_MS }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        if (redirects <= 0) return reject(new Error('Zu viele Weiterleitungen'))
        const next = new URL(res.headers.location, url).href
        if (!allowRedirect(next)) return reject(new Error('Weiterleitung zu einem nicht erlaubten Server'))
        return resolve(request(next, { headers, redirects: redirects - 1, allowRedirect }))
      }
      if (res.statusCode !== 200) {
        res.resume()
        return reject(new Error(`Server antwortete mit ${res.statusCode}`))
      }
      resolve(res)
    })
    req.on('timeout', () => req.destroy(new Error('Zeitüberschreitung')))
    req.on('error', reject)
  })
}

async function fetchReleases() {
  const res = await request(RELEASES_URL, { headers: { Accept: 'application/vnd.github+json' } })
  const chunks = []
  let size = 0
  for await (const c of res) {
    size += c.length
    if (size > 8_000_000) throw new Error('Antwort zu groß')
    chunks.push(c)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/** Without a known asset size a download may still not grow beyond this. */
const MAX_DOWNLOAD_BYTES = 600 * 1024 * 1024
const DOWNLOAD_SLACK_BYTES = 64 * 1024

/**
 * Streams `url` into `dest` (written as `dest.part`, renamed once the hash matches). Rejects on a wrong SHA-256
 * and aborts beyond `size` (the asset's size from the release list) plus a little slack.
 * `opts.allowRedirect` is for tests (see `request`).
 */
async function downloadVerified(url, dest, sha256, onProgress, { size = 0, ...opts } = {}) {
  const part = `${dest}.part`
  const max = size > 0 ? size + DOWNLOAD_SLACK_BYTES : MAX_DOWNLOAD_BYTES
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const res = await request(url, opts)
  const total = Number(res.headers['content-length']) || 0
  if (total > max) {
    res.destroy()
    throw new Error('Das Update ist größer als angekündigt')
  }
  const hash = crypto.createHash('sha256')
  let received = 0
  try {
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(part)
      const fail = (e) => {
        res.destroy()
        out.destroy()
        reject(e)
      }
      res.on('data', (c) => {
        received += c.length
        if (received > max) return fail(new Error('Das Update ist größer als angekündigt'))
        hash.update(c)
        onProgress?.(received, total)
      })
      res.on('error', fail)
      res.on('aborted', () => fail(new Error('Download abgebrochen')))
      out.on('error', fail)
      out.on('finish', resolve)
      res.pipe(out)
    })
    if (total && received !== total) throw new Error('Download unvollständig')
    if (sha256 && hash.digest('hex') !== sha256.toLowerCase()) {
      throw new Error('Das Update ist beschädigt angekommen (Prüfsumme stimmt nicht). Bitte später erneut versuchen.')
    }
    fs.renameSync(part, dest)
  } catch (e) {
    // On Windows the stream may still hold the file: a failed delete must not hide the real error.
    try {
      fs.rmSync(part, { force: true })
    } catch {}
    throw e
  }
}

/* --------------------------------------------------------- installing files */

/** SHA-256 (hex) of a file, streamed. */
function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    fs.createReadStream(file)
      .on('data', (c) => hash.update(c))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')))
  })
}

/**
 * Copies the downloaded file into a fresh private directory (mkdtemp, 0700) and hashes the copy: whatever is
 * installed afterwards is exactly what was verified, not what the download folder holds by then.
 * Returns `{ dir, copy }`; the caller removes `dir`.
 */
async function stageVerified(file, sha256, parent) {
  const dir = fs.mkdtempSync(path.join(parent, 'install-'))
  const copy = path.join(dir, path.basename(file))
  try {
    fs.copyFileSync(file, copy)
    if ((await hashFile(copy)) !== String(sha256).toLowerCase()) {
      throw new Error('Das Update ist beschädigt (Prüfsumme stimmt nicht). Bitte später erneut versuchen.')
    }
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true })
    throw e
  }
  return { dir, copy }
}

/** Puts the new AppImage in place of the running one: write beside it, chmod, rename (never a half file at the old path). */
function replaceFile(src, target) {
  const tmp = `${target}.part`
  try {
    fs.copyFileSync(src, tmp)
    fs.chmodSync(tmp, 0o755)
    fs.renameSync(tmp, target)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
}

/** After a .deb replaced the binary Linux reports our own path as "... (deleted)". */
const cleanExecPath = (p) => p.replace(/ \(deleted\)$/, '')

function processAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return e.code === 'EPERM'
  }
}

/** Await before requestSingleInstanceLock(): after an update the old process may still hold it (waits at most 30 s, without blocking the event loop). */
async function waitForPrevious(argv = process.argv) {
  const i = argv.indexOf(AFTER_UPDATE_ARG)
  // Also as one word (--after-update=123): app.relaunch lets Chromium move switches away from their values.
  const joined = argv.find((a) => a.startsWith(`${AFTER_UPDATE_ARG}=`))
  const pid = Number.parseInt(joined ? joined.slice(AFTER_UPDATE_ARG.length + 1) : i >= 0 ? argv[i + 1] : '', 10)
  if (!Number.isInteger(pid) || pid === process.pid) return
  for (const end = Date.now() + 30_000; Date.now() < end && processAlive(pid); ) await new Promise((r) => setTimeout(r, 200))
}

/* ------------------------------------------------------------------ runtime */

function init({ app, ipcMain, BrowserWindow, Notification }) {
  const kind = detectKind({ platform: process.platform, isPackaged: app.isPackaged, env: process.env, execPath: process.execPath })
  const supported = SELF_UPDATING.has(kind)
  const stateFile = () => path.join(app.getPath('userData'), 'update.json')
  const updatesDir = () => path.join(app.getPath('userData'), 'updates')

  // Settings plus bookkeeping: { auto, prerelease, told, pending }.
  let state = { auto: true, prerelease: false, told: '', pending: '' }
  try {
    state = { ...state, ...JSON.parse(fs.readFileSync(stateFile(), 'utf8')) }
  } catch {}
  const save = () => {
    try {
      fs.writeFileSync(`${stateFile()}.tmp`, JSON.stringify(state))
      fs.renameSync(`${stateFile()}.tmp`, stateFile())
    } catch {}
  }

  // Set right before an install; if this start is that version (or newer), tell the client once.
  let justUpdated = state.pending && compareVersions(app.getVersion(), state.pending) >= 0 ? app.getVersion() : null
  if (state.pending) {
    state.pending = ''
    save()
  }

  const send = (data) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('update:event', data)
  }

  let latest = null
  let checking = null
  let applying = false

  async function check() {
    if (!supported) return { ok: true, supported: false, kind, current: app.getVersion(), info: null }
    checking ??= (async () => {
      try {
        latest = pickRelease(await fetchReleases(), app.getVersion(), kind, state.prerelease)
        return { ok: true, supported: true, kind, current: app.getVersion(), info: latest }
      } catch (e) {
        return { ok: false, supported: true, kind, current: app.getVersion(), error: String(e?.message ?? e) }
      } finally {
        checking = null
      }
    })()
    return checking
  }

  // Background check: tell the client, and the user too when Lumen is not in front.
  async function background() {
    if (!state.auto || applying) return
    const r = await check()
    if (!r.info) return
    send({ type: 'found', info: r.info })
    if (state.told !== r.info.version && !BrowserWindow.getAllWindows().some((w) => w.isFocused())) {
      state.told = r.info.version
      save()
      new Notification({ title: 'Für Lumen ist ein Update verfügbar', body: r.info.summary[0] ?? `Version ${r.info.version}` }).show()
    }
  }

  async function apply() {
    if (!supported) throw new Error('Diese Installation kann sich nicht selbst aktualisieren')
    if (applying) throw new Error('Das Update läuft bereits')
    applying = true
    try {
      // Re-check instead of trusting anything from the window: only what the release list says gets installed.
      const r = await check()
      if (!r.ok) throw new Error('Update-Server nicht erreichbar')
      const info = r.info
      if (!info) throw new Error('Kein Update mehr verfügbar')
      if (!info.sha256) throw new Error('Zu diesem Update fehlt die Prüfsumme – bitte von der Projektseite herunterladen')
      if (!info.url.startsWith(DOWNLOAD_PREFIX) || !safeFilename(info.filename)) throw new Error('Ungültiges Veröffentlichungspaket')

      const file = path.join(updatesDir(), info.filename)
      let last = 0
      await downloadVerified(
        info.url,
        file,
        info.sha256,
        (got, total) => {
          if (Date.now() - last < 150 && got !== total) return
          last = Date.now()
          send({ type: 'progress', phase: 'download', received: got, total: total || info.size })
        },
        { size: info.size },
      )
      send({ type: 'progress', phase: 'install' })
      for (const f of fs.readdirSync(updatesDir())) if (f !== info.filename) fs.rmSync(path.join(updatesDir(), f), { recursive: true, force: true })

      // Hash again right before installing, on a private copy (closes the window between download and install).
      const staged = await stageVerified(file, info.sha256, updatesDir())
      state.pending = info.version
      save()
      let failed = true
      try {
        await install(staged.copy)
        failed = false
      } catch (e) {
        state.pending = ''
        save()
        throw e
      } finally {
        // The NSIS installer runs on after we exit; its copy is swept on the next update.
        if (failed || kind !== 'nsis') fs.rmSync(staged.dir, { recursive: true, force: true })
        // Installed in place: the downloaded package isn't needed any more.
        if (!failed && kind !== 'nsis') fs.rmSync(file, { force: true })
      }
    } finally {
      applying = false
    }
  }

  /** Starts a detached process; resolves once it runs, rejects when it can't start (blocked by a virus scanner, missing). */
  function start(exe, args, options) {
    return new Promise((resolve, reject) => {
      const child = spawn(exe, args, { detached: true, stdio: 'ignore', ...options })
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
      child.once('error', (e) => reject(new Error(`Konnte nicht gestartet werden: ${e.message}`)))
    })
  }

  function relaunch(exe, args = []) {
    // The AppImage runtime sets these for the old image; a child must not inherit them.
    const env = { ...process.env }
    for (const k of ['APPIMAGE', 'APPDIR', 'ARGV0', 'OWD']) delete env[k]
    return start(exe, [...args, AFTER_UPDATE_ARG, String(process.pid)], { env })
  }

  async function install(file) {
    if (kind === 'nsis') {
      // Silent per-user install; --updated/--force-run make the installer start the new version afterwards.
      // Quitting only once it runs: otherwise Lumen would close and nothing would be installed.
      await start(file, ['/S', '--updated', '--force-run'])
    } else if (kind === 'deb') {
      // pkexec shows the system password dialog; Lumen never sees the password.
      await new Promise((resolve, reject) =>
        execFile('pkexec', ['dpkg', '-i', file], (err) =>
          err ? reject(new Error('Update abgebrochen: Die Passwortabfrage wurde abgelehnt oder dpkg ist gescheitert')) : resolve(),
        ),
      )
      await relaunch(cleanExecPath(process.execPath))
    } else {
      const target = process.env.APPIMAGE
      if (!target) throw new Error('Pfad des AppImage unbekannt')
      replaceFile(file, target)
      await relaunch(target)
    }
    // Let the window draw its last message, then leave so the installer can replace us.
    setTimeout(() => {
      require('electron').session.defaultSession.flushStorageData()
      app.exit(0)
    }, 600)
  }

  ipcMain.handle('update:state', () => ({
    version: app.getVersion(),
    kind,
    supported,
    auto: state.auto,
    prerelease: state.prerelease,
    latest,
  }))
  ipcMain.handle('update:options', (_event, o) => {
    if (typeof o?.auto === 'boolean') state.auto = o.auto
    if (typeof o?.prerelease === 'boolean' && o.prerelease !== state.prerelease) {
      state.prerelease = o.prerelease
      latest = null
    }
    save()
  })
  ipcMain.handle('update:check', async () => {
    const r = await check()
    // A manual check from the settings page also raises the notice card.
    if (r.info) send({ type: 'found', info: r.info })
    return r
  })
  ipcMain.handle('update:apply', async () => {
    try {
      await apply()
      return { ok: true }
    } catch (e) {
      return { ok: false, error: String(e?.message ?? e) }
    }
  })
  ipcMain.handle('update:updated', () => {
    const v = justUpdated
    justUpdated = null
    return v
  })

  if (supported) {
    setTimeout(function tick() {
      void background()
        .catch(() => {})
        .finally(() => setTimeout(tick, RECHECK_MS))
    }, FIRST_CHECK_MS)
  }
}

module.exports = {
  init,
  waitForPrevious,
  parseVersion,
  parsePrerelease,
  compareVersions,
  isNewer,
  summarize,
  detectKind,
  matchingAsset,
  parseDigest,
  safeFilename,
  pickRelease,
  isGithubUrl,
  downloadVerified,
  hashFile,
  stageVerified,
  replaceFile,
  cleanExecPath,
}
