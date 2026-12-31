// "Ungelesen" pills at the top and bottom edge of a scrolling list, as in Discord's channel and server lists: when
// an unread row ([data-unread]) is scrolled out of sight, a pill says so; a click brings the nearest one into view.

import { ArrowDown, ArrowUp } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { RefObject } from 'react'
import { reducedMotion } from '../lib/motion'

type Dir = 'up' | 'down'

/** Rows marked unread that lie past the top or bottom edge of the scroller. */
function outside(el: HTMLElement, dir: Dir) {
  const box = el.getBoundingClientRect()
  return [...el.querySelectorAll<HTMLElement>('[data-unread]')].filter((row) => {
    const r = row.getBoundingClientRect()
    return r.height > 0 && (dir === 'up' ? r.bottom <= box.top + 4 : r.top >= box.bottom - 4)
  })
}

/** Whether unread rows hide above or below, and a jump to the nearest one. */
export function useUnreadEdges(scroller: RefObject<HTMLElement | null>) {
  const [edge, setEdge] = useState({ up: false, down: false })
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    let timer = 0
    const check = () => {
      clearTimeout(timer)
      timer = window.setTimeout(() => {
        const up = outside(el, 'up').length > 0
        const down = outside(el, 'down').length > 0
        setEdge((e) => (e.up === up && e.down === down ? e : { up, down }))
      }, 60)
    }
    check()
    el.addEventListener('scroll', check, { passive: true })
    const ro = new ResizeObserver(check)
    ro.observe(el)
    // Rows turn unread or read, categories open and close.
    const mo = new MutationObserver(check)
    mo.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-unread'] })
    return () => {
      clearTimeout(timer)
      el.removeEventListener('scroll', check)
      ro.disconnect()
      mo.disconnect()
    }
  }, [scroller])
  const go = (dir: Dir) => {
    const el = scroller.current
    if (!el) return
    const rows = outside(el, dir)
    const target = dir === 'up' ? rows.at(-1) : rows[0]
    target?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
  }
  return { edge, go }
}

export function EdgePill({ dir, label = 'Ungelesen', onClick }: { dir: Dir; label?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${dir === 'up' ? 'Nach oben' : 'Nach unten'}: ungelesen`}
      className="pointer-events-auto mx-auto flex items-center gap-1 rounded-full bg-accent px-2.5 py-1 text-[11px] font-bold tracking-wide whitespace-nowrap text-on-accent uppercase shadow-lg transition-transform hover:scale-105 animate-pop"
    >
      {dir === 'up' ? <ArrowUp size={12} /> : <ArrowDown size={12} />} {label}
    </button>
  )
}

/** Both pills laid over a list (the parent is the positioned box around the scroller). */
export function UnreadPills({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  const { edge, go } = useUnreadEdges(scroller)
  return (
    <>
      {edge.up && (
        <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex">
          <EdgePill dir="up" onClick={() => go('up')} />
        </div>
      )}
      {edge.down && (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex">
          <EdgePill dir="down" onClick={() => go('down')} />
        </div>
      )}
    </>
  )
}
