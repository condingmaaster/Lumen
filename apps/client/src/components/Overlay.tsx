// Shared overlay primitives. Everything is portalled to <body> because `.glass` (backdrop-filter)
// creates a containing block that would clip and misplace fixed-position children.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { sorting } from '../lib/reorder'
import './stagger.css'

// React bubbles events from portals through the component tree; overlays must not trigger
// click/key handlers of the element they were opened from.
const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
const stopBubbling = { onClick: stop, onKeyDown: stop, onDoubleClick: stop, onContextMenu: stop }

export function Portal({ children }: { children: ReactNode }) {
  return createPortal(children, document.body)
}

// Stack of open overlay layers (modals, popouts, menus), newest last. Only the topmost layer reacts to
// Escape, and an outside click never closes a layer when it lands in a layer opened above it.
const layers: HTMLElement[] = []

/** Whether a modal, popout or menu is open (those get Escape before any floating window). */
export const hasOpenLayer = () => layers.length > 0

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
      if (e.key !== 'Escape' || layers[layers.length - 1] !== el || sorting()) return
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
    addEventListener('keydown', onKey, true)
    // Defer so the click that opened the layer doesn't close it right away.
    const timer = closeOnOutside ? setTimeout(() => addEventListener('mousedown', onDown), 0) : undefined
    return () => {
      layers.splice(layers.indexOf(el), 1)
      removeEventListener('keydown', onKey, true)
      clearTimeout(timer)
      removeEventListener('mousedown', onDown)
    }
  }, [ref, closeOnOutside])
}

export function Modal({
  onClose,
  children,
  label,
  className = 'max-w-md',
}: {
  onClose: () => void
  children: ReactNode
  label: string
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayer(ref, onClose, false)
  return (
    <Portal>
      <div ref={ref} className="lm-backdrop fixed inset-0 z-[60] grid place-items-center bg-black/55 p-4 animate-in" onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        {...stopBubbling}
      >
        <div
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

export function ModalHeader({ title, subtitle, onClose }: { title: string; subtitle?: ReactNode; onClose: () => void }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-3">
      <div className="min-w-0">
        <h2 className="font-display text-lg font-bold">{title}</h2>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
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
 * Closes on outside mousedown and Escape.
 */
export function Floating({
  anchor,
  side = 'right',
  align = 'start',
  gap = 8,
  onClose,
  children,
  className = '',
}: {
  anchor: Anchor
  side?: 'right' | 'left' | 'top' | 'bottom'
  align?: 'start' | 'end' | 'center'
  gap?: number
  onClose: () => void
  children: ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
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

  return (
    <Portal>
      <div
        ref={ref}
        {...stopBubbling}
        className={`lm-float fixed z-[70] ${pos ? 'animate-in' : 'pointer-events-none opacity-0'} ${className}`}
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
export function useMenuNav() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    ref.current?.focus({ preventScroll: true })
    return () => {
      if (!document.activeElement || document.activeElement === document.body || ref.current?.contains(document.activeElement)) back?.focus?.({ preventScroll: true })
    }
  }, [])
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')]
    if (!items.length) return
    e.preventDefault()
    const at = items.indexOf(document.activeElement as HTMLElement)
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
  const toggle = (el: Element) => {
    if (Date.now() - closedAt.current < 250) return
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
export const copyText = async (text: string): Promise<boolean> => {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
