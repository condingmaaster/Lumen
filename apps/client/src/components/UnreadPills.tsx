// "Ungelesen" pills at the top and bottom edge of a scrolling list, as in Discord's channel list: when an unread
// row ([data-unread]) is scrolled out of sight, a pill says so; a click brings the nearest one into view.

import { ArrowDown, ArrowUp } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { RefObject } from 'react'
import { reducedMotion } from '../lib/motion'

export function UnreadPills({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  const [edge, setEdge] = useState({ up: false, down: false })
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    let frame = 0
    const check = () => {
      clearTimeout(frame)
      frame = window.setTimeout(() => {
        const box = el.getBoundingClientRect()
        let up = false
        let down = false
        for (const row of el.querySelectorAll<HTMLElement>('[data-unread]')) {
          const r = row.getBoundingClientRect()
          if (!r.height) continue
          if (r.bottom <= box.top + 4) up = true
          else if (r.top >= box.bottom - 4) down = true
        }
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
      clearTimeout(frame)
      el.removeEventListener('scroll', check)
      ro.disconnect()
      mo.disconnect()
    }
  }, [scroller])

  const go = (dir: 'up' | 'down') => {
    const el = scroller.current
    if (!el) return
    const box = el.getBoundingClientRect()
    const rows = [...el.querySelectorAll<HTMLElement>('[data-unread]')].filter((row) => {
      const r = row.getBoundingClientRect()
      return r.height > 0 && (dir === 'up' ? r.bottom <= box.top + 4 : r.top >= box.bottom - 4)
    })
    const target = dir === 'up' ? rows.at(-1) : rows[0]
    target?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
  }

  const pill = 'pointer-events-auto mx-auto flex items-center gap-1 rounded-full bg-accent px-3 py-1 text-[11px] font-bold tracking-wide text-on-accent uppercase shadow-lg transition-transform hover:scale-105 animate-pop'
  return (
    <>
      {edge.up && (
        <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex">
          <button type="button" className={pill} onClick={() => go('up')}>
            <ArrowUp size={12} /> Ungelesen
          </button>
        </div>
      )}
      {edge.down && (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex">
          <button type="button" className={pill} onClick={() => go('down')}>
            <ArrowDown size={12} /> Ungelesen
          </button>
        </div>
      )}
    </>
  )
}
