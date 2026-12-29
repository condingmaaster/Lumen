// Small one-shot effects from the Nebula design.

import { reducedMotion as reduced, useMotion } from './motion'
import { saverOn } from './saver'

// Running Web Animations effects: cancelled as soon as motion goes off or the tab is hidden.
const live = new Set<Animation>()
const stopAll = () => {
  for (const a of live) a.cancel()
  live.clear()
}
const sync = () => reduced() && stopAll()
useMotion.subscribe(sync)
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', sync)
document.addEventListener('visibilitychange', () => document.hidden && stopAll())

/** Sparks flying up out of an element (reaction added): nine flecks, every fourth one the emoji. */
export function burst(el: Element, emoji: string) {
  if (reduced() || document.hidden || document.documentElement.dataset.theme !== 'nebula') return
  spray(el, emoji, 9)
}

/**
 * Super reaction: a ring of coloured sparks bursting out around an element, in every theme.
 * Nothing with motion off, the saver on or the tab hidden (the chip's glow stays).
 */
export function superBurst(el: Element) {
  if (reduced() || saverOn() || document.hidden) return
  const r = el.getBoundingClientRect()
  const cx = r.x + r.width / 2
  const cy = r.y + r.height / 2
  const colors = ['#ffd166', '#ff6fb5', '#6ee7ff', '#b794ff', '#8affc1']
  const run = (node: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) => {
    node.style.left = `${cx}px`
    node.style.top = `${cy}px`
    document.body.append(node)
    const fx = node.animate(frames, options)
    live.add(fx)
    fx.onfinish = fx.oncancel = () => {
      live.delete(fx)
      node.remove()
    }
  }
  const ring = document.createElement('span')
  ring.className = 'lm-spark-ring'
  ring.style.width = `${r.width}px`
  ring.style.height = `${r.height}px`
  run(ring, [{ transform: 'translate(-50%,-50%) scale(1)', opacity: 0.9 }, { transform: 'translate(-50%,-50%) scale(1.9, 2.4)', opacity: 0 }], { duration: 520, easing: 'ease-out' })
  const count = 20
  for (let n = 0; n < count; n++) {
    const spark = document.createElement('span')
    spark.className = 'lm-spark'
    spark.style.color = colors[n % colors.length]
    const angle = (n / count) * Math.PI * 2 + (n % 2) * 0.12
    const dist = 30 + (n % 3) * 15 + r.width / 4
    run(
      spark,
      [
        { transform: 'translate(0,0) scale(.3)', opacity: 1 },
        { opacity: 1, offset: 0.35 },
        { transform: `translate(${Math.cos(angle) * dist}px,${Math.sin(angle) * dist * 0.8}px) scale(${n % 2 ? 0.5 : 1})`, opacity: 0 },
      ],
      { duration: 560 + (n % 4) * 70, easing: 'cubic-bezier(.12,.6,.3,1)' },
    )
  }
}

/**
 * The header pin button answering a pin (grows for a moment) or an unpin (contracts). Nothing with motion
 * off, the saver on or the tab hidden.
 */
export function pinPulse(el: Element, pinned: boolean) {
  if (reduced() || saverOn() || document.hidden) return
  const fx = el.animate([{ transform: 'scale(1)' }, { transform: `scale(${pinned ? 1.13 : 0.88})`, offset: 0.46 }, { transform: 'scale(1)' }], { duration: 310, easing: 'ease-out' })
  live.add(fx)
  fx.onfinish = fx.oncancel = () => live.delete(fx)
}

/** A few check marks flying up out of an element (task done); in every theme, but not with motion off or the saver on. */
export function checkBurst(el: Element) {
  if (reduced() || saverOn() || document.hidden) return
  spray(el, '✓', 6)
}

function spray(el: Element, emoji: string, count: number) {
  const r = el.getBoundingClientRect()
  for (let n = 0; n < count; n++) {
    const a = document.createElement('span')
    const angle = ((192 + n * 19) * Math.PI) / 180
    const radius = 26 + (n % 3) * 16
    a.className = 'lm-fleck'
    a.textContent = n % 4 === 0 ? emoji : '✦'
    a.style.left = `${r.x + r.width / 2}px`
    a.style.top = `${r.y + 9}px`
    document.body.append(a)
    const fx = a.animate(
      [
        { transform: 'scale(.4)', opacity: 0 },
        { opacity: 1, offset: 0.24 },
        { transform: `translate(${Math.cos(angle) * radius}px,${Math.sin(angle) * radius}px) rotate(${(n - 4) * 12}deg) scale(1.05)`, opacity: 0 },
      ],
      { duration: 480 + n * 24, easing: 'cubic-bezier(.15,.55,.3,1)' },
    )
    live.add(fx)
    fx.onfinish = fx.oncancel = () => {
      live.delete(fx)
      a.remove()
    }
  }
}

/** Restart a CSS animation class on an element. */
export function replay(el: Element, cls: string) {
  el.classList.remove(cls)
  void (el as HTMLElement).offsetWidth
  el.classList.add(cls)
}
