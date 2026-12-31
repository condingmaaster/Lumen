// Ploppen: chats, channels, DMs and threads popped out into floating windows over the app (lib/dock).
// Each window drags by its title bar, resizes at every edge and corner, comes to the front on a click and docks
// into a zone when let go at an edge of the middle. Desktop and tablet only; positions stay on this device.

import { AppWindow, ChevronDown, ChevronUp, Droplet, ExternalLink, GripVertical, Layers, LayoutGrid, Maximize2, Minimize2, Minus, PanelRight, Pin, PinOff, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react'
import { chatRect } from '../lib/callWindow'
import { MAX_POPS, POP_BASE, POP_MIN, arrangePops, restorePop, toggleMaxPop, closePop, dockChat, placePop, raisePop, setDockHover, forgetGap, parkPop, setPopFlag, shakePop, stepPopFade, snapBox, snapPop, snapZone, useDock, parsePanel } from '../lib/dock'
import type { PoppedChat, SnapSpot } from '../lib/dock'
import { lastBox, onScreen, osWindowsPossible, popOut } from '../lib/osWindows'
import { toast } from '../lib/toast'
import { DockBody, UnreadBadge } from './DockBody'
import { chatIcon, closeWithFlight, openInMain, useChatName, useFreshFocus } from './dockParts'
import { DockLayoutItems, DockSideItems } from './DockMenu'
import { MenuItem, MenuSeparator, Portal, useContextMenu } from './Overlay'

/** All floating chat windows; the ones showing the main view's chat or open thread wait hidden. */
/** How close (px) a dragged window's edge gets pulled onto the screen edge or a neighbour's edge. */
const PULL = 12
const GAP = 8

/** The other windows' boxes, as shown (a folded one is just its title bar). */
const otherPops = (el: HTMLElement) => [...document.querySelectorAll<HTMLElement>('.lm-pop')].filter((o) => o !== el).map((o) => o.getBoundingClientRect())

/** The nearest of `targets` to `v` within PULL, as the shift to get there (0 for none). */
const pull = (v: number, targets: number[]) => {
  let best = 0
  let dist = PULL + 1
  for (const t of targets) {
    if (Math.abs(t - v) >= dist) continue
    dist = Math.abs(t - v)
    best = t - v
  }
  return dist <= PULL ? best : 0
}

/** Two spans [a1, a2] and [b1, b2] touch or come within PULL of each other. */
const near = (a1: number, a2: number, b1: number, b2: number) => a1 <= b2 + PULL && b1 <= a2 + PULL

/** Windows-style magnets while moving: edges stick to the screen edge and to the edges of other windows (hold Alt to move freely). */
function magnet(el: HTMLElement, left: number, top: number) {
  const { width: w, height: h } = el.getBoundingClientRect()
  const xs: number[] = [GAP]
  const xe: number[] = [innerWidth - GAP]
  const ys: number[] = [GAP]
  const ye: number[] = [innerHeight - GAP]
  for (const o of otherPops(el)) {
    if (near(top, top + h, o.top, o.bottom)) {
      xs.push(o.right + GAP, o.left)
      xe.push(o.left - GAP, o.right)
    }
    if (near(left, left + w, o.left, o.right)) {
      ys.push(o.bottom + GAP, o.top)
      ye.push(o.top - GAP, o.bottom)
    }
  }
  const dxs = pull(left, xs)
  const dxe = pull(left + w, xe)
  const dys = pull(top, ys)
  const dye = pull(top + h, ye)
  const byStart = dxs && (!dxe || Math.abs(dxs) <= Math.abs(dxe))
  const byTop = dys && (!dye || Math.abs(dys) <= Math.abs(dye))
  const at = { left: left + (byStart ? dxs : dxe), top: top + (byTop ? dys : dye) }
  // The edge that stuck to another window, for its guide line (none for the screen's own edges).
  const gx = byStart ? at.left : dxe ? at.left + w : null
  const gy = byTop ? at.top : dye ? at.top + h : null
  return { ...at, gx: gx !== null && gx > GAP && gx < innerWidth - GAP ? gx : null, gy: gy !== null && gy > GAP && gy < innerHeight - GAP ? gy : null }
}

/** Thin lines along the edges a moving window stuck to (null hides them). */
function guides(x: number | null, y: number | null) {
  for (const [axis, at] of [['x', x], ['y', y]] as const) {
    let line = document.getElementById(`lm-guide-${axis}`)
    if (at === null) {
      line?.remove()
      continue
    }
    if (!line) {
      line = document.createElement('div')
      line.id = `lm-guide-${axis}`
      line.className = 'lm-guide'
      line.dataset.axis = axis
      document.body.append(line)
    }
    line.style.setProperty(axis === 'x' ? 'left' : 'top', `${Math.round(at)}px`)
  }
}

/** The same magnets for the right and bottom edge while resizing. */
function magnetEdges(el: HTMLElement, right: number, bottom: number) {
  const r = el.getBoundingClientRect()
  const xe: number[] = [innerWidth - GAP]
  const ye: number[] = [innerHeight - GAP]
  for (const o of otherPops(el)) {
    if (near(r.top, bottom, o.top, o.bottom)) xe.push(o.left - GAP, o.right)
    if (near(r.left, right, o.left, o.right)) ye.push(o.top - GAP, o.bottom)
  }
  return { right: right + pull(right, xe), bottom: bottom + pull(bottom, ye) }
}

export function PopLayer({ hide }: { hide: (string | null)[] }) {
  const pops = useDock((s) => s.pops)
  const shown = pops.filter((p) => !p.minimized)
  const away = pops.filter((p) => p.minimized && !hide.includes(p.channelId))
  return (
    <>
      {pops.map((p, i) => (hide.includes(p.channelId) || p.minimized ? null : <PopWindow key={p.channelId} pop={p} z={i} top={p === shown[shown.length - 1]} />))}
      {away.length > 0 && (
        <div className="lm-popbar" role="toolbar" aria-label="Minimierte Fenster">
          {away.map((p) => (
            <PopChip key={p.channelId} pop={p} />
          ))}
        </div>
      )}
    </>
  )
}

/** A window put away in the bar: a click brings it back, the middle button or × closes it. */
function PopChip({ pop }: { pop: PoppedChat }) {
  const info = useChatName(pop)
  const Icon = chatIcon(info.kind)
  return (
    <div className="lm-popbar-chip" onAuxClick={(e) => e.button === 1 && closePop(pop.channelId)}>
      <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5" title={`${info.name} wieder öffnen`} onClick={() => setPopFlag(pop.channelId, 'minimized', false)}>
        <Icon size={14} className="shrink-0 text-faint" />
        <span className="truncate text-[12px] font-semibold">{info.name}</span>
        <UnreadBadge channelId={pop.channelId} />
      </button>
      <button type="button" className="lm-win-btn" title="Schließen" aria-label={`${info.name} schließen`} onClick={() => closePop(pop.channelId)}>
        <X size={13} />
      </button>
    </div>
  )
}

type Edge = SnapSpot | 'max'
/** How far along an edge from a corner still counts as that corner. */
const CORNER = 48
/**
 * The pointer right at the screen's edge, Windows-style: a corner is a quarter of the screen, the left or
 * right edge a half, the top all of it.
 */
function screenEdge(x: number, y: number): Edge | null {
  const atL = x <= 4
  const atR = x >= innerWidth - 5
  const atT = y <= 4
  const atB = y >= innerHeight - 5
  const nearT = y <= CORNER
  const nearB = y >= innerHeight - CORNER
  const nearL = x <= CORNER
  const nearR = x >= innerWidth - CORNER
  if ((atL && nearT) || (atT && nearL)) return 'tl'
  if ((atR && nearT) || (atT && nearR)) return 'tr'
  if ((atL && nearB) || (atB && nearL)) return 'bl'
  if ((atR && nearB) || (atB && nearR)) return 'br'
  if (atT) return 'max'
  if (atL) return 'left'
  if (atR) return 'right'
  return null
}
const EDGE_NAMES: Record<Edge, string> = { left: 'Linke Hälfte', right: 'Rechte Hälfte', tl: 'Viertel oben links', tr: 'Viertel oben rechts', bl: 'Viertel unten links', br: 'Viertel unten rechts', max: 'Maximieren' }

type Sides = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
/** The thin grips along the edges and at the corners (the bottom right one is the visible sizer). */
const GRIPS: Sides[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'sw']
const CURSORS: Record<Sides, string> = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' }

interface Drag {
  id: number
  x: number
  y: number
  box: { left: number; top: number; width: number; height: number }
  /** The edges being pulled ('se' for the corner grip …), or false when moving. */
  resize: Sides | false
  moved: boolean
  edge?: Edge | null
  /** Pulled out over the edge of Lumen: let go there, it becomes a window of its own (multi-screen). */
  out?: boolean
  /** Over another window's title bar: let go, the two share that window's place (which half this one takes). */
  pair?: { key: string; side: 'left' | 'right' }
  /** Where left/top were set when the move began: from there it moves by transform (no new page layout each step). */
  base?: { left: number; top: number }
  /** Where it is now (left/top once it is let go). */
  at?: { left: number; top: number }
  /** Shaking it: the way it goes across, where it last turned, and when the recent turns were. */
  shake?: { dir: number; at: number; turns: number[] }
}

/** Shaking: this many turns across, each at least SHAKE_PX long, within SHAKE_MS, puts the other windows away. */
const SHAKE_TURNS = 4
const SHAKE_PX = 24
const SHAKE_MS = 900

/** The other window whose title bar is under the pointer, and which half of it the pointer is on. */
function pairAt(el: HTMLElement, x: number, y: number): Drag['pair'] {
  for (const hit of document.elementsFromPoint(x, y)) {
    const head = hit.closest<HTMLElement>('.lm-pop-head')
    const other = head?.closest<HTMLElement>('.lm-pop')
    if (!head || !other || other === el || !other.dataset.dockKey) continue
    const r = other.getBoundingClientRect()
    return { key: other.dataset.dockKey, side: x < r.left + r.width / 2 ? 'left' : 'right' }
  }
  return undefined
}

const markPair = (p: Drag['pair'] | undefined, on: boolean) => {
  const other = p && document.querySelector<HTMLElement>(`.lm-pop[data-dock-key="${CSS.escape(p.key)}"]`)
  if (!other) return
  if (on) other.dataset.pair = p.side
  else delete other.dataset.pair
}

/** Counts a turn of a shake; true when it adds up to one. */
function shook(d: Drag, x: number) {
  const s = (d.shake ??= { dir: 0, at: x, turns: [] })
  const dir = Math.sign(x - s.at)
  if (!dir) return false
  // Still going the same way: the turning point moves along.
  if (dir === s.dir || !s.dir) {
    if (!s.dir && Math.abs(x - s.at) >= SHAKE_PX) s.dir = dir
    if (dir === s.dir) s.at = x
    return false
  }
  if (Math.abs(x - s.at) < SHAKE_PX) return false
  const now = performance.now()
  s.turns = [...s.turns.filter((t) => now - t < SHAKE_MS), now]
  s.dir = dir
  s.at = x
  if (s.turns.length < SHAKE_TURNS) return false
  s.turns = []
  return true
}

/** How far (px) past Lumen's edge the pointer has to go before a window comes out as one of its own. */
const TEAR = 24
/** One Alt+Umschalt+arrow step (moving or resizing a window by keyboard). */
const STEP = 32
const outside = (x: number, y: number) => x < -TEAR || y < -TEAR || x > innerWidth + TEAR || y > innerHeight + TEAR

function PopWindow({ pop, z, top }: { pop: PoppedChat; z: number; top: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [edge, setEdge] = useState<Edge | null>(null)
  const info = useChatName(pop)
  const menu = useContextMenu()
  const Icon = chatIcon(info.kind)
  const count = useDock((s) => s.pops.length)
  useFreshFocus(pop.channelId, ref, `${info.name} als Fenster geöffnet.`)

  useEffect(
    () => () => {
      if (drag.current?.moved) {
        document.body.classList.remove('lm-moving')
        setDockHover(null)
        markPair(drag.current.pair, false)
        guides(null, null)
      }
    },
    [],
  )
  // A smaller screen keeps the window reachable.
  const id = pop.channelId
  useEffect(() => {
    const onResize = () => {
      const me = useDock.getState().pops.find((p) => p.channelId === id)
      if (me) placePop(id, me, false)
    }
    addEventListener('resize', onResize)
    return () => removeEventListener('resize', onResize)
  }, [id])

  const open = () => {
    closePop(pop.channelId, false)
    openInMain(pop)
  }

  const start = (e: ReactPointerEvent<HTMLElement>, resize: Sides | false) => {
    if (e.button !== 0 || !e.isPrimary || !ref.current) return
    if (!resize && (e.target as Element).closest('button,a,input,textarea,select')) return
    const r = ref.current.getBoundingClientRect()
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, box: { left: r.left, top: r.top, width: r.width, height: r.height }, resize, moved: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    e.preventDefault()
  }
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    const el = ref.current
    if (!d || d.id !== e.pointerId || !el) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 4) return
      d.moved = true
      el.dataset.drag = 'yes'
      document.body.classList.add('lm-moving')
      // Maximised or snapped, pulled away: back to its old size, still under the pointer where it was grabbed (like Windows).
      if (!d.resize && pop.restore) {
        const { width, height } = pop.restore
        const left = d.x - ((d.x - d.box.left) / d.box.width) * width
        d.box = { left, top: d.box.top, width, height }
        Object.assign(el.style, { width: `${width}px`, height: `${height}px` })
      }
    }
    if (d.resize) {
      const s = d.resize
      const b = d.box
      let { left, top, width: w, height: h } = b
      if (s.includes('e')) w = Math.min(innerWidth - b.left - 8, Math.max(POP_MIN.width, b.width + dx))
      if (s.includes('s')) h = Math.min(innerHeight - b.top - 8, Math.max(POP_MIN.height, b.height + dy))
      if (!e.altKey && (s.includes('e') || s.includes('s'))) {
        const m = magnetEdges(el, b.left + w, b.top + h)
        if (s.includes('e')) w = Math.max(POP_MIN.width, m.right - b.left)
        if (s.includes('s')) h = Math.max(POP_MIN.height, m.bottom - b.top)
      }
      // Left and top edges: the opposite edge stays put.
      if (s.includes('w')) {
        w = Math.min(b.left + b.width - 8, Math.max(POP_MIN.width, b.width - dx))
        left = b.left + b.width - w
      }
      if (s.includes('n')) {
        h = Math.min(b.top + b.height - 8, Math.max(POP_MIN.height, b.height - dy))
        top = b.top + b.height - h
      }
      Object.assign(el.style, { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px` })
      return
    }
    const out = osWindowsPossible() && outside(e.clientX, e.clientY)
    if (out !== !!d.out) {
      d.out = out
      el.dataset.tear = out ? 'yes' : 'no'
    }
    if (shook(d, e.clientX)) shakePop(pop.channelId)
    const at = e.altKey ? { left: d.box.left + dx, top: d.box.top + dy, gx: null, gy: null } : magnet(el, d.box.left + dx, d.box.top + dy)
    guides(at.gx, at.gy)
    if (!d.base) {
      d.base = { left: d.box.left, top: d.box.top }
      Object.assign(el.style, { left: `${d.base.left}px`, top: `${d.base.top}px` })
    }
    d.at = { left: at.left, top: Math.max(8, at.top) }
    el.style.transform = `translate(${d.at.left - d.base.left}px, ${d.at.top - d.base.top}px)`
    // Right at the screen's edge beats docking at the chat's edge (they can be the same line).
    const near = e.altKey ? null : screenEdge(e.clientX, e.clientY)
    const zone = near || out ? null : snapZone(e.clientX, e.clientY, chatRect())
    setDockHover(zone, e.clientX, e.clientY)
    el.dataset.docking = zone || near ? 'yes' : 'no'
    if (near !== (d.edge ?? null)) {
      d.edge = near
      setEdge(near)
    }
    const pair = e.altKey || near || zone || out ? undefined : pairAt(el, e.clientX, e.clientY)
    if (pair?.key !== d.pair?.key || pair?.side !== d.pair?.side) {
      markPair(d.pair, false)
      markPair(pair, true)
      d.pair = pair
    }
  }
  const finish = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    const el = ref.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    markPair(d.pair, false)
    guides(null, null)
    if (!d.moved || !el) return
    // The move by transform becomes left/top again, so React's box and the page agree from here on.
    if (d.at) {
      el.style.transform = ''
      Object.assign(el.style, { left: `${d.at.left}px`, top: `${d.at.top}px` })
    }
    document.body.classList.remove('lm-moving')
    delete el.dataset.drag
    delete el.dataset.docking
    delete el.dataset.tear
    // Let go outside Lumen (on another monitor, say): a window of its own, where the pointer is, held at the same spot.
    if (d.out && e.type === 'pointerup') {
      setDockHover(null)
      setEdge(null)
      const r = el.getBoundingClientRect()
      const box = { left: e.screenX - (d.x - d.box.left), top: e.screenY - (d.y - d.box.top), width: r.width, height: pop.collapsed ? pop.height : r.height }
      if (popOut(pop.channelId, box)) return
      // Blocked by the browser: it stays a floating window, back inside.
      placePop(pop.channelId, { left: d.box.left, top: d.box.top, width: d.box.width, height: d.box.height })
      return
    }
    // A cancelled pointer (system gesture, pen lifted away) never docks; the window stays where it is.
    const zone = d.resize || e.type !== 'pointerup' ? null : useDock.getState().hover
    const snap = d.resize || e.type !== 'pointerup' ? null : (d.edge ?? null)
    setDockHover(null)
    if (e.type !== 'pointerup') forgetGap()
    setEdge(null)
    if (zone) {
      dockChat(pop.channelId, zone, pop.thread)
      return
    }
    const other = d.resize || e.type !== 'pointerup' || !d.pair ? null : useDock.getState().pops.find((p) => p.channelId === d.pair!.key && !p.minimized)
    if (other) {
      // Dropped on another window's title bar: side by side in that window's place, at least each its smallest.
      const w = Math.max(POP_MIN.width, Math.round(other.width / 2))
      const left = Math.min(other.left, innerWidth - 2 * w - 8)
      const mine = d.pair!.side === 'left' ? left : left + w
      placePop(other.channelId, { left: d.pair!.side === 'left' ? left + w : left, top: other.top, width: w, height: other.height })
      if (other.collapsed) setPopFlag(other.channelId, 'collapsed', false)
      // The drag moved it by hand: back to where React has it first, so the new box always lands.
      Object.assign(el.style, { left: `${pop.left}px`, top: `${pop.top}px`, width: `${pop.width}px`, height: pop.collapsed ? 'auto' : `${pop.height}px` })
      placePop(pop.channelId, { left: mine, top: other.top, width: w, height: other.height })
      return
    }
    if (snap) {
      // The drag moved it by hand: put it back where React has it, then snap.
      Object.assign(el.style, { left: `${pop.left}px`, top: `${pop.top}px` })
      snapPop(pop.channelId, snap)
      return
    }
    const r = el.getBoundingClientRect()
    // Folded up, the window keeps the height it unfolds to.
    placePop(pop.channelId, { left: r.left, top: r.top, width: r.width, height: pop.collapsed ? pop.height : r.height })
  }
  // Alt + mouse wheel: a step more or less see-through, shown for a moment although the pointer is over it.
  const peek = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(peek.current), [])
  const wheel = (e: ReactWheelEvent) => {
    if (!e.altKey || !e.deltaY || !ref.current) return
    stepPopFade(pop.channelId, e.deltaY > 0 ? -0.15 : 0.15)
    const el = ref.current
    el.dataset.peek = 'yes'
    clearTimeout(peek.current)
    peek.current = setTimeout(() => delete el.dataset.peek, 900)
  }
  const ownWindow = () => {
    const r = ref.current?.getBoundingClientRect()
    if (!popOut(pop.channelId, lastBox(pop.channelId) ?? onScreen(r ?? { left: pop.left, top: pop.top, width: pop.width, height: pop.height }))) toast('Das Fenster wurde vom Browser blockiert.', { kind: 'error' })
  }
  const pointer = (resize: Sides | false) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => start(e, resize),
    onPointerMove: move,
    onPointerUp: finish,
    onPointerCancel: finish,
  })

  const items = (close: () => void) => (
    <>
      <MenuItem icon={<ExternalLink size={16} />} label="Als Hauptansicht öffnen" onClick={() => (close(), open())} />
      {osWindowsPossible() && <MenuItem icon={<AppWindow size={16} />} label="In eigenem Fenster öffnen" onClick={() => (close(), ownWindow())} />}
      <MenuSeparator />
      <DockSideItems current={null} onPick={(s) => dockChat(pop.channelId, s, pop.thread)} close={close} />
      <MenuSeparator />
      <MenuItem icon={pop.restore ? <Minimize2 size={16} /> : <Maximize2 size={16} />} label={pop.restore ? 'Wiederherstellen' : 'Maximieren'} onClick={() => (close(), toggleMaxPop(pop.channelId))} />
      <MenuItem icon={pop.collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />} label={pop.collapsed ? 'Ausklappen' : 'Einklappen'} onClick={() => (close(), setPopFlag(pop.channelId, 'collapsed', !pop.collapsed))} />
      <MenuItem icon={<Minus size={16} />} label="Minimieren" onClick={() => (close(), setPopFlag(pop.channelId, 'minimized', true))} />
      {pop.parked ? (
        <MenuItem icon={<PanelRight size={16} />} label="Nicht mehr am Rand parken" onClick={() => (close(), parkPop(pop.channelId, null))} />
      ) : (
        <>
          <MenuItem icon={<PanelRight size={16} className="rotate-180" />} label="Links am Rand parken" onClick={() => (close(), parkPop(pop.channelId, 'left'))} />
          <MenuItem icon={<PanelRight size={16} />} label="Rechts am Rand parken" onClick={() => (close(), parkPop(pop.channelId, 'right'))} />
        </>
      )}
      <MenuItem icon={<Droplet size={16} />} label={pop.faded ? 'Nicht mehr durchsichtig' : 'Durchsichtig ohne Maus'} onClick={() => (close(), setPopFlag(pop.channelId, 'faded', !pop.faded))} />
      <MenuItem icon={pop.pinned ? <PinOff size={16} /> : <Pin size={16} />} label={pop.pinned ? 'Nicht mehr im Vordergrund' : 'Immer im Vordergrund'} onClick={() => (close(), setPopFlag(pop.channelId, 'pinned', !pop.pinned))} />
      <MenuSeparator />
      {count > 1 && (
        <>
          <MenuItem icon={<LayoutGrid size={16} />} label="Alle Fenster nebeneinander" onClick={() => (close(), arrangePops('tile'))} />
          <MenuItem icon={<Layers size={16} />} label="Alle Fenster stapeln" onClick={() => (close(), arrangePops('cascade'))} />
          <MenuSeparator />
        </>
      )}
      <DockLayoutItems close={close} />
      <MenuSeparator />
      <MenuItem icon={<X size={16} />} label="Fenster schließen" onClick={() => (close(), closePop(pop.channelId))} danger />
    </>
  )

  return (
    <div
      ref={ref}
      role="dialog"
      data-chat-id={parsePanel(pop.channelId) ? undefined : pop.channelId}
      data-dock-key={pop.channelId}
      data-drop-target={pop.channelId}
      data-chat-thread={pop.thread ? 'yes' : undefined}
      aria-label={`Fenster: ${info.name}`}
      className="lm-pop"
      data-top={top ? 'yes' : undefined}
      data-collapsed={pop.collapsed ? 'yes' : undefined}
      data-faded={pop.faded ? 'yes' : undefined}
      data-pinned={pop.pinned ? 'yes' : undefined}
      data-parked={pop.parked}
      style={{ left: pop.left, top: pop.top, width: pop.width, height: pop.collapsed ? 'auto' : pop.height, zIndex: 40 + z + (pop.pinned ? MAX_POPS : 0), ...(pop.fade ? { '--lm-pop-fade': pop.fade } : {}) } as CSSProperties}
      onPointerDownCapture={() => raisePop(pop.channelId)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && e.target === e.currentTarget) closePop(pop.channelId)
        // Strg+Alt+arrows, like Windows+arrows: ← → a half, ↑ all of it, ↓ back (or from a half to a quarter below).
        if (e.ctrlKey && e.altKey && !e.shiftKey && e.key.startsWith('Arrow')) {
          e.preventDefault()
          const now = pop.snap ?? (pop.restore ? 'max' : null)
          const k = e.key
          const next: SnapSpot | 'max' | 'back' | null =
            k === 'ArrowUp'
              ? now === 'left' ? 'tl' : now === 'right' ? 'tr' : now === 'bl' ? 'left' : now === 'br' ? 'right' : 'max'
              : k === 'ArrowDown'
                ? now === 'left' ? 'bl' : now === 'right' ? 'br' : now === 'tl' ? 'left' : now === 'tr' ? 'right' : now ? 'back' : null
                : k === 'ArrowLeft'
                  ? now === 'tr' ? 'tl' : now === 'br' ? 'bl' : now === 'right' ? 'back' : 'left'
                  : now === 'tl' ? 'tr' : now === 'bl' ? 'br' : now === 'left' ? 'back' : 'right'
          if (next === 'back') restorePop(pop.channelId)
          else if (next) snapPop(pop.channelId, next)
        }
        // Alt+Umschalt+arrows move it a step (with Strg: larger or smaller), no mouse needed.
        // Not while typing: there (on a Mac) Option+Shift+arrows select words.
        if (e.altKey && e.shiftKey && e.key.startsWith('Arrow') && !(e.target as Element).closest('input, textarea, select, [contenteditable="true"]')) {
          e.preventDefault()
          const dx = e.key === 'ArrowLeft' ? -STEP : e.key === 'ArrowRight' ? STEP : 0
          const dy = e.key === 'ArrowUp' ? -STEP : e.key === 'ArrowDown' ? STEP : 0
          // From the store, not this render: a held key repeats faster than it redraws.
          const b = useDock.getState().pops.find((p) => p.channelId === pop.channelId) ?? pop
          if (e.ctrlKey) placePop(pop.channelId, { left: b.left, top: b.top, width: b.width + dx, height: b.height + dy })
          else placePop(pop.channelId, { left: b.left + dx, top: b.top + dy, width: b.width, height: b.height })
        }
      }}
    >
      <div className="lm-dockpanel-head lm-pop-head" {...pointer(false)} onContextMenu={(e: ReactMouseEvent) => menu.open(e)} onDoubleClick={(e) => !(e.target as Element).closest('button') && open()} onWheel={wheel} title="Ziehen zum Verschieben (rastet an Rändern ein, Alt: frei), an einen Rand des Chats zum Andocken, an den Bildschirmrand für halben oder ganzen Bildschirm · Doppelklick öffnet groß · Alt+Mausrad: durchsichtiger">
        <span className="lm-dockpanel-grip" aria-hidden="true">
          <GripVertical size={14} />
        </span>
        <Icon size={14} className="shrink-0 text-faint" />
        <button type="button" className="min-w-0 truncate text-left text-[13px] font-semibold hover:underline" onClick={open} title="Als Hauptansicht öffnen">
          {info.name}
        </button>
        <UnreadBadge channelId={pop.channelId} />
        <span className="min-w-2 flex-1 self-stretch" aria-hidden="true" />
        {pop.pinned && (
          <button type="button" className="lm-win-btn text-accent" title="Immer im Vordergrund (klicken zum Lösen)" aria-label="Nicht mehr im Vordergrund" onClick={() => setPopFlag(pop.channelId, 'pinned', false)}>
            <Pin size={14} />
          </button>
        )}
        <button type="button" className="lm-win-btn" title="Minimieren (in die Leiste unten)" aria-label="Minimieren" onClick={() => setPopFlag(pop.channelId, 'minimized', true)}>
          <Minus size={14} />
        </button>
        <button
          type="button"
          className="lm-win-btn"
          title={pop.collapsed ? 'Ausklappen' : 'Einklappen'}
          aria-label={pop.collapsed ? 'Ausklappen' : 'Einklappen'}
          aria-expanded={!pop.collapsed}
          onClick={() => setPopFlag(pop.channelId, 'collapsed', !pop.collapsed)}
        >
          {pop.collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
        <button type="button" className="lm-win-btn" title={pop.restore ? 'Wiederherstellen' : 'Maximieren'} aria-label={pop.restore ? 'Wiederherstellen' : 'Maximieren'} onClick={() => toggleMaxPop(pop.channelId)}>
          {pop.restore ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
        <button type="button" className="lm-win-btn" title="Andocken" aria-label="Andocken" onClick={() => dockChat(pop.channelId, 'right', pop.thread)} onContextMenu={(e) => (e.preventDefault(), e.stopPropagation(), menu.open(e))}>
          <PanelRight size={15} />
        </button>
        <button type="button" className="lm-win-btn" title="Fenster schließen" aria-label="Fenster schließen" onClick={() => closeWithFlight(pop.channelId, ref.current, () => closePop(pop.channelId))}>
          <X size={15} />
        </button>
      </div>
      {/* Folded: hidden, not gone, so a search or a draft in it stays. */}
      <div className="lm-dockpanel flex min-h-0 min-w-0 flex-1" hidden={pop.collapsed}>
        <DockBody chat={pop} folded={pop.collapsed} />
      </div>
      {!pop.collapsed &&
        !pop.restore &&
        GRIPS.map((s) => <span key={s} className="lm-pop-grip" data-side={s} style={{ cursor: CURSORS[s] }} aria-hidden="true" {...pointer(s)} />)}
      {!pop.collapsed && (
        <span
          className="lm-win-sizer"
          aria-hidden="true"
          {...pointer('se')}
          // Double click: back to the usual size, where it is.
          onDoubleClick={() => placePop(pop.channelId, { left: pop.left, top: pop.top, width: POP_BASE.width, height: POP_BASE.height })}
        />
      )}
      {menu.render(items)}
      {edge && (
        <Portal>
          <div className="lm-dock-drop" style={snapBox(edge)} aria-hidden="true">
            <span className="lm-dock-drop-label">{edge === 'max' ? <Maximize2 size={18} /> : <PanelRight size={18} className={edge === 'left' ? 'rotate-180' : ''} />} {EDGE_NAMES[edge]}</span>
          </div>
        </Portal>
      )}
    </div>
  )
}
