// Floating call window (Nebula Float): geometry and UI mode, kept apart from the voice connection.
// The math is ported from the Float kit's Float-Adapter.mjs (and covered by its Float-Test.mjs).

import { create } from 'zustand'

export type CallView = 'ring' | 'direct' | 'group' | 'share'
export interface Rect {
  left: number
  top: number
  width: number
  height: number
}
interface Size {
  width: number
  height: number
}

const limit = (x: number, min: number, max: number) => Math.max(min, Math.min(x, max))

/** Default width/height and minimum width/height per view. */
const SIZES: Record<CallView, [number, number, number, number]> = {
  ring: [418, 484, 320, 410],
  direct: [548, 376, 352, 275],
  group: [780, 550, 352, 350],
  share: [780, 550, 352, 350],
}
export const minSize = (view: CallView) => ({ width: SIZES[view][2], height: SIZES[view][3] })

const BORDER = 7

/** The free window for a view: saved size and position, clamped into the viewport (7px border). */
export function place(view: CallView, viewport: Size, saved: Partial<Rect> = {}): Rect {
  const [w, h, minW, minH] = SIZES[view]
  const width = limit(saved.width ?? w, Math.min(minW, viewport.width - 14), viewport.width - 14)
  const height = limit(saved.height ?? h, Math.min(minH, viewport.height - 14), viewport.height - 14)
  return {
    left: limit(saved.left ?? Math.round((viewport.width - width) / 2), BORDER, viewport.width - width - BORDER),
    top: limit(saved.top ?? Math.round((viewport.height - height) / 2), BORDER, viewport.height - height - BORDER),
    width,
    height,
  }
}

/** "Auf Chatgröße": the visible middle column, inset by the border. Never written back as the free size. */
export const fit = (chat: Rect): Rect => ({
  left: chat.left + BORDER,
  top: chat.top + BORDER,
  width: chat.width - 14,
  height: chat.height - 14,
})

/** Pulling a fitted window loose keeps the same point of the grip under the pointer. */
export function detach(view: CallView, viewport: Size, saved: Partial<Rect>, fitted: Rect, pointerX: number): Rect {
  const free = place(view, viewport, saved)
  const ratio = limit((pointerX - fitted.left) / fitted.width, 0, 1)
  return place(view, viewport, { ...free, left: pointerX - ratio * free.width, top: fitted.top })
}

/** Keeps a box of the given size fully on screen. */
export const clampBox = (left: number, top: number, width: number, height: number, viewport: Size) => ({
  left: Math.round(limit(left, BORDER, viewport.width - width - BORDER)),
  top: Math.round(limit(top, BORDER, viewport.height - height - BORDER)),
})

/** The middle column the window fits to (Shell marks it). */
export function chatRect(): Rect | null {
  const el = document.querySelector<HTMLElement>('[data-lm-center]')
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, width: r.width, height: r.height }
}

/** The fitted rect, or null when the column is too small to be worth fitting to. */
export function fittedRect(): Rect | null {
  const c = chatRect()
  if (!c) return null
  const r = fit(c)
  return r.width > 280 && r.height > 240 ? r : null
}

export const viewport = (): Size => ({ width: innerWidth, height: innerHeight })

/** Which window a frame is: the running call (and its own ring card), or a ring card for another call. */
export type Slot = 'call' | 'ring'

interface Geo {
  anchor: { left: number; top: number } | null
  fit: boolean
}

interface CallWindowState {
  /** Where the user put the window (top-left); shared by the ring card and the call stage. */
  anchor: { left: number; top: number } | null
  /** User-resized sizes per view. */
  sizes: Partial<Record<CallView, Size>>
  /** Window fills the chat column. */
  fit: boolean
  /** Call shrunk to the small bar. */
  mini: boolean
  /** A server voice call shown as a window (DM calls always float unless docked or minimized). */
  popped: boolean
  miniPos: { left: number; top: number } | null
  /** Channel of the call the window belongs to; a new call starts with a fresh window. */
  session: string | null
  /** A ring card that arrived during another running call has its own geometry, tagged per ring. */
  ring: (Geo & { token: number; channel: string }) | null
}

export const useCallWindow = create<CallWindowState>(() => ({
  anchor: null,
  sizes: {},
  fit: false,
  mini: false,
  popped: false,
  miniPos: null,
  session: null,
  ring: null,
}))

const NO_GEO: Geo = { anchor: null, fit: false }

/** The geometry a frame of this slot reads (stable object, safe in selectors). */
export const geoOf = (s: CallWindowState, slot: Slot): Geo => (slot === 'ring' ? (s.ring ?? NO_GEO) : s)

/** Writes position/fit of one slot only; the other window never moves along. */
export function setGeo(slot: Slot, patch: Partial<Geo> | ((g: Geo) => Partial<Geo>)) {
  useCallWindow.setState((s) => {
    const p = typeof patch === 'function' ? patch(geoOf(s, slot)) : patch
    if (slot === 'call') return p
    const ring = s.ring ?? { ...NO_GEO, token: 0, channel: '' }
    return { ring: { ...ring, ...p } }
  })
}

let rings = 0
/** A ring card during another call: fresh centred geometry under a new token. */
export function openRing(channel: string) {
  const token = ++rings
  useCallWindow.setState({ ring: { ...NO_GEO, token, channel } })
  return token
}

/** Drops that ring's geometry unless a newer ring (same channel or not) has replaced it. */
export function closeRing(token: number) {
  if (useCallWindow.getState().ring?.token === token) useCallWindow.setState({ ring: null })
}

/**
 * A new call (or ring) gets a centred, unfitted window; the bar keeps its spot. (Docking lives in lib/dock.) A call accepted from a
 * separate ring card opens where that card was.
 */
export function startCallSession(channelId: string) {
  const s = useCallWindow.getState()
  if (s.session === channelId) return
  const r = s.ring?.channel === channelId ? s.ring : null
  useCallWindow.setState({
    session: channelId,
    anchor: r?.anchor ?? null,
    fit: r?.fit ?? false,
    mini: false,
    popped: false,
    ...(r ? { ring: null } : {}),
  })
}

/** The running call ended. A separate ring card (another call) keeps its own geometry. */
export function endCallSession() {
  useCallWindow.setState({ session: null, fit: false, mini: false, popped: false })
}

/** The free rect of a view from the slot's saved anchor and the view's size. */
export function freeRect(view: CallView, slot: Slot = 'call'): Rect {
  const s = useCallWindow.getState()
  return place(view, viewport(), { ...s.sizes[view], ...geoOf(s, slot).anchor })
}
