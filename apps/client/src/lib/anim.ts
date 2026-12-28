// Shared motion layer for the bigger effects (see Float-Kit/Effekte-Plan.md). Every effect goes
// through play(): one place that checks the animation setting, the Sparmodus and a hidden tab, and
// that cancels the previous run of the same effect on the same element, so re-triggering never
// stacks. Easings are plain cubic-bezier strings and springs are sampled into keyframes in JS:
// Safari 15 (iPhone 7) has no linear() easing, and an easing it can't parse makes animate() throw.

import { reducedMotion, useMotion } from './motion'
import { saverOn } from './saver'

/** Curves from the Float handbook. */
export const EASE = {
  /** Standard E. */
  out: 'cubic-bezier(.16,1,.3,1)',
  /** Glass G, overshoots a little. */
  glass: 'cubic-bezier(.15,.83,.25,1.08)',
  /** Appear M. */
  appear: 'cubic-bezier(.18,.58,.32,1)',
  /** Release P. */
  release: 'cubic-bezier(.32,.08,.28,.96)',
  in: 'cubic-bezier(.5,0,.75,0)',
} as const

const live = new Set<Animation>()
const stopAll = () => {
  for (const a of live) a.cancel()
  live.clear()
}
useMotion.subscribe(() => reducedMotion() && stopAll())
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => reducedMotion() && stopAll())
document.addEventListener('visibilitychange', () => document.hidden && stopAll())

/**
 * Whether an effect may run. `heavy` effects (particles, blur, many layers, canvas) also stay off in
 * the Sparmodus and on touch devices with little memory.
 */
export function motionOk(heavy = false) {
  if (reducedMotion() || document.hidden) return false
  if (heavy && (saverOn() || lowEnd())) return false
  return true
}

let low: boolean | undefined
/** Old phones (iPhone 7: 2 GB, a few cores): keep the heavy layers off. */
export function lowEnd() {
  if (low === undefined) {
    const nav = navigator as Navigator & { deviceMemory?: number }
    const touch = matchMedia('(pointer: coarse)').matches
    low = (nav.deviceMemory !== undefined && nav.deviceMemory <= 2) || (touch && (navigator.hardwareConcurrency ?? 8) <= 2)
  }
  return low
}

const running = new WeakMap<Element, Map<string, Animation>>()

export interface PlayOptions extends KeyframeAnimationOptions {
  /** Effects with the same key on the same element replace each other (default: 'main'). */
  key?: string
  heavy?: boolean
}

/**
 * Runs a Web Animation unless motion is off. Returns null when skipped, so callers can apply the
 * end state directly. The previous run with the same key is cancelled first.
 */
export function play(el: Element | null | undefined, frames: Keyframe[], { key = 'main', heavy, ...options }: PlayOptions): Animation | null {
  if (!el || !motionOk(heavy)) return null
  let map = running.get(el)
  if (!map) running.set(el, (map = new Map()))
  map.get(key)?.cancel()
  let a: Animation
  try {
    a = el.animate(frames, { easing: EASE.out, ...options })
  } catch {
    return null
  }
  map.set(key, a)
  live.add(a)
  const done = () => {
    live.delete(a)
    if (map.get(key) === a) map.delete(key)
  }
  a.addEventListener('finish', done)
  a.addEventListener('cancel', done)
  return a
}

/** Cancels the running effect with this key (an interrupted gesture takes over). */
export function cancelEffect(el: Element | null | undefined, key = 'main') {
  if (el) running.get(el)?.get(key)?.cancel()
}

/** Resolves when the animation ends or is cancelled (never rejects); immediately for null. */
export const settled = (a: Animation | null) =>
  a ? new Promise<void>((resolve) => {
      a.addEventListener('finish', () => resolve())
      a.addEventListener('cancel', () => resolve())
    })
  : Promise.resolve()

/**
 * A damped spring from 0 to 1, sampled every frame. Returns the values (overshoot included) and the
 * duration until it rests within 0.1 %.
 */
export function spring({ stiffness = 260, damping = 22, mass = 1, velocity = 0 } = {}) {
  const dt = 1 / 60
  const values: number[] = [0]
  let x = 0
  let v = velocity
  for (let i = 0; i < 300; i++) {
    const a = (-stiffness * (x - 1) - damping * v) / mass
    v += a * dt
    x += v * dt
    values.push(x)
    if (Math.abs(x - 1) < 0.001 && Math.abs(v) < 0.01) break
  }
  values[values.length - 1] = 1
  return { values, duration: Math.round((values.length - 1) * dt * 1000) }
}

