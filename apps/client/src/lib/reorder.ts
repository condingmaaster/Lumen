// Drag-and-drop reordering for lists, grids and the layout columns, with pointer events. Not HTML5 drag:
// main.tsx swallows dragover/drop for file drops, and a native drag can't show our drop line or be
// cancelled cleanly. A drag starts after 5 px, so clicks keep working; Esc cancels; the list scrolls
// near its edges. Keyboard: Alt+Shift+arrows move the focused item. Touch doesn't drag (long press
// already opens the context menus there); the keyboard and mouse ways stay.

import { useEffect, useRef } from 'react'
import type { DragEvent, KeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent, RefObject } from 'react'
import type { Target } from './order'
import { chatRect } from './callWindow'
import { setDockHover, setFloatHover, snapZone } from './dock'
import type { DockSide } from './dock'

/** "y": a vertical list. "x": a row (the columns). "grid": tiles that wrap. */
export type Axis = 'y' | 'x' | 'grid'

export interface ReorderOptions {
  /** Unique per list on screen; items carry it as data-sort. */
  group: string
  /** The movable items as shown, in visual order (items without an element, like collapsed rows, are skipped). */
  ids: string[]
  onMove: (id: string, target: Target) => void
  axis?: Axis
  disabled?: boolean
  /**
   * Andocken from the list: an item dragged into the chat column docks at the edge it is let go at
   * (side), or opens as a floating window anywhere else there (null). Only for items dockable() allows.
   */
  onDock?: (id: string, side: DockSide | null, x: number, y: number) => void
  dockable?: (id: string) => boolean
  /** Let go on the middle of another item (vertical lists): the two go together (server folders). */
  onMerge?: (id: string, onto: string) => void
}

type Opts = RefObject<ReorderOptions>

const THRESHOLD = 5
const EDGE = 48

interface Session {
  opts: Opts
  id: string
  el: HTMLElement
  pointer: number
  x0: number
  y0: number
  x: number
  y: number
  started: boolean
  target: Target | null
  scroller: HTMLElement | null
  frame: number
  line: HTMLDivElement | null
  /** Over the chat column: the dock side, or 'float' for a window; null while over the list. */
  dock: DockSide | 'float' | null
  /** The item it would join when let go now (onMerge). */
  merge: HTMLElement | null
  mergeId: string | null
}

let session: Session | null = null

const elementOf = (group: string, id: string) =>
  document.querySelector<HTMLElement>(`[data-sort="${CSS.escape(group)}"][data-sort-id="${CSS.escape(id)}"]`)

/** The items of a list that are on screen, in the list's order. */
function itemsOf(o: ReorderOptions) {
  const out: { id: string; el: HTMLElement }[] = []
  for (const id of o.ids) {
    const el = elementOf(o.group, id)
    if (el) out.push({ id, el })
  }
  return out
}

function scrollerOf(el: HTMLElement, axis: Axis): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const st = getComputedStyle(p)
    if (axis === 'x' ? /auto|scroll/.test(st.overflowX) && p.scrollWidth > p.clientWidth : /auto|scroll/.test(st.overflowY) && p.scrollHeight > p.clientHeight) return p
  }
  return null
}

/** Live region for screen readers: where the item ended up (also used for docking, components/dockParts). */
export function announce(text: string) {
  let el = document.getElementById('lm-sort-live')
  if (!el) {
    el = document.createElement('div')
    el.id = 'lm-sort-live'
    el.setAttribute('role', 'status')
    el.className = 'lm-sr-only'
    document.body.append(el)
  }
  el.textContent = text
}

