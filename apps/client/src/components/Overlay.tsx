// Shared overlay primitives. Everything is portalled to <body> because `.glass` (backdrop-filter)
// creates a containing block that would clip and misplace fixed-position children.

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { EASE, growFrom, lowEnd, play, rectOf, springFrames } from '../lib/anim'
import { currentLook, findOpener, focusTarget, leaveBehind, shrinkVector } from '../lib/overlayfx'
import { sorting } from '../lib/reorder'
import { toast } from '../lib/toast'
import { useSaverOn } from '../lib/saver'
import '../lib/tooltip'
import './Toasts'
import './stagger.css'
import './overlay.css'

// React bubbles events from portals through the component tree; overlays must not trigger
// click/key handlers of the element they were opened from.
const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
const stopBubbling = { onClick: stop, onKeyDown: stop, onDoubleClick: stop, onContextMenu: stop }

/** Where overlays go: the app's <body>, or that of a separate window a chat was pulled out into (OsWindows). */
export const PortalHome = createContext<HTMLElement | null>(null)

export function Portal({ children }: { children: ReactNode }) {
  return createPortal(children, useContext(PortalHome) ?? document.body)
}

// Stack of open overlay layers (modals, popouts, menus), newest last. Only the topmost layer reacts to
// Escape, and an outside click never closes a layer when it lands in a layer opened above it.
const layers: HTMLElement[] = []

/** Whether a modal, popout or menu is open in Lumen's window (those get Escape before any floating window). */
export const hasOpenLayer = () => layers.some((l) => l.ownerDocument === document)

/** The topmost layer in the same window as `el` (each window has its own keys). */
const topIn = (el: HTMLElement) => layers.findLast((l) => l.ownerDocument === el.ownerDocument)

export function useLayer(ref: { current: HTMLElement | null }, onClose: () => void, closeOnOutside = true) {
  const cb = useRef(onClose)
  useEffect(() => {
    cb.current = onClose
  })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    layers.push(el)
    const onKey = (e: KeyboardEvent) => {
      // A running drag (lib/reorder) takes Escape for itself: it cancels the drag, not the layer.
      if (e.key !== 'Escape' || topIn(el) !== el || sorting()) return
      // A small part inside that closes itself first (the emoji picker's skin tones) marks itself so.
      if ((e.target as Element | null)?.closest?.('[data-own-escape]')) return
      e.stopPropagation()
      e.preventDefault()
      cb.current()
    }
    const onDown = (e: MouseEvent) => {
      const i = layers.indexOf(el)
      const t = e.target as Node
      if (layers.slice(i).some((l) => l.contains(t))) return
      cb.current()
    }
    // The window it is shown in (a chat pulled out into its own window has its own keys and clicks).
    const win = el.ownerDocument.defaultView ?? window
    win.addEventListener('keydown', onKey, true)
    // Defer so the click that opened the layer doesn't close it right away.
    const timer = closeOnOutside ? setTimeout(() => win.addEventListener('mousedown', onDown), 0) : undefined
    // In a window of its own, a click back in Lumen never reaches it: leaving that window closes it instead.
    const away = () => cb.current()
    const other = closeOnOutside && win !== window
    if (other) win.addEventListener('blur', away)
    return () => {
      if (other) win.removeEventListener('blur', away)
      layers.splice(layers.indexOf(el), 1)
      win.removeEventListener('keydown', onKey, true)
      clearTimeout(timer)
      win.removeEventListener('mousedown', onDown)
    }
  }, [ref, closeOnOutside])
}

export type WindowFx = 'grow' | 'drop' | 'full'

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/**
 * Opening and closing of a window (dialogs, settings, quick switcher). The window grows out of the
 * control that opened it ('grow'), falls in from above ('drop') or fills the screen from that spot
 * ('full'); the backdrop fades. Closing is never delayed: React removes the window at once and an
 * inert copy plays the exit (lib/overlayfx.ts), starting from wherever an interrupted entrance was.
 * Focus goes back to the opener.
 */