/** Keyframes that follow a spring: `at(t)` builds the frame for progress t (may overshoot 1). */
export function springFrames(at: (t: number) => Keyframe, config?: Parameters<typeof spring>[0]) {
  const { values, duration } = spring(config)
  // About 30 frames are plenty; long tails just repeat the resting value.
  const step = Math.max(1, Math.floor(values.length / 30))
  const frames: Keyframe[] = []
  for (let i = 0; i < values.length; i += step) frames.push({ ...at(values[i]), offset: i / (values.length - 1) })
  if (frames[frames.length - 1].offset !== 1) frames.push({ ...at(1), offset: 1 })
  return { frames, duration }
}

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>

/**
 * FLIP: the element already sits at its new place; animate it from where it was (`first`). Also
 * works across components (shared element): pass the old element's rect.
 */
export function flip(el: Element | null | undefined, first: Box, options: PlayOptions = {}) {
  if (!el) return null
  const last = el.getBoundingClientRect()
  if (!last.width || !last.height) return null
  const dx = first.left - last.left
  const dy = first.top - last.top
  const sx = first.width / last.width
  const sy = first.height / last.height
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.005 && Math.abs(sy - 1) < 0.005) return null
  return play(
    el,
    [
      { transformOrigin: '0 0', transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
      { transformOrigin: '0 0', transform: 'none' },
    ],
    { duration: 380, key: 'flip', ...options },
  )
}

/**
 * Grows an element out of the place it was opened from (avatar → profile card, button → dialog):
 * starts as a small version centred on `origin`, ends at its own box.
 */
export function growFrom(el: Element | null | undefined, origin: Box | null | undefined, options: PlayOptions = {}) {
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (!origin || !r.width) {
    return play(el, [{ opacity: 0, transform: 'translateY(18px) scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 340, ...options })
  }
  const dx = origin.left + origin.width / 2 - (r.left + r.width / 2)
  const dy = origin.top + origin.height / 2 - (r.top + r.height / 2)
  const s = Math.max(0.12, Math.min(0.6, Math.max(origin.width / r.width, origin.height / r.height)))
  const { frames, duration } = springFrames(
    (t) => ({
      opacity: Math.min(1, t * 2.2),
      transform: `translate(${dx * (1 - t)}px, ${dy * (1 - t)}px) scale(${s + (1 - s) * t})`,
    }),
    { stiffness: 320, damping: 26 },
  )
  return play(el, frames, { duration, easing: 'linear', key: 'grow', ...options })
}

/** The reverse of growFrom, for closing back into the opener. Resolves when done. */
export function shrinkTo(el: Element | null | undefined, target: Box | null | undefined, options: PlayOptions = {}) {
  if (!el) return Promise.resolve()
  const r = el.getBoundingClientRect()
  if (!target || !r.width) {
    return settled(play(el, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(10px) scale(.97)' }], { duration: 180, easing: EASE.in, fill: 'forwards', ...options }))
  }
  const dx = target.left + target.width / 2 - (r.left + r.width / 2)
  const dy = target.top + target.height / 2 - (r.top + r.height / 2)
  const s = Math.max(0.12, Math.min(0.6, Math.max(target.width / r.width, target.height / r.height)))
  return settled(
    play(el, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(${s})` }], {
      duration: 240,
      easing: EASE.in,
      fill: 'forwards',
      key: 'grow',
      ...options,
    }),
  )
}

/** Staggered entrance for a list: `step` ms apart, at most `max` steps (later rows join the last). */
export function stagger(els: Iterable<Element>, frames: Keyframe[], { step = 28, max = 10, delay = 0, ...options }: PlayOptions & { step?: number; max?: number } = {}) {
  let i = 0
  const out: Animation[] = []
  for (const el of els) {
    const a = play(el, frames, { duration: 320, delay: delay + Math.min(i, max) * step, fill: 'backwards', key: 'stagger', ...options })
    if (a) out.push(a)
    i++
  }
  return out
}

/** Animates an element's height from `from` px to its natural height (or to 0 when `collapse`). */
export function height(el: HTMLElement | null | undefined, from: number, options: PlayOptions & { collapse?: boolean } = {}) {
  if (!el) return null
  const { collapse, ...rest } = options
  const to = collapse ? 0 : el.scrollHeight
  return play(
    el,
    [
      { height: `${from}px`, overflow: 'hidden' },
      { height: `${to}px`, overflow: 'hidden' },
    ],
    { duration: 260, ...rest, key: 'height' },
  )
}

/** Wraps a DOM update in a view transition where available (Electron, new Chrome); else just runs it. */
export function viewTransition(update: () => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown }
  if (!doc.startViewTransition || !motionOk()) {
    update()
    return
  }
  try {
    doc.startViewTransition(update)
  } catch {
    update()
  }
}

/** A rect snapshot that survives the element being removed. */
export const rectOf = (el: Element | null | undefined): Box | null => {
  if (!el) return null
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, width: r.width, height: r.height }
}
