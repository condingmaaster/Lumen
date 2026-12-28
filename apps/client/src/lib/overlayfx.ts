// Motion helpers for the layers in components/Overlay.tsx: where a window was opened from, and how it
// leaves. React removes a closed layer at once (Esc and clicks never wait for an animation); a leaving
// layer is a harmless, inert copy of the DOM that plays its exit and then removes itself.

import { motionOk, play, rectOf } from './anim'

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>

let press: { el: Element; t: number } | null = null
// The last thing that had focus outside of a window: where focus returns to when a window closes.
let outside: Element | null = null
addEventListener(
  'pointerdown',
  (e) => {
    press = e.target instanceof Element ? { el: e.target, t: performance.now() } : null
  },
  true,
)
// A key press (Ctrl+K, Enter) opened it, not the pointer.
addEventListener('keydown', () => (press = null), true)
addEventListener(
  'focusin',
  (e) => {
    if (e.target instanceof Element && !e.target.closest('[role="dialog"], .lm-float, .lm-ghost')) outside = e.target
  },
  true,
)

const INTERACTIVE = 'button, a, [role="button"], [data-avatar], summary, label'

/** The control a window is being opened from (null for the keyboard, menus and other windows). */
export function findOpener(): Element | null {
  let el: Element | null = null
  if (press && performance.now() - press.t < 1500 && press.el.isConnected) el = press.el.closest(INTERACTIVE) ?? press.el
  else {
    const a = document.activeElement
    if (a && a !== document.body && !a.closest('[role="dialog"]')) el = a
  }
  if (!el || el.closest('.lm-float, [role="dialog"], .lm-ghost')) return null
  const r = el.getBoundingClientRect()
  // An opener that is off screen or huge (a whole row, the page) is no point to grow from.
  if (!r.width || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth || r.width > innerWidth * 0.8) return null
  return el
}

/** Where focus should go when a window closes. */
export const focusTarget = (opener: Element | null): HTMLElement | null => {
  const t = opener?.isConnected ? opener : outside?.isConnected ? outside : null
  return t instanceof HTMLElement ? t : null
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** Scale and offset that shrink a box of `r` into `to`. */
export function shrinkVector(r: Box, to: Box) {
  return {
    dx: to.left + to.width / 2 - (r.left + r.width / 2),
    dy: to.top + to.height / 2 - (r.top + r.height / 2),
    s: clamp(Math.max(to.width / r.width, to.height / r.height), 0.12, 0.6),
  }
}

function cloneGhost(el: HTMLElement) {
  const g = el.cloneNode(true) as HTMLElement
  g.classList.add('lm-ghost')
  g.setAttribute('aria-hidden', 'true')
  g.setAttribute('inert', '')
  g.removeAttribute('id')
  for (const n of g.querySelectorAll('[id]')) n.removeAttribute('id')
  for (const n of g.querySelectorAll('[autofocus]')) n.removeAttribute('autofocus')
  return g
}

/**
 * Call from the cleanup of a layout effect, while `el` is still in the page. `prepare` reads whatever
 * the exit needs (computed styles, rects: the real element is gone a moment later) and returns the
 * function that plays the exit on the copy. Nothing happens when motion is off, and nothing when the
 * element survives (React StrictMode runs effects twice).
 */
export function leaveBehind(el: HTMLElement, prepare: (el: HTMLElement) => (ghost: HTMLElement) => Animation | null, then?: () => void) {
  if (!motionOk() || !el.isConnected) {
    if (then) queueMicrotask(() => !el.isConnected && then())
    return
  }
  const run = prepare(el)
  const g = cloneGhost(el)
  queueMicrotask(() => {
    if (el.isConnected) return
    then?.()
    document.body.appendChild(g)
    const a = run(g)
    const done = () => g.remove()
    if (!a) return done()
    a.addEventListener('finish', done)
    a.addEventListener('cancel', done)
    // Never leave a ghost behind, whatever happens to the animation.
    setTimeout(done, 900)
  })
}

/** The animated state right now (a layer closed in the middle of opening starts its exit from there). */
export function currentLook(el: Element) {
  const cs = getComputedStyle(el)
  return { transform: cs.transform === 'none' ? 'none' : cs.transform, opacity: cs.opacity }
}

export { play, rectOf }
