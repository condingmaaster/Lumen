// The desktop columns as one flex row whose visual order comes from lib/layout (CSS `order`, so moving a
// column never remounts the chat or a running call). Each column has a grip at its top edge to drag it
// (Alt+Shift+←/→ on the focused grip, right-click for a menu) and, where it makes sense, a border to
// drag for its width. On phones the wrappers dissolve (display: contents) and the old layout stays.
// A column that comes or goes while the app runs (member list, hidden rail or list, reading mode) slides
// its width open or shut and fades its content in after it (Effekte-Plan A10).

import { ArrowLeft, ArrowRight, EyeOff, PanelLeftOpen, PanelRightOpen, RotateCcw } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react'
import { COLUMN_NAMES, WIDTH_RANGE, clampWidth, resetLayout, setColumnHidden, setColumnWidth, shiftColumn, useLayout } from '../lib/layout'
import type { ColumnId, WidthKey } from '../lib/layout'
import { EASE, motionOk, play, settled } from '../lib/anim'
import type { useReorder } from '../lib/reorder'
import { useUi } from '../lib/ui'
import { MenuItem, MenuSeparator, useContextMenu } from './Overlay'
import './layout.css'

type Sort = ReturnType<typeof useReorder>

// ---------- Width in and out (A10) ----------

/** Set while the shell is mounted: columns mounting before that are the first build (A1 covers it). */
let shellUp = false
/** Marks the shell as built; columns that mount or unmount after this slide in and out. */
export function useShellUp() {
  useLayoutEffect(() => {
    shellUp = true
    return () => {
      shellUp = false
    }
  }, [])
}

const shift = (col: HTMLElement) => (col.dataset.edge === 'end' ? 12 : -12)
const clipW = (w: number) => ({ width: `${w}px`, minWidth: '0px', overflow: 'hidden' })

/** Opens a column from `from` px to its natural width; the content fades in a beat later. */
export function widthIn(col: HTMLElement, from = 0) {
  const w = col.getBoundingClientRect().width
  if (!w) return
  play(col, [clipW(from), clipW(w)], { duration: 360, easing: EASE.out, key: 'width', heavy: true })
  play(col.firstElementChild, [{ opacity: 0, transform: `translateX(${shift(col)}px)` }, { opacity: 1, transform: 'none' }], {
    duration: 300,
    delay: from ? 0 : 90,
    fill: 'backwards',
    key: 'content',
  })
}

/**
 * Shuts a column from its current width to 0. Resolves when it is shut, or right away when motion is
 * off (the caller hides the column then).
 */
export function widthOut(col: HTMLElement) {
  const w = col.getBoundingClientRect().width
  play(col.firstElementChild, [{ opacity: 1 }, { opacity: 0, transform: `translateX(${shift(col)}px)` }], { duration: 180, easing: EASE.in, fill: 'forwards', key: 'content' })
  return play(col, [clipW(w), clipW(0)], { duration: 300, easing: EASE.out, fill: 'forwards', key: 'width', heavy: true })
}

/**
 * A column that unmounts leaves an inert copy in its place that shuts (the chat widens smoothly). Waits
 * a microtask: under StrictMode, or when the whole shell goes, nothing is left to animate.
 */
function ghostOut(col: HTMLElement, id: ColumnId) {
  const parent = col.parentElement
  if (!shellUp || !parent || !motionOk(true)) return
  const ghost = col.cloneNode(true) as HTMLElement
  for (const a of ['data-col', 'data-sort', 'data-sort-id']) ghost.removeAttribute(a)
  ghost.dataset.ghost = id
  ghost.inert = true
  ghost.setAttribute('aria-hidden', 'true')
  ghost.style.pointerEvents = 'none'
  queueMicrotask(() => {
    if (col.isConnected || !parent.isConnected) return
    parent.append(ghost)
    const a = widthOut(ghost)
    if (!a) ghost.remove()
    else void settled(a).then(() => ghost.remove())
  })
}

const hide = (id: ColumnId) => {
  if (id === 'side') useUi.setState({ showMembers: false })
  else if (id !== 'chat') setColumnHidden(id, true)
}

