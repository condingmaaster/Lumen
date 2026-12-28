// Columns that come and go while the app runs (Effekte-Plan A10): member list, hidden rail or list,
// reading mode. The width slides open or shut and the content fades after it; the chat beside it
// widens or narrows smoothly. Width changes relayout the chat, so the width part counts as heavy.

import { useLayoutEffect } from 'react'
import { EASE, motionOk, play, settled } from './anim'
import type { ColumnId } from './layout'


/** Set while the shell is mounted: columns mounting before that are the first build (A1 covers it). */
let shellUp = false
export const shellIsUp = () => shellUp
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
  const wide = play(col, [clipW(from), clipW(w)], { duration: 360, easing: EASE.out, key: 'width', heavy: true })
  // The offset only while the width runs (the column clips it then); otherwise just the fade.
  play(col.firstElementChild, [{ opacity: 0, transform: wide ? `translateX(${shift(col)}px)` : 'none' }, { opacity: 1, transform: 'none' }], {
    duration: 260,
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
  const shut = play(col, [clipW(w), clipW(0)], { duration: 300, easing: EASE.out, fill: 'forwards', key: 'width', heavy: true })
  play(col.firstElementChild, [{ opacity: 1 }, { opacity: 0, transform: shut ? `translateX(${shift(col)}px)` : 'none' }], { duration: 180, easing: EASE.in, fill: 'forwards', key: 'content' })
  return shut
}

/**
 * A column that unmounts leaves an inert copy in its place that shuts (the chat widens smoothly). Waits
 * a microtask: under StrictMode, or when the whole shell goes, nothing is left to animate.
 */
export function ghostOut(col: HTMLElement, id: ColumnId) {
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
