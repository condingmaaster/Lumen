// The notice stack. New ones rise in from below with a spring, older ones move up and shrink, a swipe
// to the side (or the cross) sends one away. Mounts itself into <body> on import, so it needs no hook
// in App.tsx; <Toasts/> is exported as well for anyone who prefers to mount it explicitly.

import { AlertCircle, Check, Info, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { EASE, play, springFrames } from '../lib/anim'
import { currentLook } from '../lib/overlayfx'
import { dismissToast, removeToast, useToasts } from '../lib/toast'
import type { ToastItem } from '../lib/toast'
import './overlay.css'

const GAP = 8
const SWIPE = 70

function Toast({ t, depth, off, onHeight }: { t: ToastItem; depth: number; off: number; onHeight: (id: number, h: number) => void }) {
  const slot = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const paused = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const drag = useRef<{ x: number; dx: number; t: number } | null>(null)

  useLayoutEffect(() => {
    if (slot.current) onHeight(t.id, slot.current.offsetHeight)
  })

  // Entrance: from below, with a little overshoot.
  useLayoutEffect(() => {
    const { frames, duration } = springFrames(
      (p) => ({ opacity: Math.min(1, p * 2.4), transform: `translateY(${34 * (1 - p)}px) scale(${0.9 + 0.1 * p})` }),
      { stiffness: 380, damping: 24 },
    )
    play(card.current, frames, { duration, easing: 'linear', key: 'enter' })
  }, [])

  const arm = (ms: number) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => dismissToast(t.id), ms)
  }
  useEffect(() => {
    if (t.leaving === undefined) arm(t.ttl)
    return () => clearTimeout(timer.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t.leaving, t.ttl])

  // Exit, then really remove. The fallback timer guarantees it even if the animation never runs.
  useEffect(() => {
    if (t.leaving === undefined) return
    const el = card.current
    const dir = t.leaving
    const from = el ? currentLook(el) : { transform: 'none', opacity: '1' }
    const a = play(
      el,
      [
        { ...from },
        dir === 0
          ? { transform: 'translateY(14px) scale(.94)', opacity: 0 }
          : { transform: `translateX(${dir * ((el?.offsetWidth ?? 300) + 60)}px) rotate(${dir * 8}deg)`, opacity: 0 },
      ],
      { duration: dir === 0 ? 200 : 280, easing: EASE.in, fill: 'forwards', key: 'exit' },
    )
    if (el) el.style.pointerEvents = 'none'
    const fallback = setTimeout(() => removeToast(t.id), 600)
    if (!a) removeToast(t.id)
    else a.addEventListener('finish', () => removeToast(t.id))
    return () => clearTimeout(fallback)
  }, [t.leaving, t.id])

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('button') || t.leaving !== undefined) return
    drag.current = { x: e.clientX, dx: 0, t: performance.now() }
    e.currentTarget.setPointerCapture(e.pointerId)
    clearTimeout(timer.current)
    card.current?.getAnimations().forEach((a) => a.cancel())
  }
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    const el = card.current
    if (!d || !el) return
    d.dx = e.clientX - d.x
    el.style.transform = `translateX(${d.dx}px) rotate(${d.dx / 40}deg)`
    el.style.opacity = String(1 - Math.min(0.7, Math.abs(d.dx) / 320))
  }
  const up = () => {
    const d = drag.current
    const el = card.current
    drag.current = null
    if (!d || !el) return
    const fast = Math.abs(d.dx) / Math.max(1, performance.now() - d.t) > 0.5
    if (Math.abs(d.dx) > SWIPE || (fast && Math.abs(d.dx) > 24)) return dismissToast(t.id, d.dx < 0 ? -1 : 1)
    // Not far enough: spring back.
    el.style.transform = ''
    el.style.opacity = ''
    const { frames, duration } = springFrames((p) => ({ transform: `translateX(${d.dx * (1 - p)}px) rotate(${(d.dx / 40) * (1 - p)}deg)` }), { stiffness: 420, damping: 26 })
    play(el, frames, { duration, easing: 'linear', key: 'enter' })
    arm(1800)
  }

  const Icon = t.kind === 'ok' ? Check : t.kind === 'error' ? AlertCircle : Info
  const tone = t.kind === 'ok' ? 'text-success' : t.kind === 'error' ? 'text-danger' : 'text-accent'
  const live = t.leaving === undefined
  const k = Math.min(depth, 3)
  return (
    <div
      ref={slot}
      className="lm-toast-slot"
      style={{ opacity: live ? (depth >= 4 ? 0 : 1 - k * 0.2) : 1, transform: `translateY(${-off}px) scale(${live ? 1 - k * 0.05 : 1})` }}
    >
      <div
        ref={card}
        role="status"
        className="lm-toast glass flex items-center gap-2.5 rounded-card border border-line bg-elevated py-2.5 pr-2 pl-3.5 text-sm shadow-2xl"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerEnter={() => {
          paused.current = true
          if (live) clearTimeout(timer.current)
        }}
        onPointerLeave={() => {
          paused.current = false
          if (live && !drag.current) arm(1600)
        }}
      >
        <Icon size={17} className={`shrink-0 ${tone}`} />
        <span className="min-w-0 flex-1 break-words">{t.text}</span>
        {t.action && (
          <button
            type="button"
            onClick={() => {
              t.action?.run()
              dismissToast(t.id)
            }}
            className="shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-accent hover:bg-surface-2"
          >
            {t.action.label}
          </button>
        )}
        <button type="button" onClick={() => dismissToast(t.id)} aria-label="Hinweis schließen" title="Schließen" className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-faint hover:bg-surface-2 hover:text-fg">
          <X size={14} />
        </button>
      </div>
    </div>
  )
}

export function Toasts() {
  const items = useToasts((s) => s.items)
  const [heights, setHeights] = useState<Record<number, number>>({})
  const lastOffset = useRef<Record<number, number>>({})
  const onHeight = (id: number, h: number) => setHeights((cur) => (cur[id] === h ? cur : { ...cur, [id]: h }))

  // Newest first among the ones that stay; that is the depth in the stack.
  const live = items.filter((t) => t.leaving === undefined).reverse()
  const offsets: Record<number, number> = {}
  let sum = 0
  live.forEach((t) => {
    offsets[t.id] = sum
    sum += (heights[t.id] ?? 44) + GAP
  })
  for (const t of items) if (t.leaving !== undefined) offsets[t.id] = lastOffset.current[t.id] ?? 0
  lastOffset.current = offsets

  return (
    <div className="lm-toasts" role="region" aria-label="Hinweise" aria-live="polite">
      {items.map((t) => {
        const depth = live.findIndex((l) => l.id === t.id)
        return <Toast key={t.id} t={t} depth={depth} off={offsets[t.id] ?? 0} onHeight={onHeight} />
      })}
    </div>
  )
}

function mount() {
  if (typeof document === 'undefined' || document.getElementById('lm-toasts-root')) return
  const host = document.createElement('div')
  host.id = 'lm-toasts-root'
  document.body.appendChild(host)
  createRoot(host).render(<Toasts />)
}
if (typeof document !== 'undefined') queueMicrotask(mount)
