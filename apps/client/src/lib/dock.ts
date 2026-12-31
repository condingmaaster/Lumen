// Andocken: panels docked around the chat column on this device (desktop and tablet). The running call
// (DM call or server voice channel) and any number of chats, channels and threads can sit above, below,
// left or right of the main view, so several things stay open at once. Local only (localStorage), never
// sent anywhere; the phone layout ignores it.

import { create } from 'zustand'
import { load, onOtherTab, save } from './storage'
import { toast } from './toast'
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
  /** Folded to its title bar in a left or right zone: the other panels there get the room. */
  collapsed?: boolean
  /** Its share of the zone next to the others there (1 when not set; the divider between two panels moves it). */
  grow?: number
}

export const MAX_DOCKED_CHATS = 6
const GROW_MIN = 0.15
const GROW_MAX = 8

/**
 * Lists that dock and pop like chats: the member list of a server, the pinned messages, threads and media of a
 * chat. They use a key of their own in place of a channel id ("members:<spaceId>", "pins:<channelId>", "threads:<channelId>", "media:<channelId>"),
 * and the quick lists (mentions, saved, tasks …: "quick:<kind>"), the friends page ("friends:all") and the search of a chat ("search:<channelId>").
 */
export type PanelKind = 'members' | 'pins' | 'threads' | 'media' | 'quick' | 'friends' | 'search' | 'dms' | 'profile' | 'sounds' | 'voice' | 'image' | 'video' | 'notes' | 'settings' | 'emoji' | 'events' | 'channels' | 'poll' | 'msg' | 'active' | 'file' | 'code' | 'clip'
export const panelKey = (kind: PanelKind, id: string) => `${kind}:${id}`
export const FRIENDS_PANEL = panelKey('friends', 'all')
/** "Gerade aktiv": friends in voice channels or calls (the right column of the friends page). */
export const ACTIVE_PANEL = panelKey('active', 'all')
/** The list of direct messages beside a server's channels. */
export const DMS_PANEL = panelKey('dms', 'all')
/** The soundboard of the running call. */
export const SOUNDS_PANEL = panelKey('sounds', 'call')
/** The notepad (components/NotesPanel). */
export const NOTES_PANEL = panelKey('notes', 'mine')
/** The emoji picker pinned as a window (components/StickerPicker). */
export const EMOJI_PANEL = panelKey('emoji', 'pinned')
export function parsePanel(key: string): { kind: PanelKind; id: string } | null {
  const m = /^(members|pins|threads|media|quick|friends|search|dms|profile|sounds|voice|image|video|notes|settings|emoji|events|channels|poll|msg|active|file|code|clip):(.+)$/.exec(key)
  return m ? { kind: m[1] as PanelKind, id: m[2] } : null
}

/** A chat popped out into a floating window over the app ("ploppen"). */
export interface PoppedChat {
  channelId: string
  thread?: boolean
  left: number
  top: number
  width: number
  height: number
  /** Folded up to its title bar (the height stays for unfolding). */
  collapsed?: boolean
  /** See-through while the pointer is elsewhere. */
  faded?: boolean
  /** How much of it shows then (Alt + mouse wheel on its title bar), 0.4 when not set. */
  fade?: number
  /** Always in front of the windows that aren't. */
  pinned?: boolean
  /** Put away into the bar at the bottom (PopWindows), keeping its place for when it comes back. */
  minimized?: boolean
  /** Parked at a screen edge: pushed out but for a strip, it slides in under the pointer. */
  parked?: 'left' | 'right'
  /** Maximised: the box it goes back to. */
  restore?: { left: number; top: number; width: number; height: number }
  /** Snapped to half the screen (it has `restore` too, and goes back there like a maximised one). */
  snap?: SnapSpot
}

/** The least of a see-through window that still shows (Alt + mouse wheel). Up here: the stored windows use it on load. */
export const FADE_MIN = 0.15
const clampFade = (v: number) => Math.round(Math.min(1, Math.max(FADE_MIN, v)) * 100) / 100

/** Where a window can snap: a half of the screen or a quarter (a corner). */
export type SnapSpot = 'left' | 'right' | 'tl' | 'tr' | 'bl' | 'br'
const SNAP_SPOTS: readonly string[] = ['left', 'right', 'tl', 'tr', 'bl', 'br']

