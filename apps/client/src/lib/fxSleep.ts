// Effects sleep while nobody looks: after a while without input, or while Lumen is not the window in
// front. Laptops would otherwise keep the GPU busy with profile and area effects all day. Local, per
// device (localStorage `lumen.fxSleep`); the first move, key or tap wakes everything at once.
// Decorative CSS loops (infinite animations) hold still too; one-shot animations still play, or anything
// that fades in while asleep (an incoming call, a friend row, the offline bar) would stay invisible.
// <html data-fx-asleep> stays as a hook for CSS.

import { create } from 'zustand'
import { load, onOtherTab, save } from './storage'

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

const read = (): SleepPrefs => {
  const v = load<unknown>(KEY, {}) as Partial<SleepPrefs> | null
  return {
    idle: typeof v?.idle === 'number' && IDLE_CHOICES.some((c) => c.value === v.idle) ? v.idle : 30,
    background: typeof v?.background === 'boolean' ? v.background : true,
  }
}
export const useSleepPrefs = create<SleepPrefs>(read)
onOtherTab(KEY, () => useSleepPrefs.setState(read()))
useSleepPrefs.subscribe((s) => save(KEY, s))

export const setSleepPrefs = (p: Partial<SleepPrefs>) => useSleepPrefs.setState(p)

let awake = true
let lastInput = performance.now()
const wakers = new Set<() => void>()

const away = () => useSleepPrefs.getState().background && (document.hidden || !document.hasFocus())

/** Loops paused by the sleep, played again on wake. Spinners keep turning, so loading still shows. */
const held = new Set<Animation>()
function holdLoops() {
  if (!document.getAnimations) return
  // Loops of elements removed meanwhile are cancelled: let go of them (and their elements).
  for (const a of held) if (a.playState !== 'paused') held.delete(a)
  for (const a of document.getAnimations()) {
    if (a.playState !== 'running' || held.has(a) || a.effect?.getComputedTiming().iterations !== Infinity) continue
    const target = (a.effect as KeyframeEffect | null)?.target
    if (target?.classList.contains('animate-spin')) continue
    a.pause()
    held.add(a)
  }
}
function releaseLoops() {
  for (const a of held) if (a.playState === 'paused') a.play()
  held.clear()
}

function setAwake(next: boolean) {
  if (next === awake) return
  awake = next
  if (awake) document.documentElement.removeAttribute('data-fx-asleep')
  else document.documentElement.setAttribute('data-fx-asleep', '')
  if (awake) {
    releaseLoops()
    for (const w of [...wakers]) w()
  }
}

// Behind = only the background part (another window in front, minimized). Call effects follow this one alone: in a
// call nobody touches the mouse, and who is talking must still show. <html data-fx-behind> is its CSS hook.
let behind = false
function setBehind(next: boolean) {
  if (next === behind) return
  behind = next
  if (behind) document.documentElement.setAttribute('data-fx-behind', '')
  else {
    document.documentElement.removeAttribute('data-fx-behind')
    for (const w of [...wakers]) w()
  }
}

function check() {
  const { idle } = useSleepPrefs.getState()
  const isAway = away()
  setBehind(isAway)
  setAwake(!isAway && !(idle > 0 && performance.now() - lastInput > idle * 1000))
  // Loops that start while asleep (a list opened by a message, a new effect) hold still as well.
  if (!awake) holdLoops()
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
 * effect costs nothing. `fps` caps the rate (big area layers run at 30). `onlyBehind` stops it only while Lumen is
 * in the background, not after a while without input. Returns the stop function.
 */
export function frameLoop(tick: (now: number) => void, fps = 0, onlyBehind = false) {
  const running = () => (onlyBehind ? !behind : awake)
  let frame = 0
  let stopped = false
  let prev = 0
  const gap = fps ? 1000 / fps - 2 : 0
  const run = (now: number) => {
    if (stopped) return
    if (!running()) {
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