export function useOpenFx(backdrop: { current: HTMLElement | null }, dialog: { current: HTMLElement | null }, mode: WindowFx = 'grow') {
  useLayoutEffect(() => {
    const bd = backdrop.current
    const dlg = dialog.current
    if (!bd || !dlg) return
    const opener = findOpener()
    const first = rectOf(opener)
    const same = bd === dlg
    const origin = (box: { left: number; top: number; width: number; height: number } | null) =>
      box ? `${box.left + box.width / 2}px ${box.top + box.height / 2}px` : '50% 50%'

    if (!same) play(bd, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: EASE.appear, key: 'fade' })
    if (mode === 'grow') growFrom(dlg, first)
    else if (mode === 'drop') {
      const { frames, duration } = springFrames((p) => ({ opacity: Math.min(1, p * 3), transform: `translateY(${-46 * (1 - p)}px) scale(${0.95 + 0.05 * p})` }), { stiffness: 340, damping: 25 })
      play(dlg, frames, { duration, easing: 'linear', key: 'grow' })
    } else {
      const { frames, duration } = springFrames((p) => ({ opacity: Math.min(1, p * 2.5), transform: `scale(${0.9 + 0.1 * p})`, transformOrigin: origin(first) }), { stiffness: 300, damping: 28 })
      play(dlg, frames, { duration, easing: 'linear', key: 'grow' })
    }

    return () => {
      const to = opener?.isConnected ? rectOf(opener) : first
      leaveBehind(
        bd,
        (live) => {
          const fade = currentLook(live).opacity
          const look = currentLook(dlg)
          const r = dlg.getBoundingClientRect()
          const v = mode === 'grow' && to ? shrinkVector(r, to) : null
          return (g) => {
            const gd = same ? g : g.querySelector<HTMLElement>('[role="dialog"]')
            if (!same) play(g, [{ opacity: Number(fade) }, { opacity: 0 }], { duration: 220, easing: EASE.in, fill: 'forwards', key: 'fade' })
            const end =
              mode === 'drop'
                ? { transform: 'translateY(-26px) scale(.97)', opacity: 0 }
                : mode === 'full'
                  ? { transform: 'scale(.94)', transformOrigin: origin(to), opacity: 0 }
                  : v
                    ? { transform: `translate(${v.dx}px, ${v.dy}px) scale(${v.s})`, opacity: 0 }
                    : { transform: 'translateY(10px) scale(.97)', opacity: 0 }
            return play(gd, [{ ...look, ...(mode === 'full' ? { transformOrigin: origin(to) } : {}) }, end], {
              duration: v ? 250 : 200,
              easing: EASE.in,
              fill: 'forwards',
              key: 'exit',
            })
          }
        },
        () => {
          const t = focusTarget(opener)
          const a = document.activeElement
          if (t && (!a || a === document.body)) t.focus({ preventScroll: true })
        },
      )
    }
    // Runs once per window: mode and refs never change while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

export function Modal({
  onClose,
  children,
  label,
  className = 'max-w-md',
  fx = 'grow',
}: {
  onClose: () => void
  children: ReactNode
  label: string
  className?: string
  /** 'grow' out of the opener (default), 'drop' in from above. */
  fx?: WindowFx
}) {
  const ref = useRef<HTMLDivElement>(null)
  const dlg = useRef<HTMLDivElement>(null)
  useLayer(ref, onClose, false)
  useOpenFx(ref, dlg, fx)
  // Blur behind the window only without the power saver and on devices that can afford it.
  const blur = !useSaverOn() && !lowEnd()
  return (
    <Portal>
      <div
        ref={ref}
        data-fx=""
        className="lm-backdrop fixed inset-0 z-[60] grid place-items-center bg-black/55 p-4"
        // Only while it is the top layer: a menu above it closes on this click by itself, the window stays.
        onMouseDown={(e) => e.target === e.currentTarget && layers[layers.length - 1] === ref.current && onClose()}
        {...stopBubbling}
      >
        {blur && <div className="lm-scrim" aria-hidden />}
        <div
          ref={dlg}
          data-fx=""
          role="dialog"
          aria-label={label}
          className={`lm-modal glass relative w-full overflow-hidden rounded-card border border-line bg-elevated shadow-2xl ${className}`}
        >
          {children}
        </div>
      </div>
    </Portal>
  )
}

export function ModalHeader({ title, subtitle, onClose, actions }: { title: string; subtitle?: ReactNode; onClose: () => void; actions?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-3">
      <div className="min-w-0">
        <h2 className="font-display text-lg font-bold">{title}</h2>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="ml-auto flex shrink-0 items-center gap-0.5 pt-0.5">{actions}</div>}
      <button type="button" onClick={onClose} className="-mr-1 rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg" title="Schließen">
        <X size={20} />
      </button>
    </div>
  )
}

export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  danger = true,
  onConfirm,
  onClose,
}: {
  title: string
  children: ReactNode
  confirmLabel: string
  danger?: boolean
  onConfirm: () => void | Promise<void>
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const confirm = async () => {
    setBusy(true)
    try {
      await onConfirm()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.')
      setBusy(false)
    }
  }
  return (
    <Modal onClose={onClose} label={title}>
      <ModalHeader title={title} onClose={onClose} />
      <div className="px-5 pb-4 text-sm text-muted">{children}</div>
      {error && <p className="px-5 pb-3 text-sm text-danger">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-line bg-surface px-5 py-3">
        <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-muted hover:text-fg hover:underline">
          Abbrechen
        </button>
        <button
          autoFocus
          disabled={busy}
          onClick={confirm}
          className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50 ${
            danger ? 'bg-danger text-white hover:brightness-110' : 'bg-accent text-on-accent hover:bg-accent-hover'
          }`}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  )
}

export interface Anchor {
  x: number
  y: number
  w: number
  h: number
}

export const anchorOf = (el: Element): Anchor => {
  const r = el.getBoundingClientRect()
  return { x: r.left, y: r.top, w: r.width, h: r.height }
}

/**
 * A floating panel next to an anchor rectangle, clamped to the viewport.
 * Closes on outside mousedown and Escape. It opens from the anchor: menus grow out of the click point
 * or the nearest edge of the button ('menu'), cards out of the whole anchor, e.g. an avatar ('card').
 * A changed anchor while it is open (another right-click, another avatar) moves it across softly.
 */
export function Floating({
  anchor,
  side = 'right',
  align = 'start',
  gap = 8,
  onClose,
  children,
  className = '',
  fx = 'menu',
}: {
  anchor: Anchor
  side?: 'right' | 'left' | 'top' | 'bottom'
  align?: 'start' | 'end' | 'center'
  gap?: number
  onClose: () => void
  children: ReactNode
  className?: string
  fx?: 'menu' | 'card'
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const placed = useRef<{ left: number; top: number } | null>(null)
  const latest = useRef(anchor)
  useEffect(() => {
    latest.current = anchor
  })
  useLayer(ref, onClose)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { width: w, height: h } = el.getBoundingClientRect()
    const vw = innerWidth
    const vh = innerHeight
    let left: number
    let top: number
    if (side === 'right' || side === 'left') {
      left = side === 'right' ? anchor.x + anchor.w + gap : anchor.x - w - gap
      if (side === 'right' && left + w > vw - 8) left = anchor.x - w - gap
      if (side === 'left' && left < 8) left = anchor.x + anchor.w + gap
      top = align === 'end' ? anchor.y + anchor.h - h : align === 'center' ? anchor.y + anchor.h / 2 - h / 2 : anchor.y
    } else {
      top = side === 'bottom' ? anchor.y + anchor.h + gap : anchor.y - h - gap
      if (side === 'top' && top < 8) top = anchor.y + anchor.h + gap
      if (side === 'bottom' && top + h > vh - 8) top = anchor.y - h - gap
      left = align === 'end' ? anchor.x + anchor.w - w : align === 'center' ? anchor.x + anchor.w / 2 - w / 2 : anchor.x
    }
    setPos({ left: Math.max(8, Math.min(left, vw - w - 8)), top: Math.max(8, Math.min(top, vh - h - 8)) })
  }, [anchor.x, anchor.y, anchor.w, anchor.h, side, align, gap])

  // Entrance on the first placement, a soft shift on every later one.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !pos) return
    const before = placed.current
    placed.current = pos
    if (before) {
      if (Math.abs(before.left - pos.left) > 0.5 || Math.abs(before.top - pos.top) > 0.5)
        play(el, [{ left: `${before.left}px`, top: `${before.top}px` }, { left: `${pos.left}px`, top: `${pos.top}px` }], { duration: 280, key: 'shift' })
      return
    }
    if (fx === 'card') {
      growFrom(el, { left: anchor.x, top: anchor.y, width: anchor.w, height: anchor.h })
      return
    }
    const r = el.getBoundingClientRect()
    const ox = clamp(anchor.x + anchor.w / 2 - r.left, 0, r.width)
    const oy = clamp(anchor.y + anchor.h / 2 - r.top, 0, r.height)
    const { frames, duration } = springFrames((p) => ({ opacity: Math.min(1, p * 2.5), transform: `scale(${0.92 + 0.08 * p})`, transformOrigin: `${ox}px ${oy}px` }), { stiffness: 430, damping: 27 })
    play(el, frames, { duration, easing: 'linear', key: 'grow' })
    // The anchor is read once, on the first placement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos])

  // Leaving: an inert copy shrinks back towards where the panel came from.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    return () => {
      if (!placed.current) return
      leaveBehind(el, (live) => {
        const look = currentLook(live)
        const r = live.getBoundingClientRect()
        const a = latest.current
        if (fx === 'card') {
          const v = shrinkVector(r, { left: a.x, top: a.y, width: a.w, height: a.h })
          return (g) => play(g, [look, { transform: `translate(${v.dx}px, ${v.dy}px) scale(${v.s})`, opacity: 0 }], { duration: 220, easing: EASE.in, fill: 'forwards', key: 'exit' })
        }
        const origin = `${clamp(a.x + a.w / 2 - r.left, 0, r.width)}px ${clamp(a.y + a.h / 2 - r.top, 0, r.height)}px`
        return (g) => play(g, [{ ...look, transformOrigin: origin }, { transform: 'scale(.94)', opacity: 0, transformOrigin: origin }], { duration: 120, easing: EASE.in, fill: 'forwards', key: 'exit' })
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <Portal>
      <div
        ref={ref}
        {...stopBubbling}
        data-fx=""
        className={`lm-float fixed z-[70] ${pos ? '' : 'pointer-events-none opacity-0'} ${className}`}
        style={{ left: pos?.left ?? 0, top: pos?.top ?? 0 }}
      >
        {children}
      </div>
    </Portal>
  )
}

/** Context-menu style list of actions. */
export function MenuItem({
  icon,
  label,
  onClick,
  danger,
  hint,
}: {
  icon?: ReactNode
  label: ReactNode
  onClick: () => void
  danger?: boolean
  hint?: ReactNode
}) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors ${
        danger
          ? 'text-danger outline-none hover:bg-danger hover:text-white focus-visible:bg-danger focus-visible:text-white'
          : 'text-muted outline-none hover:bg-accent hover:text-on-accent focus-visible:bg-accent focus-visible:text-on-accent'
      }`}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint}
    </button>
  )
}