export const MAX_POPS = 4
export const POP_MIN = { width: 300, height: 260 }
export const POP_BASE = { width: 400, height: 520 }
/** A new window's size: a video opens wide (16:9 under the title bar), a picture squarer, everything else as a chat. */
function popBase(key: string) {
  const kind = parsePanel(key)?.kind
  return kind === 'video' ? { width: 480, height: 310 } : kind === 'image' ? { width: 480, height: 420 } : kind === 'settings' ? { width: 560, height: 640 } : kind === 'emoji' ? { width: 384, height: 440 } : kind === 'channels' ? { width: 280, height: 520 } : kind === 'poll' ? { width: 400, height: 380 } : kind === 'msg' ? { width: 440, height: 260 } : kind === 'active' ? { width: 320, height: 420 } : kind === 'file' || kind === 'code' ? { width: 520, height: 440 } : kind === 'clip' ? { width: 480, height: 320 } : POP_BASE
}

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
  /** With it: among the panels already there, the one it would go before (null: at the end; undefined: no choice). */
  hoverBefore?: string | null
  /** Zones that show their panels as tabs (one at a time) instead of side by side. */
  tabs: Partial<Record<DockSide, boolean>>
  /** Zones folded to a slim bar of icons (one per panel), the main view getting the room. */
  slim: Partial<Record<DockSide, boolean>>
  /** The shown tab per zone: a channel id, or 'call'. */
  active: Partial<Record<DockSide, string>>
  /** Floating chat windows, the last one on top. */
  pops: PoppedChat[]
  /** While a list item is dragged over the chat column away from its edges: it would open as a window. */
  floatHover: boolean
}

const isSide = (v: unknown): v is DockSide => typeof v === 'string' && (DOCK_SIDES as string[]).includes(v)

function validChats(v: unknown): DockedChat[] {
  if (!Array.isArray(v)) return []
  const out: DockedChat[] = []
  for (const c of v) {
    if (!c || typeof c !== 'object') continue
    const { channelId, side, thread, collapsed, grow } = c as Record<string, unknown>
    if (typeof channelId !== 'string' || !isSide(side) || out.some((x) => x.channelId === channelId)) continue
    out.push({
      channelId,
      side,
      ...(thread === true ? { thread: true } : {}),
      ...(collapsed === true ? { collapsed: true } : {}),
      ...(typeof grow === 'number' && Number.isFinite(grow) && grow > 0 ? { grow: Math.min(GROW_MAX, Math.max(GROW_MIN, grow)) } : {}),
    })
    if (out.length >= MAX_DOCKED_CHATS) break
  }
  return out
}

export const clampDock = (side: DockSide, px: number) => Math.round(Math.min(DOCK_RANGE[side].max, Math.max(DOCK_RANGE[side].min, px)))

function validPops(v: unknown): PoppedChat[] {
  if (!Array.isArray(v)) return []
  const out: PoppedChat[] = []
  for (const c of v) {
    if (!c || typeof c !== 'object') continue
    const { channelId, thread, left, top, width, height, collapsed, faded, fade, pinned, minimized, parked, restore, snap } = c as Record<string, unknown>
    const nums = [left, top, width, height]
    if (typeof channelId !== 'string' || !nums.every((n) => typeof n === 'number' && Number.isFinite(n)) || out.some((x) => x.channelId === channelId)) continue
    out.push({
      channelId,
      ...(thread === true ? { thread: true } : {}),
      ...fitPop(left as number, top as number, width as number, height as number),
      // A folded window may sit lower than its full height allows.
      ...(collapsed === true ? { collapsed: true, top: Math.round(Math.max(8, Math.min(top as number, (typeof innerHeight === 'number' ? innerHeight : 800) - 48))) } : {}),
      ...(faded === true ? { faded: true, ...(typeof fade === 'number' && Number.isFinite(fade) ? { fade: clampFade(fade) } : {}) } : {}),
      ...(pinned === true ? { pinned: true } : {}),
      ...(minimized === true ? { minimized: true } : {}),
      ...(parked === 'left' || parked === 'right' ? { parked } : {}),
      ...(validBox(restore) ? { restore: fitPop(restore.left, restore.top, restore.width, restore.height) } : {}),
      ...(validBox(restore) && typeof snap === 'string' && SNAP_SPOTS.includes(snap) ? { snap: snap as SnapSpot, ...snapBox(snap as SnapSpot) } : {}),
    })
    if (out.length >= MAX_POPS) break
  }
  return out
}

