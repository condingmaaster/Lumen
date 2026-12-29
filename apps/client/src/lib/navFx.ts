// Helpers for the frame and navigation effects (Effekte-Plan A1–A10): reading the current visual state
// of an element so an interrupted effect continues from there, the boxes of the desktop columns, the
// once-per-session app start and FLIP for lists whose rows reorder or move between groups.

import { useLayoutEffect, useRef } from 'react'
import { EASE, cancelEffect, motionOk, play, settled } from './anim'

/**
 * The element's current computed values for the given properties (running animations included), as a
 * keyframe: the start of an effect that takes over from an interrupted one without a jump.
 */
export function nowFrame(el: Element, props: string[]): Keyframe {
  const cs = getComputedStyle(el)
  const frame: Keyframe = {}
  for (const p of props) frame[p] = cs.getPropertyValue(p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`))
  return frame
}

/** Translation (px) out of a computed transform matrix; 0 for "none". */
export function translateOf(el: Element): { x: number; y: number } {
  const t = getComputedStyle(el).transform
  if (!t || t === 'none') return { x: 0, y: 0 }
  const m = t.match(/matrix(3d)?\(([^)]+)\)/)
  if (!m) return { x: 0, y: 0 }
  const v = m[2].split(',').map(Number)
  return m[1] ? { x: v[12] || 0, y: v[13] || 0 } : { x: v[4] || 0, y: v[5] || 0 }
}

/** Rotation (deg) out of a computed transform matrix; 0 for "none". */
export function angleOf(el: Element) {
  const t = getComputedStyle(el).transform
  const m = t && t !== 'none' ? t.match(/matrix\(([^)]+)\)/) : null
  if (!m) return 0
  const [a, b] = m[1].split(',').map(Number)
  return (Math.atan2(b, a) * 180) / Math.PI
}

/**
 * The box that can move for a column: the desktop wrapper, or on phones (wrapper is display: contents
 * and has no box) its first child.
 */
export function boxOf(col: Element | null): HTMLElement | null {
  if (!col) return null
  if (getComputedStyle(col).display !== 'contents') return col as HTMLElement
  return col.firstElementChild as HTMLElement | null
}

// ---------- App start (A1) ----------

let introDone = false
/** The login screen re-arms the app start: a new session plays it once more. */
export const armIntro = () => {
  introDone = false
}
/** True exactly once per session: the first time the app shell asks. */
export function takeIntro() {
  if (introDone) return false
  introDone = true
  return true
}

/** The backdrop glow is body::before; only fade it where Web Animations can target pseudo-elements. */
const pseudoOk = typeof KeyframeEffect !== 'undefined' && 'pseudoElement' in KeyframeEffect.prototype

/**
 * The fog settles (900 ms M), then the columns arrive from left to right: rail, channel list, chat,
 * members. Directions follow where a column sits relative to the chat (columns can be reordered).
 */
export function playIntro(root: ParentNode) {
  if (!motionOk()) return
  if (pseudoOk) play(document.body, [{ opacity: 0 }, { opacity: 1 }], { duration: 900, easing: EASE.appear, pseudoElement: '::before', key: 'fog' })
  const cols: [string, number][] = [
    ['rail', 0],
    ['sidebar', 90],
    ['chat', 180],
    ['side', 260],
  ]
  // Reads first (display, edge), then all writes.
  const plan = cols.map(([id, delay]) => {
    const col = root.querySelector(`[data-col="${id}"]`)
    const box = boxOf(col)
    const edge = col?.getAttribute('data-edge')
    const from = id === 'rail' ? 'translateY(-12px)' : id === 'chat' ? 'translateY(14px)' : `translateX(${edge === 'end' ? 18 : -18}px)`
    return { box, from, delay }
  })
  for (const { box, from, delay } of plan) {
    // Coming from the right edge: the content moves inside its clipped column, so it never reaches past
    // the window (no sideways scroll). The column fades as a whole.
    const inside = from.includes('X(18') && box?.firstElementChild ? (box.firstElementChild as HTMLElement) : null
    if (inside && box) {
      box.style.overflow = 'hidden'
      play(box, [{ opacity: 0 }, { opacity: 1 }], { duration: 520, delay, easing: EASE.out, fill: 'backwards', key: 'intro' })
      void settled(play(inside, [{ transform: from }, { transform: 'none' }], { duration: 520, delay, easing: EASE.out, fill: 'backwards', key: 'intro' })).then(() =>
        box.style.removeProperty('overflow'),
      )
    } else play(box, [{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }], { duration: 520, delay, easing: EASE.out, fill: 'backwards', key: 'intro' })
  }
  // The rows of the channel column follow, 28 ms apart (ten steps at most).
  const rows = root.querySelectorAll('[data-col="sidebar"] :is([data-channel-row], [data-dm-row], .lm-cat)')
  let i = 0
  for (const row of rows) {
    play(row, [{ opacity: 0, transform: 'translateX(-10px)' }, { opacity: 1, transform: 'none' }], {
      duration: 360,
      delay: 200 + Math.min(i++, 10) * 28,
      fill: 'backwards',
      key: 'stagger',
    })
  }
}

// ---------- Lists that reorder (A8, A9) ----------

/**
 * FLIP for a list: rows carry `data-flip-id`. Their positions (relative to `box`) are noted after each
 * commit and, when `capture` fires, right before the next one; when `order` changes, every row that moved
 * glides from its old place (one read pass, then one write pass). Rows that were not there before fade
 * in. Rows remount freely (moving between groups): positions are keyed by id, not by element.
 */
// Rows carry `position: relative` (needed for the z-index of far moves).
function snapshot(el: HTMLElement | null) {
  if (!el) return null
  const base = el.getBoundingClientRect()
  const at = new Map<string, number>()
  for (const row of el.querySelectorAll<HTMLElement>('[data-flip-id]')) at.set(row.dataset.flipId!, row.getBoundingClientRect().top - base.top + el.scrollTop)
  return { width: base.width, at }
}

export function useFlipList(box: React.RefObject<HTMLElement | null>, order: string, capture?: (cb: () => void) => () => void) {
  const last = useRef<{ width: number; at: Map<string, number> } | null>(null)
  const seen = useRef(order)

  // A store change about to re-render the list: note where the rows are now (mid-flight ones included).
  useLayoutEffect(() => {
    if (!capture) return
    return capture(() => {
      if (motionOk()) last.current = snapshot(box.current)
    })
  }, [capture, box])

  useLayoutEffect(() => {
    const el = box.current
    const before = last.current
    const changed = seen.current !== order
    seen.current = order
    if (!el || !motionOk()) {
      last.current = null
      return
    }
    if (!changed || !before) {
      last.current = snapshot(box.current)
      return
    }
    const rows = [...el.querySelectorAll<HTMLElement>('[data-flip-id]')]
    // Too many rows: just show the new order.
    if (rows.length > 160) {
      last.current = snapshot(box.current)
      return
    }
    // Rows still gliding are measured at their resting place, so the new move ends where it should.
    for (const row of rows) cancelEffect(row, 'flip')
    const base = el.getBoundingClientRect()
    const now = rows.map((row) => ({ row, top: row.getBoundingClientRect().top - base.top + el.scrollTop }))
    // A resize since the last note makes the old positions meaningless.
    const sameWidth = Math.abs(base.width - before.width) < 1
    for (const { row, top } of now) {
      const old = before.at.get(row.dataset.flipId!)
      if (old === undefined) {
        if (sameWidth) play(row, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, key: 'flip' })
        continue
      }
      const dy = old - top
      if (!sameWidth || Math.abs(dy) < 0.5) continue
      // Far moves (a group change, a jump to the top) ride above the rows they pass.
      const far = Math.abs(dy) > row.offsetHeight * 1.5
      play(
        row,
        [
          { transform: `translateY(${dy}px)`, zIndex: far ? 2 : 'auto' },
          { transform: 'none', zIndex: far ? 2 : 'auto' },
        ],
        { duration: far ? 480 : 360, easing: far ? EASE.glass : EASE.out, key: 'flip' },
      )
    }
    last.current = { width: base.width, at: new Map(now.map(({ row, top }) => [row.dataset.flipId!, top])) }
  })
}