export const menuClass = 'lm-menu glass min-w-[200px] rounded-card border border-line bg-elevated p-1.5 shadow-2xl'

/**
 * Keyboard handling for a list of buttons: the panel takes focus when it opens (and hands it back on close) so the
 * arrow keys work right away. Up/Down walk the entries and wrap around, Home/End jump to the first/last one.
 */
export function useMenuNav(focus = true) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!focus) return
    const back = document.activeElement as HTMLElement | null
    ref.current?.focus({ preventScroll: true })
    return () => {
      if (!document.activeElement || document.activeElement === document.body || ref.current?.contains(document.activeElement)) back?.focus?.({ preventScroll: true })
    }
  }, [focus])
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    // Side buttons of a row (remove, mark read) stay reachable with Tab; the arrows go row by row.
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled):not([data-nav-skip])')]
    if (!items.length) return
    e.preventDefault()
    // On a side button the arrows go on from its row.
    const active = document.activeElement as HTMLElement | null
    const row = active?.closest('[data-nav-skip]') ? active.parentElement?.querySelector<HTMLElement>('button:not([data-nav-skip])') : active
    const at = items.indexOf(row as HTMLElement)
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? (at + 1) % items.length : at < 0 ? items.length - 1 : (at - 1 + items.length) % items.length
    items[next].focus()
  }
  return { ref, tabIndex: -1, onKeyDown }
}