/** Keeps a floating window within its size limits, fully on screen top to bottom and at least 120 px across. */
export function fitPop(left: number, top: number, width: number, height: number) {
  const vw = typeof innerWidth === 'number' ? innerWidth : 1280
  const vh = typeof innerHeight === 'number' ? innerHeight : 800
  const w = Math.round(Math.max(POP_MIN.width, Math.min(width, vw - 16)))
  const h = Math.round(Math.max(POP_MIN.height, Math.min(height, vh - 16)))
  return {
    left: Math.round(Math.max(8 - w + 120, Math.min(left, vw - 120))),
    top: Math.round(Math.max(8, Math.min(top, vh - h - 8))),
    width: w,
    height: h,
  }
}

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

const readDock = () => {
  const stored = load<Record<string, unknown>>('lumen.dock', {}) ?? {}
  return {
    chats: validChats(stored.chats),
    lastCall: isSide(stored.lastCall) ? stored.lastCall : ('top' as DockSide),
    sizes: validSizes(stored.sizes),
    tabs: validTabs(stored.tabs),
    slim: validTabs(stored.slim),
    // A chat is docked or floating, never both (only hand-edited data could have it twice).
    pops: validPops(stored.pops).filter((p) => !validChats(stored.chats).some((c) => c.channelId === p.channelId)),
  }
}

export const useDock = create<DockState>(() => ({ ...readDock(), call: null, hover: null, active: {}, floatHover: false }))
// Changed in another tab: this one follows, so its next change doesn't write the old layout back over it.
onOtherTab('lumen.dock', () => useDock.setState(readDock()))

useDock.subscribe((s, prev) => {
  if (s.chats !== prev.chats || s.sizes !== prev.sizes || s.lastCall !== prev.lastCall || s.tabs !== prev.tabs || s.slim !== prev.slim || s.pops !== prev.pops)
    save('lumen.dock', { chats: s.chats, sizes: s.sizes, lastCall: s.lastCall, tabs: s.tabs, slim: s.slim, pops: s.pops })
})

export const dockSize = (s: DockState, side: DockSide) => s.sizes[side] ?? DOCK_RANGE[side].base

export const isDocked = (channelId: string) => useDock.getState().chats.some((c) => c.channelId === channelId)

/** The panel or window just opened by hand: it takes the focus once it shows (components/dockParts useFreshFocus). */
let fresh: string | null = null
export const takeFresh = (key: string) => fresh === key && !(fresh = null)
/** Panels or windows shrinking away right now (dockParts closeWithFlight), each with what keeps it after all. */
export const leaving = new Map<string, () => void>()

/** Docks a chat (or moves it when it is docked already). The oldest one leaves when the dock is full. */
export function dockChat(channelId: string, side: DockSide = 'right', thread = false) {
  // Docked again while it closes: it stays.
  leaving.get(channelId)?.()
  useDock.setState((s) => {
    const had = s.chats.find((c) => c.channelId === channelId)
    // Only newly docked ones take the focus; one moved to another edge keeps being folded (its share was of the old zone).
    if (!had) fresh = channelId
    const rest = s.chats.filter((c) => c !== had)
    const me: DockedChat = { channelId, side, ...(thread ? { thread } : {}), ...(had?.collapsed ? { collapsed: true } : {}) }
    // Let go between two panels just now: there, else at the end.
    const gap = lastGap && lastGap.side === side && Date.now() - lastGap.t < GAP_MS ? lastGap.before : null
    lastGap = null
    const at = gap ? rest.findIndex((c) => c.channelId === gap && c.side === side) : -1
    const all = at < 0 ? [...rest, me] : [...rest.slice(0, at), me, ...rest.slice(at)]
    // Over the limit the oldest others give way, never the one just docked (it may have gone in first).
    const gone = all.filter((c) => c !== me).slice(0, Math.max(0, all.length - MAX_DOCKED_CHATS))
    tooMany(gone.map((chat) => ({ chat, at: 0 })))
    const next = all.filter((c) => !gone.includes(c))
    // Docked into a folded zone: it opens, else the new panel would only be an icon.
    const slim = s.slim[side] ? { ...s.slim, [side]: undefined } : s.slim
    return { chats: next, active: { ...s.active, [side]: channelId }, pops: s.pops.filter((p) => p.channelId !== channelId), slim }
  })
}

/** What was closed last (newest at the end), for Ctrl+Shift+T; only for this session. */
const closed: ({ pop: PoppedChat } | { chat: DockedChat; at: number })[] = []
const remember = (e: (typeof closed)[number]) => {
  closed.push(e)
  if (closed.length > 10) closed.shift()
}

