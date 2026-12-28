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