/** The panel of a menu, with arrow-key navigation. */
export function MenuPanel({ className = '', ...rest }: ComponentProps<'div'>) {
  const nav = useMenuNav()
  return <div {...nav} className={`${menuClass} outline-none ${className}`} {...rest} />
}

/** Anchor state for a toggle button + floating panel (ignores the click that just closed it). */
export function useAnchor() {
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const closedAt = useRef(0)
  const opener = useRef<Element | null>(null)
  const toggle = (el: Element) => {
    // Only the trigger that just closed it is ignored: another one (a second emoji) opens at once.
    if (el === opener.current && Date.now() - closedAt.current < 250) return
    opener.current = el
    setAnchor((a) => (a ? null : anchorOf(el)))
  }
  const close = () => {
    closedAt.current = Date.now()
    setAnchor(null)
  }
  return { anchor, toggle, close }
}

/** Right-click menu state: `onContextMenu={menu.open}` and render `menu.render(items)`. */
export function useContextMenu() {
  const [at, setAt] = useState<Anchor | null>(null)
  const open = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setAt({ x: e.clientX, y: e.clientY, w: 0, h: 0 })
  }
  const close = () => setAt(null)
  const render = (items: (close: () => void) => ReactNode) =>
    at && (
      <Floating anchor={at} side="right" gap={2} onClose={close}>
        <MenuPanel onContextMenu={(e) => e.preventDefault()}>{items(close)}</MenuPanel>
      </Floating>
    )
  return { open, close, render, isOpen: !!at }
}

export const MenuSeparator = () => <div className="my-1 h-px bg-line" />

/** Copies to the clipboard; false when the browser refuses (no permission, insecure page). */
export const copyText = async (text: string, notice = !!document.querySelector('.lm-menu')): Promise<boolean> => {
  // Copying from a menu has no feedback of its own, so it gets a notice; a copy button shows its own.
  try {
    await navigator.clipboard.writeText(text)
    if (notice) toast('In die Zwischenablage kopiert', { kind: 'ok', ttl: 2200 })
    return true
  } catch {
    return false
  }
}