/** Over the limit the oldest gives way; it can come back with Ctrl+Shift+T. */
function tooMany(gone: (typeof closed)[number][]) {
  if (!gone.length) return
  gone.forEach(remember)
  toast(gone.some((g) => 'pop' in g) ? `Höchstens ${MAX_POPS} Fenster: das älteste ist zu. Strg+Shift+T holt es zurück.` : `Höchstens ${MAX_DOCKED_CHATS} angedockte Felder: das älteste ist zu. Strg+Shift+T holt es zurück.`, { kind: 'info' })
}

/** Closes a docked panel; `keep` false when it only moves on (into the main view), so Ctrl+Shift+T skips it. */
export const undockChat = (channelId: string, keep = true) =>
  useDock.setState((s) => {
    const me = s.chats.find((c) => c.channelId === channelId)
    if (me && keep) remember({ chat: me, at: s.chats.indexOf(me) })
    return { chats: s.chats.filter((c) => c !== me) }
  })

/** The zone across from this one (left ↔ right, top ↔ bottom). */
export const OPPOSITE: Record<DockSide, DockSide> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }

/** Everything in a zone and the zone across swap places, with their sizes and tab settings (the call too). */
export function swapZones(side: DockSide) {
  const o = OPPOSITE[side]
  const flip = (x: DockSide) => (x === side ? o : x === o ? side : x)
  useDock.setState((s) => ({
    chats: s.chats.map((c) => (c.side === side || c.side === o ? { ...c, side: flip(c.side) } : c)),
    sizes: { ...s.sizes, [side]: s.sizes[o], [o]: s.sizes[side] },
    tabs: { ...s.tabs, [side]: s.tabs[o], [o]: s.tabs[side] },
    active: { ...s.active, [side]: s.active[o], [o]: s.active[side] },
    call: s.call ? flip(s.call) : s.call,
  }))
}

/** Closes every panel in a zone (each can come back with Ctrl+Shift+T). */
export function closeZone(side: DockSide) {
  for (const c of useDock.getState().chats.filter((x) => x.side === side).reverse()) undockChat(c.channelId)
}

/** Ctrl+Shift+T: the panel or window closed last comes back where it was; its key, or null for nothing left. */
export function reopenClosed(): string | null {
  for (let e = closed.pop(); e; e = closed.pop()) {
    const key = 'pop' in e ? e.pop.channelId : e.chat.channelId
    const { chats, pops } = useDock.getState()
    // Open again meanwhile: nothing to bring back for it.
    if (chats.some((c) => c.channelId === key) || pops.some((p) => p.channelId === key)) continue
    if ('pop' in e) {
      const next = [...pops, { ...e.pop, ...fitPop(e.pop.left, e.pop.top, e.pop.width, e.pop.height) }]
      tooMany(next.slice(0, -MAX_POPS).map((pop) => ({ pop })))
      useDock.setState({ pops: next.slice(-MAX_POPS) })
    }
    else if (chats.length < MAX_DOCKED_CHATS) useDock.setState({ chats: [...chats.slice(0, e.at), e.chat, ...chats.slice(e.at)] })
    // The dock is full: it comes back as a window instead.
    else popChat(key, e.chat.thread)
    return key
  }
  return null
}

/** Moves a docked panel within its zone to just before `before` (another panel's key there), or to the end for null. */
export function moveDocked(channelId: string, before: string | null) {
  useDock.setState((s) => {
    const me = s.chats.find((c) => c.channelId === channelId)
    if (!me || before === channelId) return {}
    const rest = s.chats.filter((c) => c !== me)
    const same = rest.filter((c) => c.side === me.side)
    const target = before ? same.find((c) => c.channelId === before) : null
    const at = target ? rest.indexOf(target) : same.length ? rest.indexOf(same[same.length - 1]) + 1 : rest.length
    const chats = [...rest.slice(0, at), me, ...rest.slice(at)]
    return chats.every((c, i) => c === s.chats[i]) ? {} : { chats }
  })
}

/** The divider between two panels of a zone moved: their shares of it (null puts both back to equal). */
export function setDockedGrow(shares: Record<string, number | null>) {
  useDock.setState((s) => ({
    chats: s.chats.map((c) => {
      if (!(c.channelId in shares)) return c
      const g = shares[c.channelId]
      return g === null ? { ...c, grow: undefined } : { ...c, grow: Math.round(Math.min(GROW_MAX, Math.max(GROW_MIN, g)) * 1000) / 1000 }
    }),
  }))
}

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

