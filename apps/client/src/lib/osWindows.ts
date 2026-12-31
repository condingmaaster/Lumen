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
import { load, save } from './storage'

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

type Box = { left: number; top: number; width: number; height: number }

/** Where each chat's own window was last (screen pixels, so also which monitor); only on this device. */
const BOXES = 'lumen.oswins'
const isBox = (b: unknown): b is Box => {
  const x = b as Box
  return !!x && [x.left, x.top, x.width, x.height].every((n) => typeof n === 'number' && Number.isFinite(n)) && x.width > 0 && x.height > 0
}
// Hand-edited or broken entries are left out: a window must never open at NaN or with no size.
const boxes: Record<string, Box> = Object.fromEntries(Object.entries(load<Record<string, unknown>>(BOXES, {})).filter(([, b]) => isBox(b))) as Record<string, Box>
const fresh: Record<string, Box> = {}

/** The window's current place, noted while it is open (kept when it closes). */
export const noteBox = (channelId: string, box: Box) => void (fresh[channelId] = box)

/** Where this chat's own window was last, if it had one. */
export const lastBox = (channelId: string): Box | null => fresh[channelId] ?? boxes[channelId] ?? null

function keepBox(channelId: string) {
  const b = fresh[channelId]
  if (!b) return
  delete boxes[channelId]
  boxes[channelId] = b
  // The 20 newest are enough.
  for (const k of Object.keys(boxes).slice(0, -20)) delete boxes[k]
  save(BOXES, boxes)
}

/** Forgets a window that was closed (by its X, or by Lumen). */
export function dropOsWindow(channelId: string) {
  keepBox(channelId)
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
  // Its place over Lumen is not where it should come out again next time.
  delete fresh[channelId]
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

/** Lumen's stylesheets and theme into the other window, kept in step with theme changes. */
export function dress(doc: Document) {
  const sync = () => {
    const html = document.documentElement
    for (const a of [...doc.documentElement.attributes]) if (!html.hasAttribute(a.name)) doc.documentElement.removeAttribute(a.name)
    for (const a of [...html.attributes]) doc.documentElement.setAttribute(a.name, a.value)
    doc.body.className = document.body.className
  }
  doc.head.replaceChildren(
    ...[...document.querySelectorAll('style, link[rel="stylesheet"]')].map((n) => {
      const c = n.cloneNode(true) as HTMLElement
      // Relative stylesheet links would resolve against about:blank.
      if (n instanceof HTMLLinkElement) c.setAttribute('href', n.href)
      return c
    }),
  )
  const meta = doc.createElement('meta')
  meta.setAttribute('charset', 'utf-8')
  doc.head.prepend(meta)
  sync()
  const watch = new MutationObserver(sync)
  watch.observe(document.documentElement, { attributes: true })
  watch.observe(document.body, { attributes: true, attributeFilter: ['class'] })
  // Stylesheets added later (a lazily loaded part of Lumen) come along too.
  const sheets = new MutationObserver((records) => {
    for (const r of records)
      for (const n of r.addedNodes)
        if (n instanceof HTMLStyleElement || (n instanceof HTMLLinkElement && n.rel === 'stylesheet')) {
          const c = n.cloneNode(true) as HTMLElement
          if (n instanceof HTMLLinkElement) c.setAttribute('href', n.href)
          doc.head.append(c)
        }
  })
  sheets.observe(document.head, { childList: true })
  return () => {
    watch.disconnect()
    sheets.disconnect()
  }
}

if (typeof window !== 'undefined') {
  // Lumen reloads or closes: its windows would stay behind empty. Their chats float in Lumen next time.
  addEventListener('pagehide', () => {
    for (const w of useOsWindows.getState().wins) {
      keepBox(w.channelId)
      popChat(w.channelId, w.thread)
      if (!w.win.closed) w.win.close()
    }
  })
}
