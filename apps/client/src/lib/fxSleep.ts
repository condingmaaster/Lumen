// Effects sleep while nobody looks: after a while without input, or while Lumen is not the window in
// front. Laptops would otherwise keep the GPU busy with profile and area effects all day. Local, per
// device (localStorage `lumen.fxSleep`); the first move, key or tap wakes everything at once.
// CSS reads <html data-fx-asleep> to pause decorative CSS animations too.

import { create } from 'zustand'
import { load, save } from './storage'

export interface SleepPrefs {
  /** Seconds without input before effects pause; 0 = never. */
  idle: number
  /** Pause while Lumen is in the background (other window in front, minimized, hidden tab). */
  background: boolean
}

export const IDLE_CHOICES = [
  { value: 15, label: 'nach 15 Sekunden' },
  { value: 30, label: 'nach 30 Sekunden' },
  { value: 60, label: 'nach 1 Minute' },
  { value: 300, label: 'nach 5 Minuten' },
  { value: 0, label: 'nie' },
]

const KEY = 'lumen.fxSleep'

export const useSleepPrefs = create<SleepPrefs>(() => ({ idle: 30, background: true, ...load<Partial<SleepPrefs>>(KEY, {}) }))
useSleepPrefs.subscribe((s) => save(KEY, s))

export const setSleepPrefs = (p: Partial<SleepPrefs>) => useSleepPrefs.setState(p)

let awake = true
let lastInput = performance.now()
const wakers = new Set<() => void>()

const away = () => useSleepPrefs.getState().background && (document.hidden || !document.hasFocus())

function setAwake(next: boolean) {
  if (next === awake) return
  awake = next
  if (awake) document.documentElement.removeAttribute('data-fx-asleep')
  else document.documentElement.setAttribute('data-fx-asleep', '')
  if (awake) for (const w of [...wakers]) w()
}

function check() {
  const { idle } = useSleepPrefs.getState()
  setAwake(!away() && !(idle > 0 && performance.now() - lastInput > idle * 1000))
}

function poke() {
  lastInput = performance.now()
  if (!awake) check()
}

for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const) addEventListener(ev, poke, { capture: true, passive: true })
addEventListener('focus', () => poke())
addEventListener('blur', check)
document.addEventListener('visibilitychange', () => (document.hidden ? check() : poke()))
setInterval(check, 1000)
useSleepPrefs.subscribe(() => poke())

/** False while effects should not run. */
export const fxAwake = () => awake

/**
 * requestAnimationFrame loop that stops while effects sleep and starts again on wake, so a sleeping
 * effect costs nothing. `fps` caps the rate (big area layers run at 30). Returns the stop function.
 */
export function frameLoop(tick: (now: number) => void, fps = 0) {
  let frame = 0
  let stopped = false
  let prev = 0
  const gap = fps ? 1000 / fps - 2 : 0
  const run = (now: number) => {
    if (stopped) return
    if (!awake) {
      frame = 0
      return
    }
    if (now - prev >= gap) {
      prev = now
      tick(now)
    }
    frame = requestAnimationFrame(run)
  }
  const wake = () => {
    if (!stopped && !frame) frame = requestAnimationFrame(run)
  }
  wakers.add(wake)
  frame = requestAnimationFrame(run)
  return () => {
    stopped = true
    wakers.delete(wake)
    cancelAnimationFrame(frame)
  }
}