/** The panel under a point along a zone (its key, null past the last): where a drop lands among them. */
function gapAt(side: DockSide, x: number, y: number): string | null | undefined {
  if (typeof document === 'undefined') return undefined
  const zone = document.querySelector<HTMLElement>(`.lm-dockzone[data-dock="${side}"]:not([data-slim]):not([data-tabbed])`)
  const panels = zone ? [...zone.querySelectorAll<HTMLElement>(':scope > .lm-dockpanel[data-dock-key]')] : []
  if (panels.length < 1) return undefined
  const across = side === 'left' || side === 'right'
  for (const p of panels) {
    const r = p.getBoundingClientRect()
    if ((across ? y : x) < (across ? r.top + r.height / 2 : r.left + r.width / 2)) return p.dataset.dockKey!
  }
  return null
}

/**
 * The spot shown when the drag ended, for dockChat right after the release (the drag clears the hover just
 * before it docks). Only that moment: a cancelled drag followed by a menu's "dock right" goes to the end.
 */
let lastGap: { side: DockSide; before: string | null; t: number } | null = null
const GAP_MS = 250
/** A drag given up (Esc, a cancelled pointer): no spot to remember. */
export const forgetGap = () => void (lastGap = null)

/** With the pointer: also which spot among the zone's panels (not for the call, which has one place). */
export const setDockHover = (side: DockSide | null, x?: number, y?: number) => {
  const s = useDock.getState()
  const before = side && x != null && y != null ? gapAt(side, x, y) : undefined
  // Hover ending: what was shown is what the release means.
  lastGap = !side && s.hover && s.hoverBefore !== undefined ? { side: s.hover, before: s.hoverBefore, t: Date.now() } : null
  if (s.hover !== side || s.hoverBefore !== before) useDock.setState({ hover: side, hoverBefore: before })
}

/**
 * Pops a chat out into a floating window (it leaves the dock). With a point, the window's title bar lands
 * under it; otherwise new windows cascade from the middle. The oldest window closes when there are too many.
 */
type PopBox = { left: number; top: number; width: number; height: number }

/** Where each chat's floating window was last (only on this device), so it comes back there. */
const POP_BOXES = 'lumen.popboxes'
const readBoxes = (): Record<string, PopBox> => Object.fromEntries(Object.entries(load<Record<string, unknown>>(POP_BOXES, {}) ?? {}).filter((e): e is [string, PopBox] => validBox(e[1])))
let popBoxes = readBoxes()
onOtherTab(POP_BOXES, () => (popBoxes = readBoxes()))
function keepPopBox(p: PoppedChat) {
  // A maximised or snapped window comes back where it was before, not filling the screen.
  const b = p.restore ?? p
  delete popBoxes[p.channelId]
  popBoxes[p.channelId] = { left: b.left, top: b.top, width: b.width, height: b.height }
  for (const k of Object.keys(popBoxes).slice(0, -30)) delete popBoxes[k]
  save(POP_BOXES, popBoxes)
}

/** A free spot for a new window: the place near the middle that covers the other windows least. */
function freeSpot(others: PopBox[]): { left: number; top: number } {
  const vw = typeof innerWidth === 'number' ? innerWidth : 1280
  const vh = typeof innerHeight === 'number' ? innerHeight : 800
  const { width: w, height: h } = POP_BASE
  const mid = { left: vw / 2 - w / 2, top: 90 }
  if (!others.length) return mid
  let best = mid
  let bestScore = Infinity
  for (let top = 8; top <= Math.max(8, vh - h - 8); top += 32)
    for (let left = 8; left <= Math.max(8, vw - w - 8); left += 32) {
      let covered = 0
      for (const o of others) covered += Math.max(0, Math.min(left + w, o.left + o.width) - Math.max(left, o.left)) * Math.max(0, Math.min(top + h, o.top + o.height) - Math.max(top, o.top))
      // Covering less always wins; between equal spots the one nearer the usual place.
      const score = covered * 1000 + Math.hypot(left - mid.left, top - mid.top)
      if (score < bestScore) {
        bestScore = score
        best = { left, top }
      }
    }
  return best
}

/** The first window ever on this device: once, how docking works. */
const TIP = 'lumen.tip.dock'
function firstTip() {
  if (load<boolean>(TIP, false)) return
  save(TIP, true)
  setTimeout(() => toast('Tipp: Zieh das Fenster an der Titelleiste an einen Rand, dann dockt es dort an. Rechtsklick auf die Titelleiste zeigt alles Weitere.', { ttl: 9000 }), 600)
}