export function Column({
  id,
  sort,
  mobile,
  widthKey,
  children,
}: {
  id: ColumnId
  sort: Sort
  mobile: boolean
  /** Makes the column resizable at its border towards the chat. */
  widthKey?: WidthKey
  children: ReactNode
}) {
  const order = useLayout((s) => s.order)
  const width = useLayout((s) => (widthKey ? s.widths[widthKey] : undefined))
  const menu = useContextMenu()
  const self = useRef<HTMLDivElement | null>(null)
  const phone = useRef(mobile)
  phone.current = mobile
  // Mount after the first build: open up (taking over from a copy that is still shutting). Unmount: shut.
  useLayoutEffect(() => {
    const el = self.current
    if (!el || phone.current) return
    if (shellUp) {
      const ghost = el.parentElement?.querySelector<HTMLElement>(`:scope > [data-ghost="${id}"]`)
      const from = ghost ? ghost.getBoundingClientRect().width : 0
      ghost?.remove()
      widthIn(el, from)
    }
    return () => {
      if (!phone.current && self.current) ghostOut(self.current, id)
    }
  }, [id])
  if (mobile)
    return (
      <div data-col={id} className="contents">
        {children}
      </div>
    )
  const at = order.indexOf(id)
  const chatAt = order.indexOf('chat')
  // Left of the chat the column's border (and resize edge) faces right, right of it faces left.
  const edge = id === 'chat' ? undefined : at < chatAt ? 'start' : 'end'
  const style = { order: at, '--lm-col-w': width ? `${width}px` : undefined } as CSSProperties
  const name = COLUMN_NAMES[id]
  return (
    <div
      ref={self}
      {...sort.frame(id)}
      data-col={id}
      data-edge={edge}
      data-sized={width ? '' : undefined}
      style={style}
      className={`lm-col relative flex min-h-0 ${id === 'chat' ? 'min-w-0 flex-1' : 'shrink-0'}`}
    >
      {children}
      <button
        type="button"
        {...sort.handle(id)}
        onContextMenu={menu.open}
        className="lm-col-grip"
        aria-label={`Spalte „${name}“ verschieben`}
        title={`${name}: ziehen zum Verschieben (Alt+Umschalt+←/→), Rechtsklick für mehr`}
      />
      {widthKey && edge && <ResizeHandle k={widthKey} edge={edge} name={name} />}
      {menu.render((close) => (
        <>
          <MenuItem icon={<ArrowLeft size={16} />} label="Nach links" onClick={() => (close(), shiftColumn(id, -1))} />
          <MenuItem icon={<ArrowRight size={16} />} label="Nach rechts" onClick={() => (close(), shiftColumn(id, 1))} />
          {widthKey && width && <MenuItem icon={<RotateCcw size={16} />} label="Breite zurücksetzen" onClick={() => (close(), setColumnWidth(widthKey, null))} />}
          {id !== 'chat' && <MenuItem icon={<EyeOff size={16} />} label="Ausblenden" onClick={() => (close(), hide(id))} />}
          <MenuSeparator />
          <MenuItem icon={<RotateCcw size={16} />} label="Layout zurücksetzen" onClick={() => (close(), resetLayout())} />
        </>
      ))}
    </div>
  )
}

/** The border between a column and the chat: drag for the width, double-click resets, arrows step 16 px. */
function ResizeHandle({ k, edge, name }: { k: WidthKey; edge: 'start' | 'end'; name: string }) {
  const self = useRef<HTMLDivElement>(null)
  /** The column wrapper; the live width goes onto it while dragging, React gets it on release. */
  const column = () => self.current?.parentElement ?? null
  const drag = useRef<{ id: number; x: number; w: number; now: number; esc: (e: globalThis.KeyboardEvent) => void } | null>(null)
  const width = useLayout((s) => s.widths[k])
  const sign = edge === 'start' ? 1 : -1
  const live = (w: number) => {
    const el = column()
    if (!el) return
    el.style.setProperty('--lm-col-w', `${w}px`)
    el.dataset.sized = ''
  }
  const stop = (commit: boolean) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    delete document.documentElement.dataset.resizing
    removeEventListener('keydown', d.esc, true)
    if (commit) setColumnWidth(k, d.now)
    else {
      // Back to what React rendered: the stored width, or the theme's own one.
      const el = column()
      const w = useLayout.getState().widths[k]
      if (el && w) el.style.setProperty('--lm-col-w', `${w}px`)
      else if (el) {
        el.style.removeProperty('--lm-col-w')
        delete el.dataset.sized
      }
    }
  }
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    const el = column()
    if (e.button !== 0 || !e.isPrimary || !el) return
    e.preventDefault()
    const w = el.getBoundingClientRect().width
    // Esc puts the width back to where the drag started.
    const esc = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      stop(false)
    }
    drag.current = { id: e.pointerId, x: e.clientX, w, now: w, esc }
    e.currentTarget.setPointerCapture(e.pointerId)
    document.documentElement.dataset.resizing = 'on'
    addEventListener('keydown', esc, true)
  }
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    d.now = clampWidth(k, d.w + sign * (e.clientX - d.x))
    live(d.now)
  }
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const now = width ?? column()?.getBoundingClientRect().width ?? WIDTH_RANGE[k].min
    setColumnWidth(k, e.key === 'Home' ? WIDTH_RANGE[k].min : e.key === 'End' ? WIDTH_RANGE[k].max : now + step * sign * 16)
  }
  return (
    <div
      ref={self}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Breite: ${name}`}
      aria-valuemin={WIDTH_RANGE[k].min}
      aria-valuemax={WIDTH_RANGE[k].max}
      aria-valuenow={width}
      tabIndex={0}
      title="Ziehen: Breite ändern · Doppelklick: zurücksetzen"
      data-edge={edge}
      className="lm-col-resize"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={() => stop(true)}
      onPointerCancel={() => stop(false)}
      onLostPointerCapture={() => stop(true)}
      onDoubleClick={() => setColumnWidth(k, null)}
      onKeyDown={onKey}
    />
  )
}

/** A hidden rail or channel list leaves a thin strip that brings it back. */
export function ColumnStub({ id, mobile }: { id: 'rail' | 'sidebar'; mobile: boolean }) {
  const order = useLayout((s) => s.order)
  if (mobile) return null
  const at = order.indexOf(id)
  const left = at < order.indexOf('chat')
  const Icon = left ? PanelLeftOpen : PanelRightOpen
  return (
    <div className="lm-col lm-col-stub" data-col={`${id}-stub`} style={{ order: at }}>
      <button type="button" onClick={() => setColumnHidden(id, false)} title={`${COLUMN_NAMES[id]} einblenden`} aria-label={`${COLUMN_NAMES[id]} einblenden`}>
        <Icon size={16} />
      </button>
    </div>
  )
}
