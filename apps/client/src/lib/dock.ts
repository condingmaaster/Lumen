// Andocken: panels docked around the chat column on this device (desktop and tablet). The running call
// (DM call or server voice channel) and any number of chats, channels and threads can sit above, below,
// left or right of the main view, so several things stay open at once. Local only (localStorage), never
// sent anywhere; the phone layout ignores it.

import { create } from 'zustand'
import { load, save } from './storage'
import type { Rect } from './callWindow'

export type DockSide = 'top' | 'bottom' | 'left' | 'right'
export const DOCK_SIDES: DockSide[] = ['top', 'bottom', 'left', 'right']

export const SIDE_NAMES: Record<DockSide, string> = {
  top: 'Oben',
  bottom: 'Unten',
  left: 'Links',
  right: 'Rechts',
}

/** A docked chat: a channel, a DM or a thread, shown with its full chat view. */
export interface DockedChat {
  channelId: string
  side: DockSide
  thread?: boolean
}

export const MAX_DOCKED_CHATS = 6

/** Width (left/right) or height (top/bottom) of each dock zone in px. */
export const DOCK_RANGE: Record<DockSide, { min: number; max: number; base: number }> = {
  top: { min: 160, max: 720, base: 320 },
  bottom: { min: 160, max: 720, base: 300 },
  left: { min: 260, max: 760, base: 380 },
  right: { min: 260, max: 760, base: 400 },
}

interface DockState {
  chats: DockedChat[]
  /** Where the running call docks; null = not docked (window, bar or its own page). */
  call: DockSide | null
  /** The last side the call was docked to (the dock button uses it again). */
  lastCall: DockSide
  sizes: Partial<Record<DockSide, number>>
  /** While a call window or panel is dragged: the zone it would dock to on release. */
  hover: DockSide | null
  /** Zones that show their panels as tabs (one at a time) instead of side by side. */
  tabs: Partial<Record<DockSide, boolean>>
  /** The shown tab per zone: a channel id, or 'call'. */
  active: Partial<Record<DockSide, string>>
}

const isSide = (v: unknown): v is DockSide => typeof v === 'string' && (DOCK_SIDES as string[]).includes(v)

function validChats(v: unknown): DockedChat[] {
  if (!Array.isArray(v)) return []
  const out: DockedChat[] = []
  for (const c of v) {
    if (!c || typeof c !== 'object') continue
    const { channelId, side, thread } = c as Record<string, unknown>
    if (typeof channelId !== 'string' || !isSide(side) || out.some((x) => x.channelId === channelId)) continue
    out.push(thread === true ? { channelId, side, thread: true } : { channelId, side })
    if (out.length >= MAX_DOCKED_CHATS) break
  }
  return out
}

export const clampDock = (side: DockSide, px: number) => Math.round(Math.min(DOCK_RANGE[side].max, Math.max(DOCK_RANGE[side].min, px)))

function validTabs(v: unknown): DockState['tabs'] {
  const out: DockState['tabs'] = {}
  if (!v || typeof v !== 'object') return out
  for (const k of DOCK_SIDES) if ((v as Record<string, unknown>)[k] === true) out[k] = true
  return out
}

function validSizes(v: unknown): DockState['sizes'] {
  const out: DockState['sizes'] = {}
  if (!v || typeof v !== 'object') return out
  for (const k of DOCK_SIDES) {
    const n = (v as Record<string, unknown>)[k]
    if (typeof n === 'number' && Number.isFinite(n)) out[k] = clampDock(k, n)
  }
  return out
}

const stored = load<Record<string, unknown>>('lumen.dock', {}) ?? {}

export const useDock = create<DockState>(() => ({
  chats: validChats(stored.chats),
  call: null,
  lastCall: isSide(stored.lastCall) ? stored.lastCall : 'top',
  sizes: validSizes(stored.sizes),
  hover: null,
  tabs: validTabs(stored.tabs),
  active: {},
}))

useDock.subscribe((s, prev) => {
  if (s.chats !== prev.chats || s.sizes !== prev.sizes || s.lastCall !== prev.lastCall || s.tabs !== prev.tabs)
    save('lumen.dock', { chats: s.chats, sizes: s.sizes, lastCall: s.lastCall, tabs: s.tabs })
})

export const dockSize = (s: DockState, side: DockSide) => s.sizes[side] ?? DOCK_RANGE[side].base