export function popChat(channelId: string, thread = false, at?: { x: number; y: number }) {
  // Opened again while it closes: it stays.
  leaving.get(channelId)?.()
  firstTip()
  useDock.setState((s) => {
    const had = s.pops.find((p) => p.channelId === channelId)
    // Only a window that shows anew (new, or back from the bar) takes the focus; one already in view is not mounted again.
    if (!had || had.minimized) fresh = channelId
    const rest = s.pops.filter((p) => p.channelId !== channelId)
    const last = popBoxes[channelId]
    // Pulled out to a spot: there. Else where this chat's window was last, else a free place.
    const size = popBase(channelId)
    const base = had ?? (at ? { left: at.x - 120, top: at.y - 18, ...size } : last ? { ...last } : { ...freeSpot(rest), ...size })
    // Already floating: it comes to the front as it is (pinned, maximised, folded or see-through), out of the bar.
    const win: PoppedChat = had ? { ...had, minimized: undefined } : { channelId, ...(thread ? { thread: true } : {}), ...fitPop(base.left, base.top, base.width, base.height) }
    tooMany([...rest, win].slice(0, -MAX_POPS).map((pop) => ({ pop })))
    return { pops: [...rest, win].slice(-MAX_POPS), chats: s.chats.filter((c) => c.channelId !== channelId) }
  })
}

export const closePop = (channelId: string, keep = true) =>
  useDock.setState((s) => {
    const me = s.pops.find((p) => p.channelId === channelId)
    if (me) keepPopBox(me)
    if (me && keep) remember({ pop: me })
    return { pops: s.pops.filter((p) => p !== me) }
  })

/** Folds a docked panel to its title bar or opens it again. */
export const setDockedCollapsed = (channelId: string, on: boolean) =>
  useDock.setState((s) => ({ chats: s.chats.map((c) => (c.channelId === channelId ? { ...c, collapsed: on || undefined } : c)) }))

/** Folds a floating window up to its title bar or opens it again; makes it see-through or solid; puts it away in the bar or back. */
export function setPopFlag(channelId: string, flag: 'collapsed' | 'faded' | 'pinned' | 'minimized', on: boolean) {
  useDock.setState((s) => ({ pops: s.pops.map((p) => (p.channelId === channelId ? { ...p, [flag]: on || undefined } : p)) }))
  // Back from the bar: in front.
  if (flag === 'minimized' && !on) raisePop(channelId)
  // Unfolded near the bottom: it moves up until it fits again.
  const me = useDock.getState().pops.find((p) => p.channelId === channelId)
  if (flag === 'collapsed' && !on && me) placePop(channelId, me)
}

/** A step more or less see-through (Alt + mouse wheel on the title bar); all the way solid it stops fading. */
export function stepPopFade(channelId: string, step: number) {
  useDock.setState((s) => ({
    pops: s.pops.map((p) => {
      if (p.channelId !== channelId) return p
      const now = p.faded ? (p.fade ?? 0.4) : 1
      const fade = clampFade(now + step)
      return fade >= 1 ? { ...p, faded: undefined, fade: undefined } : { ...p, faded: true, fade }
    }),
  }))
}

/** Parks a window at the left or right screen edge (null takes it back to where it was). */
export function parkPop(channelId: string, side: 'left' | 'right' | null) {
  useDock.setState((s) => ({ pops: s.pops.map((p) => (p.channelId === channelId ? { ...p, parked: side ?? undefined, collapsed: side ? undefined : p.collapsed } : p)) }))
}

/** The windows the last shake put away, to bring back on the next one. */
let shaken: string[] = []

/** A window shaken while dragged, like on Windows: all the others go into the bar, or come back from it. */
export function shakePop(channelId: string) {
  const { pops } = useDock.getState()
  const others = pops.filter((p) => p.channelId !== channelId && !p.minimized).map((p) => p.channelId)
  const back = others.length ? [] : shaken.filter((id) => pops.some((p) => p.channelId === id))
  // Put away again before bringing back: those from the shake before stay on the list too.
  shaken = others.length ? [...new Set([...shaken.filter((id) => id !== channelId && pops.some((p) => p.minimized && p.channelId === id)), ...others])] : []
  const flip = others.length ? others : back
  if (!flip.length) return
  useDock.setState({ pops: pops.map((p) => (flip.includes(p.channelId) ? { ...p, minimized: others.length ? true : undefined } : p)) })
}

/** Brings a floating window to the front. */
export function raisePop(channelId: string) {
  const { pops } = useDock.getState()
  const me = pops.find((p) => p.channelId === channelId)
  if (!me || pops[pops.length - 1] === me) return
  useDock.setState({ pops: [...pops.filter((p) => p !== me), me] })
}

/**
 * Puts every window in order: "tile" shares the screen out in a grid (unfolding them), "cascade" stacks them
 * diagonally at a handy size, the topmost last.
 */
