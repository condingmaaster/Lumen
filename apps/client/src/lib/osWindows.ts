/**
 * Multi-screen: a floating chat window pulled out over the edge of Lumen becomes a real window of its own
 * (put it on another monitor); pulled back onto Lumen it is a floating window again.
 *
 * The new window belongs to this page (window.open of an empty page): the chat is rendered into it from
 * here (components/OsWindows.tsx), with the same connection, sign-in and state. A second Lumen page would
 * mean a second sign-in session fighting over the same login.
 */
import { create } from 'zustand'
import { closePop, popChat, undockChat, useDock } from './dock'

export interface OsWindow {
  channelId: string
  thread?: boolean
  win: Window
}

export const useOsWindows = create<{ wins: OsWindow[] }>(() => ({ wins: [] }))

/** The window name: Electron lets exactly these through (main.cjs). */
const nameOf = (channelId: string) => `lumen-pop-${channelId.replace(/[^\w-]/g, '_')}`

/** Can this browser/app open windows of its own here (not on phones, not inside the Android app)? */
export const osWindowsPossible = () => typeof window.open === 'function' && !/LumenAndroid|Android|iPhone|iPad/.test(navigator.userAgent)

/**
 * Opens a chat in a window of its own at this place on the screen (screen pixels). Null when the browser
 * blocked it. The floating window in Lumen stays until the caller removes it.
 */
export function openOsWindow(chat: { channelId: string; thread?: boolean }, box: { left: number; top: number; width: number; height: number }): Window | null {
  const open = useOsWindows.getState().wins.find((w) => w.channelId === chat.channelId)
  if (open && !open.win.closed) {
    open.win.focus()
    return open.win
  }
  const features = `popup=yes,width=${Math.round(box.width)},height=${Math.round(box.height)},left=${Math.round(box.left)},top=${Math.round(box.top)}`
  let win: Window | null = null
  try {
    win = window.open('', nameOf(chat.channelId), features)
  } catch {
    win = null
  }
  if (!win) return null
  useOsWindows.setState((s) => ({ wins: [...s.wins.filter((w) => w.channelId !== chat.channelId), { channelId: chat.channelId, thread: chat.thread, win }] }))
  return win
}

/** Forgets a window that was closed (by its X, or by Lumen). */
export function dropOsWindow(channelId: string) {
  useOsWindows.setState((s) => ({ wins: s.wins.filter((w) => w.channelId !== channelId) }))
}

/** Closes a chat's own window. */
export function closeOsWindow(channelId: string) {
  const w = useOsWindows.getState().wins.find((x) => x.channelId === channelId)
  dropOsWindow(channelId)
  if (w && !w.win.closed) w.win.close()
}

/** Pulled back onto Lumen: the chat floats in Lumen again, where the window was (page pixels). */
export function backIntoLumen(channelId: string, at: { x: number; y: number }) {
  const w = useOsWindows.getState().wins.find((x) => x.channelId === channelId)
  if (!w) return
  closeOsWindow(channelId)
  popChat(channelId, w.thread, at)
}

/** Where a box in Lumen's page lies on the screen (the browser's own bars above the page roughly counted in). */
export function onScreen(r: { left: number; top: number; width: number; height: number }) {
  const bars = Math.max(0, outerHeight - innerHeight)
  return { left: screenX + r.left, top: screenY + bars + r.top, width: r.width, height: r.height }
}

/**
 * A floating or docked chat of Lumen into a window of its own at this place on the screen. False when the
 * browser blocked the window: the chat then stays where it was.
 */
export function popOut(channelId: string, box: { left: number; top: number; width: number; height: number }) {
  const { pops, chats } = useDock.getState()
  const chat = pops.find((p) => p.channelId === channelId) ?? chats.find((c) => c.channelId === channelId)
  if (!chat) return false
  if (!openOsWindow(chat, box)) return false
  closePop(channelId, false)
  undockChat(channelId, false)
  return true
}

if (typeof window !== 'undefined') {
  // Lumen reloads or closes: its windows would stay behind empty.
  addEventListener('pagehide', () => {
    for (const w of useOsWindows.getState().wins) if (!w.win.closed) w.win.close()
  })
}