export const isDocked = (channelId: string) => useDock.getState().chats.some((c) => c.channelId === channelId)

/** Docks a chat (or moves it when it is docked already). The oldest one leaves when the dock is full. */
export function dockChat(channelId: string, side: DockSide = 'right', thread = false) {
  useDock.setState((s) => {
    const rest = s.chats.filter((c) => c.channelId !== channelId)
    const next = [...rest, thread ? { channelId, side, thread } : { channelId, side }]
    return { chats: next.slice(-MAX_DOCKED_CHATS), active: { ...s.active, [side]: channelId } }
  })
}

export const undockChat = (channelId: string) => useDock.setState((s) => ({ chats: s.chats.filter((c) => c.channelId !== channelId) }))

/** One step earlier (-1) or later (+1) among the panels of its side. */
export function shiftDocked(channelId: string, step: -1 | 1) {
  useDock.setState((s) => {
    const me = s.chats.find((c) => c.channelId === channelId)
    if (!me) return {}
    const same = s.chats.filter((c) => c.side === me.side)
    const i = same.indexOf(me)
    const other = same[i + step]
    if (!other) return {}
    const chats = [...s.chats]
    const a = chats.indexOf(me)
    const b = chats.indexOf(other)
    ;[chats[a], chats[b]] = [chats[b], chats[a]]
    return { chats }
  })
}

export const dockCall = (side: DockSide) => useDock.setState((s) => ({ call: side, lastCall: side, active: { ...s.active, [side]: 'call' } }))
export const undockCall = () => useDock.setState({ call: null })

export const setDockSize = (side: DockSide, px: number | null) =>
  useDock.setState((s) => {
    const sizes = { ...s.sizes }
    if (px == null) delete sizes[side]
    else sizes[side] = clampDock(side, px)
    return { sizes }
  })

export const setDockHover = (side: DockSide | null) => {
  if (useDock.getState().hover !== side) useDock.setState({ hover: side })
}

/** Tabs on or off for a zone. */
export const setDockTabs = (side: DockSide, on: boolean) => useDock.setState((s) => ({ tabs: { ...s.tabs, [side]: on || undefined } }))

/** Shows one tab of a zone (a channel id, or 'call'). */
export const showDockTab = (side: DockSide, key: string) => useDock.setState((s) => ({ active: { ...s.active, [side]: key } }))

/** Settings: every docked chat leaves and the zones get their default sizes. */
export const resetDock = () => useDock.setState({ chats: [], sizes: {}, call: null, lastCall: 'top', tabs: {}, active: {} })

/** How close (px) the pointer must come to an edge of the chat column to dock there. */
export const SNAP = 56

/**
 * The dock zone under the pointer while dragging: within SNAP px of an edge of the chat column (inside
 * or just outside it), the nearest edge wins. Null elsewhere, or when the column is too small.
 */
export function snapZone(x: number, y: number, chat: Rect | null): DockSide | null {
  if (!chat || chat.width < 320 || chat.height < 240) return null
  const right = chat.left + chat.width
  const bottom = chat.top + chat.height
  if (x < chat.left - SNAP || x > right + SNAP || y < chat.top - SNAP || y > bottom + SNAP) return null
  const d: [DockSide, number][] = [
    ['top', Math.abs(y - chat.top)],
    ['bottom', Math.abs(bottom - y)],
    ['left', Math.abs(x - chat.left)],
    ['right', Math.abs(right - x)],
  ]
  let best: [DockSide, number] | null = null
  for (const e of d) if (e[1] <= SNAP && (!best || e[1] < best[1])) best = e
  return best?.[0] ?? null
}

/** Where a dock zone would appear inside the chat column (the drop preview). */
export function zoneRect(side: DockSide, chat: Rect, size: number): Rect {
  const w = Math.min(size, chat.width * 0.6)
  const h = Math.min(size, chat.height * 0.6)
  if (side === 'top') return { left: chat.left, top: chat.top, width: chat.width, height: h }
  if (side === 'bottom') return { left: chat.left, top: chat.top + chat.height - h, width: chat.width, height: h }
  if (side === 'left') return { left: chat.left, top: chat.top, width: w, height: chat.height }
  return { left: chat.left + chat.width - w, top: chat.top, width: w, height: chat.height }
}