export function arrangePops(mode: 'tile' | 'cascade') {
  const { pops } = useDock.getState()
  if (!pops.length) return
  const vw = typeof innerWidth === 'number' ? innerWidth : 1280
  const vh = typeof innerHeight === 'number' ? innerHeight : 800
  if (mode === 'cascade') {
    const step = 32
    const room = Math.max(1, Math.floor((vh - POP_MIN.height - 80) / step))
    const w = Math.min(460, vw - 160)
    const h = Math.min(560, vh - 160)
    useDock.setState({ pops: pops.map((p, i) => ({ ...p, minimized: undefined, restore: undefined, snap: undefined, parked: undefined, ...fitPop(80 + (i % room) * step, 64 + (i % room) * step, Math.min(p.width, w), Math.min(p.height, h)) })) })
    return
  }
  const cols = Math.ceil(Math.sqrt(pops.length * (vw / vh) * 0.75))
  const c = Math.min(pops.length, Math.max(1, cols))
  const rows = Math.ceil(pops.length / c)
  const w = (vw - 8 * (c + 1)) / c
  const h = (vh - 8 * (rows + 1)) / rows
  useDock.setState({
    pops: pops.map((p, i) => ({ ...p, collapsed: undefined, minimized: undefined, restore: undefined, snap: undefined, parked: undefined, ...fitPop(8 + (i % c) * (w + 8), 8 + Math.floor(i / c) * (h + 8), w, h) })),
  })
}

/** Ctrl+^: the window at the back comes to the front (with Shift the front one goes to the back); the new front one's key. */
export function cyclePops(back = false, shown: (key: string) => boolean = () => true): string | null {
  let pops = useDock.getState().pops
  if (!pops.some((p) => shown(p.channelId))) return null
  // Windows not on screen right now (their chat is the main view, or put away in the bar) are passed over.
  const was = shown
  shown = (k) => was(k) && !pops.find((p) => p.channelId === k)?.minimized
  if (!pops.some((p) => shown(p.channelId))) return null
  do pops = back ? [pops[pops.length - 1], ...pops.slice(0, -1)] : [...pops.slice(1), pops[0]]
  while (!shown(pops[pops.length - 1].channelId))
  useDock.setState({ pops })
  return pops[pops.length - 1].channelId
}

function validBox(v: unknown): v is { left: number; top: number; width: number; height: number } {
  return !!v && typeof v === 'object' && ['left', 'top', 'width', 'height'].every((k) => Number.isFinite((v as Record<string, unknown>)[k]))
}

/** Maximise a window to the whole screen, or put it back where it was. */
/** The left or right half of the screen, a quarter (corner), or all of it ("max"). */
export function snapBox(edge: SnapSpot | 'max') {
  const vw = typeof innerWidth === 'number' ? innerWidth : 1280
  const vh = typeof innerHeight === 'number' ? innerHeight : 800
  const half = Math.floor(vw / 2) - 12
  const halfH = Math.floor(vh / 2) - 12
  if (edge === 'max') return fitPop(8, 8, vw - 16, vh - 16)
  const right = edge === 'right' || edge === 'tr' || edge === 'br'
  const left = right ? vw - 8 - half : 8
  if (edge === 'left' || edge === 'right') return fitPop(left, 8, half, vh - 16)
  return fitPop(left, edge === 'tl' || edge === 'tr' ? 8 : vh - 8 - halfH, half, halfH)
}

/** Let go at the screen's left or right edge: half the screen; at the top: all of it. It remembers where it was, like a maximised window. */
export function snapPop(channelId: string, edge: SnapSpot | 'max') {
  useDock.setState((s) => ({
    pops: s.pops.map((p) =>
      p.channelId !== channelId
        ? p
        : { ...p, collapsed: undefined, parked: undefined, restore: p.restore ?? { left: p.left, top: p.top, width: p.width, height: p.height }, snap: edge === 'max' ? undefined : edge, ...snapBox(edge) },
    ),
  }))
}

/** Maximised or snapped: back to the box it had before. */
export function restorePop(channelId: string) {
  useDock.setState((s) => ({
    pops: s.pops.map((p) => {
      if (p.channelId !== channelId || !p.restore) return p
      const { restore, snap: _, ...rest } = p
      return { ...rest, ...fitPop(restore.left, restore.top, restore.width, restore.height) }
    }),
  }))
}