/** Finds the drop target under the pointer and moves the drop line there. */
function pick(s: Session) {
  const o = s.opts.current
  if (o.onDock && (!o.dockable || o.dockable(s.id))) {
    const c = chatRect()
    if (c && s.x >= c.left && s.x <= c.left + c.width && s.y >= c.top && s.y <= c.top + c.height) {
      const side = snapZone(s.x, s.y, c)
      s.dock = side ?? 'float'
      s.target = null
      if (s.line) s.line.style.opacity = '0'
      setDockHover(side)
      setFloatHover(!side)
      return
    }
  }
  if (s.dock) clearDock(s)
  const axis = o.axis ?? 'y'
  const items = itemsOf(o)
  // On the middle half of another item: joining it, no line.
  const onto = o.onMerge && axis === 'y' ? items.find((it) => it.id !== s.id && inMiddle(it.el, s.y)) : undefined
  setMerge(s, onto ?? null)
  if (onto) {
    s.target = null
    if (s.line) s.line.style.opacity = '0'
    return
  }
  const from = items.findIndex((it) => it.id === s.id)
  let at = -1
  let target: Target | null = null
  let rect: DOMRect | null = null
  if (axis === 'y') {
    at = items.findIndex((it) => {
      const r = it.el.getBoundingClientRect()
      return s.y < r.top + r.height / 2
    })
    if (at < 0) at = items.length
    const ref = items[Math.min(at, items.length - 1)]
    if (ref) {
      target = { id: ref.id, after: at === items.length }
      rect = ref.el.getBoundingClientRect()
    }
  } else {
    let best = Infinity
    items.forEach((it, i) => {
      const r = it.el.getBoundingClientRect()
      const dx = Math.max(r.left - s.x, 0, s.x - r.right)
      const dy = Math.max(r.top - s.y, 0, s.y - r.bottom)
      const d = dx * dx + dy * dy
      if (d < best) {
        best = d
        const after = s.x > r.left + r.width / 2
        at = i + (after ? 1 : 0)
        target = { id: it.id, after }
        rect = r
      }
    })
  }
  // Dropping right where it is changes nothing: no line.
  if (!target || !rect || at === from || at === from + 1) {
    s.target = null
    if (s.line) s.line.style.opacity = '0'
    return
  }
  s.target = target
  const t = target as Target
  const r = rect as DOMRect
  if (!s.line) {
    s.line = document.createElement('div')
    s.line.className = 'lm-drop-line'
    document.body.append(s.line)
  }
  const line = s.line
  line.dataset.axis = axis === 'y' ? 'y' : 'x'
  line.style.opacity = '1'
  if (axis === 'y') {
    // Between two rows: halfway through the gap.
    const prev = !t.after && at > 0 ? items[at - 1].el.getBoundingClientRect() : null
    const y = t.after ? r.bottom + 1 : prev ? (prev.bottom + r.top) / 2 : r.top - 1
    Object.assign(line.style, { left: `${r.left}px`, top: `${y}px`, width: `${r.width}px`, height: '' })
  } else {
    // Kept on screen: the outermost column's edge is the viewport's edge.
    const x = Math.min(Math.max(t.after ? r.right : r.left, 2), innerWidth - 2)
    Object.assign(line.style, { left: `${x}px`, top: `${r.top}px`, height: `${r.height}px`, width: '' })
  }
}

function inMiddle(el: HTMLElement, y: number) {
  const r = el.getBoundingClientRect()
  return y > r.top + r.height / 4 && y < r.bottom - r.height / 4
}

function setMerge(s: Session, it: { id: string; el: HTMLElement } | null) {
  if (s.merge === (it?.el ?? null)) return
  if (s.merge) delete s.merge.dataset.mergeTarget
  s.merge = it?.el ?? null
  s.mergeId = it?.id ?? null
  if (s.merge) s.merge.dataset.mergeTarget = ''
}

function clearDock(s: Session) {
  s.dock = null
  setDockHover(null)
  setFloatHover(false)
}

/** Scrolls the list while the pointer rests near its edge. */
function tick() {
  const s = session
  if (!s?.started) return
  const sc = s.scroller
  if (sc) {
    const r = sc.getBoundingClientRect()
    const x = s.opts.current.axis === 'x'
    const pos = x ? s.x : s.y
    const lo = Math.max(x ? r.left : r.top, 0)
    const hi = Math.min(x ? r.right : r.bottom, x ? innerWidth : innerHeight)
    const speed = (d: number) => Math.ceil(Math.min(EDGE, EDGE - d) / 3)
    let delta = 0
    if (pos < lo + EDGE) delta = -speed(Math.max(pos - lo, 0))
    else if (pos > hi - EDGE) delta = speed(Math.max(hi - pos, 0))
    if (delta) {
      if (x) sc.scrollLeft += delta
      else sc.scrollTop += delta
      pick(s)
    }
  }
  s.frame = requestAnimationFrame(tick)
}

function onMove(e: globalThis.PointerEvent) {
  const s = session
  if (!s || e.pointerId !== s.pointer) return
  s.x = e.clientX
  s.y = e.clientY
  if (!s.started) {
    if (Math.hypot(s.x - s.x0, s.y - s.y0) < THRESHOLD) return
    s.started = true
    s.el.dataset.dragging = ''
    document.documentElement.dataset.sorting = 'on'
    try {
      s.el.setPointerCapture(s.pointer)
    } catch {
      // The pointer may already be gone; the window listeners still see it.
    }
    s.scroller = scrollerOf(s.el, s.opts.current.axis ?? 'y')
    s.frame = requestAnimationFrame(tick)
  }
  e.preventDefault()
  pick(s)
}

function onUp(e: globalThis.PointerEvent) {
  if (session && e.pointerId === session.pointer) end(e.type === 'pointerup')
}

function onKey(e: globalThis.KeyboardEvent) {
  if (e.key !== 'Escape' || !session) return
  if (session.started) {
    e.preventDefault()
    e.stopPropagation()
  }
  end(false)
}

/** The click that ends a drag must not open the item it started on. */
function swallowClick() {
  const stop = (e: MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
  }
  addEventListener('click', stop, true)
  setTimeout(() => removeEventListener('click', stop, true), 0)
}

