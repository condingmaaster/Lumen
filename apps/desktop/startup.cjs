// Discord's "Windows-Einstellungen": open Lumen when the computer starts, start it minimized, and keep it running
// in the tray when the window is closed (voice, notifications and the overlay stay on). Stored next to the app's
// other files in userData/desktop.json, because the main process needs them before any page has loaded.
const { app, ipcMain, Menu, Tray } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const DEFAULTS = { openAtLogin: false, startMinimized: false, closeToTray: false }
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
      fs.writeFileSync(f, `[Desktop Entry]\nType=Application\nName=Lumen\nExec="${exe.replace(/"/g, '\\"')}" ${HIDDEN_ARG}\n${icon && !icon.includes('.asar') ? `Icon=${icon}\n` : ''}X-GNOME-Autostart-enabled=true\nNoDisplay=false\n`)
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

/** Before the window exists: read the settings. Returns whether this start should stay out of sight. */
function init() {
  load()
  return settings.startMinimized && process.argv.includes(HIDDEN_ARG)
}

/** With the main window: tray, close-to-tray and the settings bridge. */
function register(win, iconPath) {
  icon = iconPath
  updateTray(win, iconPath)
  app.on('before-quit', () => (quitting = true))
  win.on('close', (event) => {
    if (quitting || !tray) return
    event.preventDefault()
    win.hide()
  })
  ipcMain.handle('startup:get', () => ({ ...settings, autostartWorks: process.platform !== 'linux' || app.isPackaged || !!process.env.APPIMAGE }))
  ipcMain.handle('startup:set', (_event, patch) => {
    for (const k of Object.keys(DEFAULTS)) if (typeof patch?.[k] === 'boolean') settings[k] = patch[k]
    store()
    applyLogin()
    updateTray(win, iconPath)
    return { ...settings }
  })
  // A click on a notification: the window comes back out of the tray.
  ipcMain.on('startup:show', () => showWindow(win))
}

module.exports = { init, register, showWindow, hasTray: () => !!tray }