export function toggleMaxPop(channelId: string) {
  const vw = typeof innerWidth === 'number' ? innerWidth : 1280
  const vh = typeof innerHeight === 'number' ? innerHeight : 800
  useDock.setState((s) => ({
    pops: s.pops.map((p) => {
      if (p.channelId !== channelId) return p
      // Half the screen: maximising fills it and still goes back to the box from before.
      if (p.snap) return { ...p, snap: undefined, ...fitPop(8, 8, vw - 16, vh - 16) }
      if (p.restore) {
        const { restore, snap: _, ...rest } = p
        return { ...rest, ...fitPop(restore.left, restore.top, restore.width, restore.height) }
      }
      return { ...p, collapsed: undefined, parked: undefined, restore: { left: p.left, top: p.top, width: p.width, height: p.height }, ...fitPop(8, 8, vw - 16, vh - 16) }
    }),
  }))
}

export function placePop(channelId: string, box: { left: number; top: number; width: number; height: number }, byHand = true) {
  const { pops } = useDock.getState()
  const me = pops.find((p) => p.channelId === channelId)
  if (!me) return
  // The screen changed under a maximised window: it fills the new one and still knows where it goes back to.
  if (!byHand && me.restore) {
    const vw = typeof innerWidth === 'number' ? innerWidth : 1280
    const vh = typeof innerHeight === 'number' ? innerHeight : 800
    const full = me.snap ? snapBox(me.snap) : fitPop(8, 8, vw - 16, vh - 16)
    useDock.setState({ pops: pops.map((p) => (p === me ? { ...p, ...full, restore: fitPop(me.restore!.left, me.restore!.top, me.restore!.width, me.restore!.height) } : p)) })
    return
  }
  const next = fitPop(box.left, box.top, box.width, box.height)
  // Folded up to its title bar it may go down to the bottom edge; it keeps the height it unfolds to.
  if (me.collapsed) next.top = Math.round(Math.max(8, Math.min(box.top, (typeof innerHeight === 'number' ? innerHeight : 800) - 48)))
  if (next.left === me.left && next.top === me.top && next.width === me.width && next.height === me.height) return
  // Moved or resized by hand, it no longer counts as maximised.
  useDock.setState({ pops: pops.map((p) => (p === me ? { ...p, ...next, ...(byHand ? { restore: undefined, snap: undefined, parked: undefined } : {}) } : p)) })
}

/** Tabs on or off for a zone. */
export const setDockTabs = (side: DockSide, on: boolean) => useDock.setState((s) => ({ tabs: { ...s.tabs, [side]: on || undefined } }))

/** A zone folded to its slim bar of icons, or open again (with `show`, that panel in front). */
export const setDockSlim = (side: DockSide, on: boolean, show?: string) =>
  useDock.setState((s) => ({ slim: { ...s.slim, [side]: on || undefined }, ...(show ? { active: { ...s.active, [side]: show } } : {}) }))

/** Shows one tab of a zone (a channel id, or 'call'). */
export const showDockTab = (side: DockSide, key: string) => useDock.setState((s) => ({ active: { ...s.active, [side]: key } }))

export const setFloatHover = (on: boolean) => {
  if (useDock.getState().floatHover !== on) useDock.setState({ floatHover: on })
}

/** What a saved layout keeps of the dock (lib/dockLayouts): everything but the call, which comes and goes. */
export interface DockSnapshot {
  chats: DockedChat[]
  sizes: DockState['sizes']
  tabs: DockState['tabs']
  active: DockState['active']
  pops: PoppedChat[]
}

export const dockSnapshot = (): DockSnapshot => {
  const { chats, sizes, tabs, active, pops } = useDock.getState()
  return { chats, sizes, tabs, active, pops }
}

/** Puts a saved layout back, checked like the stored dock (a hand-edited or old entry can't break it). */
export function restoreDock(v: unknown) {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const chats = validChats(o.chats)
  const active: DockState['active'] = {}
  const a = (o.active && typeof o.active === 'object' ? o.active : {}) as Record<string, unknown>
  for (const k of DOCK_SIDES) if (typeof a[k] === 'string') active[k] = a[k] as string
  useDock.setState({
    chats,
    sizes: validSizes(o.sizes),
    tabs: validTabs(o.tabs),
    // A layout always shows its zones open.
    slim: {},
    active,
    pops: validPops(o.pops).filter((p) => !chats.some((c) => c.channelId === p.channelId)),
  })
}

/** Settings: every docked chat leaves and the zones get their default sizes. */
export const resetDock = () => useDock.setState({ chats: [], sizes: {}, call: null, lastCall: 'top', tabs: {}, slim: {}, active: {}, pops: [] })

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
