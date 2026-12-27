// Small one-shot effects from the Nebula design.

import { reducedMotion as reduced } from './motion'

/** Sparks flying up out of an element (reaction added): nine flecks, every fourth one the emoji. */
export function burst(el: Element, emoji: string) {
  if (reduced() || document.documentElement.dataset.theme !== 'nebula') return
  const r = el.getBoundingClientRect()
  for (let n = 0; n < 9; n++) {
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
    fx.onfinish = fx.oncancel = () => a.remove()
  }
}

/** Restart a CSS animation class on an element. */
export function replay(el: Element, cls: string) {
  el.classList.remove(cls)
  void (el as HTMLElement).offsetWidth
  el.classList.add(cls)
}