function end(commit: boolean) {
  const s = session
  if (!s) return
  session = null
  removeEventListener('pointermove', onMove)
  removeEventListener('pointerup', onUp)
  removeEventListener('pointercancel', onUp)
  removeEventListener('keydown', onKey, true)
  cancelAnimationFrame(s.frame)
  s.line?.remove()
  const mergeId = s.mergeId
  setMerge(s, null)
  const dock = s.dock
  if (dock) clearDock(s)
  if (!s.started) return
  delete s.el.dataset.dragging
  delete document.documentElement.dataset.sorting
  try {
    s.el.releasePointerCapture(s.pointer)
  } catch {
    // Already released.
  }
  swallowClick()
  if (commit && dock) {
    s.opts.current.onDock?.(s.id, dock === 'float' ? null : dock, s.x, s.y)
    announce(dock === 'float' ? 'Als Fenster geöffnet.' : 'Angedockt.')
  } else if (commit && mergeId) {
    s.opts.current.onMerge?.(s.id, mergeId)
    announce('Zusammengelegt.')
  } else if (commit && s.target) {
    const o = s.opts.current
    o.onMove(s.id, s.target)
    const items = o.ids.filter((id) => id !== s.id)
    const at = items.indexOf(s.target.id) + (s.target.after ? 1 : 0)
    announce(`Verschoben auf Position ${at + 1} von ${o.ids.length}.`)
  }
}

function down(e: PointerEvent<HTMLElement>, id: string, opts: Opts) {
  const o = opts.current
  if (o.disabled || session || e.button !== 0 || !e.isPrimary || e.pointerType === 'touch') return
  // Something inside the row drags on its own (components/dockParts dockable).
  if ((e.nativeEvent as globalThis.PointerEvent & { lmDock?: boolean }).lmDock) return
  if ((e.target as Element).closest('input, textarea, select, [contenteditable="true"], [data-no-sort]')) return
  const el = elementOf(o.group, id)
  if (!el) return
  session = { opts, id, el, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, started: false, target: null, scroller: null, frame: 0, line: null, dock: null, merge: null, mergeId: null }
  addEventListener('pointermove', onMove)
  addEventListener('pointerup', onUp)
  addEventListener('pointercancel', onUp)
  addEventListener('keydown', onKey, true)
}

/** Alt+Shift+arrows: one step back or forward, focus stays on the item. */
function key(e: KeyboardEvent<HTMLElement>, id: string, opts: Opts) {
  const o = opts.current
  if (o.disabled || !e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return
  const axis = o.axis ?? 'y'
  const back = axis === 'y' ? ['ArrowUp'] : axis === 'x' ? ['ArrowLeft'] : ['ArrowLeft', 'ArrowUp']
  const fwd = axis === 'y' ? ['ArrowDown'] : axis === 'x' ? ['ArrowRight'] : ['ArrowRight', 'ArrowDown']
  const step = back.includes(e.key) ? -1 : fwd.includes(e.key) ? 1 : 0
  if (!step) return
  e.preventDefault()
  e.stopPropagation()
  const items = itemsOf(o)
  const i = items.findIndex((it) => it.id === id)
  const next = items[i + step]
  if (i < 0 || !next) return
  o.onMove(id, { id: next.id, after: step > 0 })
  announce(`Verschoben auf Position ${i + step + 1} von ${items.length}.`)
  // React moves the same DOM node, which drops its focus in some browsers: put it back.
  const active = document.activeElement as HTMLElement | null
  requestAnimationFrame(() => {
    if (active?.isConnected && document.activeElement !== active) active.focus({ preventScroll: true })
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
}

/**
 * Reordering for one list. Spread `item(id)` on each row, or `frame(id)` on the row and `handle(id)` on
 * the part that grabs it (a category header grabs its whole section).
 */
export function useReorder(o: ReorderOptions) {
  const opts = useRef(o)
  useEffect(() => {
    opts.current = o
  })
  // Unmounted mid-drag (list closed, view switched): drop the drag without moving anything.
  useEffect(
    () => () => {
      if (session?.opts === opts) end(false)
    },
    [],
  )
  const frame = (id: string) => ({ 'data-sort': o.group, 'data-sort-id': id })
  const handle = (id: string) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => down(e, id, opts),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => key(e, id, opts),
    onDragStart: (e: DragEvent<HTMLElement>) => !o.disabled && e.preventDefault(),
    // Middle click, like a new browser tab: the item opens as a window right next to the list, at its row.
    onMouseDown: (e: ReactMouseEvent<HTMLElement>) => e.button === 1 && middle(id) && e.preventDefault(),
    onAuxClick: (e: ReactMouseEvent<HTMLElement>) => {
      if (e.button !== 1 || !middle(id)) return
      e.preventDefault()
      const c = chatRect()
      opts.current.onDock?.(id, null, (c?.left ?? e.clientX) + 140, e.clientY)
    },
  })
  const middle = (id: string) => !!opts.current.onDock && (!opts.current.dockable || opts.current.dockable(id))
  return { frame, handle, item: (id: string) => ({ ...frame(id), ...handle(id) }) }
}

/** Whether a drag is running (Overlay's Escape leaves it to the drag). */
export const sorting = () => document.documentElement.dataset.sorting === 'on'
