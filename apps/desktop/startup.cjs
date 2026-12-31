// Discord's "Windows-Einstellungen": open Lumen when the computer starts, start it minimized, and keep it running
// in the tray when the window is closed (voice, notifications and the overlay stay on), and hardware acceleration. Stored next to the app's
// other files in userData/desktop.json, because the main process needs them before any page has loaded.
const { app, ipcMain, Menu, Tray } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const DEFAULTS = { openAtLogin: false, startMinimized: false, closeToTray: false, hardwareAcceleration: true }
const HIDDEN_ARG = '--lumen-hidden'
let settings = { ...DEFAULTS }
let tray = null
let quitting = false
let icon = ''

const file = () => path.join(app.getPath('userData'), 'desktop.json')
function load() {
  try {
    const s = JSON.parse(fs.readFileSync(file(), 'utf8'))
    for (const k of Object.keys(DEFAULTS)) if (typeof s[k] === 'boolean') settings[k] = s[k]
  } catch {
    /* first start or unreadable: defaults */
  }
}
function store() {
  try {
    fs.writeFileSync(`${file()}.tmp`, JSON.stringify(settings))
    fs.renameSync(`${file()}.tmp`, file())
  } catch (e) {
    console.error('[startup] save', e)
  }
}

// Linux has no login-item API: an XDG autostart entry does it (the AppImage path when run from one).
const autostartFile = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'lumen.desktop')
function applyLogin() {
  if (process.platform === 'linux') {
    const f = autostartFile()
    try {
      if (!settings.openAtLogin) return void fs.rmSync(f, { force: true })
      const exe = process.env.APPIMAGE || process.execPath
      // A development run (electron .) has no app of its own to start.
      if (!app.isPackaged && !process.env.APPIMAGE) return
      fs.mkdirSync(path.dirname(f), { recursive: true })
      // Desktop Entry quoting: \ " ` $ escaped inside the quotes, then every \ doubled again for the string value
      // (so a real backslash ends up as four), % doubled (it starts field codes).
      const quoted = exe.replace(/[\\"`$]/g, (c) => `\\${c}`).replace(/\\/g, '\\\\').replace(/%/g, '%%')
      fs.writeFileSync(f, `[Desktop Entry]\nType=Application\nName=Lumen\nExec="${quoted}" ${HIDDEN_ARG}\n${icon && !icon.includes('.asar') ? `Icon=${icon}\n` : ''}X-GNOME-Autostart-enabled=true\nNoDisplay=false\n`)
    } catch (e) {
      console.error('[startup] autostart', e)
    }
    return
  }
  app.setLoginItemSettings({ openAtLogin: settings.openAtLogin, args: [HIDDEN_ARG] })
}

function showWindow(win) {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function updateTray(win, iconPath) {
  if (!settings.closeToTray) {
    tray?.destroy()
    tray = null
    return
  }
  if (tray) return
  try {
    tray = new Tray(iconPath)
    tray.setToolTip('Lumen')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Lumen öffnen', click: () => showWindow(win) },
        { type: 'separator' },
        { label: 'Lumen beenden', click: () => app.quit() },
      ]),
    )
    tray.on('click', () => showWindow(win))
  } catch (e) {
    // No tray on this desktop: closing quits as before.
    console.error('[startup] tray', e)
    tray = null
  }
}

/** Before the app is ready (main.cjs top level): read the settings, and drop the GPU if it is switched off. */
function early() {
  load()
  // Discord's "Hardwarebeschleunigung": off helps with flicker, black windows or broken GPU drivers.
  if (!settings.hardwareAcceleration) app.disableHardwareAcceleration()
}

/** Before the window exists: whether this start should stay out of sight. */
function init() {
  return settings.startMinimized && process.argv.includes(HIDDEN_ARG)
}

// Hardware acceleration takes effect at the next start: Lumen starts again by itself (the AppImage, not its
// temporary mount, when run from one).
// The new process waits for this one to be gone (update.cjs waitForPrevious), as quitting can take a moment
// (the keyboard lamps are handed back first): it would otherwise find the app still running and just close.
function restart() {
  const old = process.argv.slice(1)
  const args = old.filter((a, i) => a !== HIDDEN_ARG && !a.startsWith('--after-update') && old[i - 1] !== '--after-update').concat(`--after-update=${process.pid}`)
  app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE, args } : { args })
  app.quit()
}

/** With the main window: tray, close-to-tray and the settings bridge. */
function register(win, iconPath) {
  icon = iconPath
  updateTray(win, iconPath)
  app.on('before-quit', () => (quitting = true))
  // Windows shutdown / log-off skips before-quit: the window must close for real then (and the login gets
  // written to disk, see main.cjs will-quit).
  win.on('query-session-end', () => (quitting = true))
  win.on('session-end', () => (quitting = true))
  // macOS: a click on the Dock icon brings the hidden window back. Not the activate that comes with the start
  // itself, which would undo "Minimiert starten".
  setTimeout(() => app.on('activate', () => showWindow(win)), 2000)
  win.on('close', (event) => {
    if (quitting || !tray) return
    event.preventDefault()
    // Without a visible tray icon the window goes to the taskbar instead, so it can still be found.
    if (trayShows()) win.hide()
    else win.minimize()
  })
  ipcMain.handle('startup:get', () => ({ ...settings, gpuNow: app.isHardwareAccelerationEnabled?.() ?? true, autostartWorks: process.platform !== 'linux' || app.isPackaged || !!process.env.APPIMAGE }))
  ipcMain.handle('startup:set', (_event, patch) => {
    for (const k of Object.keys(DEFAULTS)) if (typeof patch?.[k] === 'boolean') settings[k] = patch[k]
    store()
    applyLogin()
    updateTray(win, iconPath)
    return { ...settings }
  })
  // A click on a notification: the window comes back out of the tray.
  ipcMain.on('startup:show', () => showWindow(win))
  ipcMain.on('startup:restart', () => restart())
}

// GNOME shows no tray icons without an extension, and Electron can't tell: a hidden start there could leave
// Lumen with no way back but starting it again, so it starts minimized instead.
const trayShows = () => !!tray && !(process.platform === 'linux' && /gnome/i.test(process.env.XDG_CURRENT_DESKTOP || ''))

module.exports = { early, init, register, showWindow, hasTray: trayShows }
