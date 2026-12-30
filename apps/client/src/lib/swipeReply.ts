// Swipe a message to the left to answer it, as in Discord's phone app. Touch only; the message follows the
// finger (moved by style, no re-render), an arrow shows up on the right, and past the threshold letting go
// starts the reply. Vertical moves stay scrolling (the CSS gives messages touch-action: pan-y on touch screens).

import type { TouchEvent } from 'react'
import { motionOk } from './anim'

const THRESHOLD = 64
const MAX = 88
const ARROW =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 18v-2a4 4 0 0 0-4-4H4"/><path d="m9 17-5-5 5-5"/></svg>'

export function swipeReply(onReply: () => void) {
  let start: { x: number; y: number } | null = null
  let el: HTMLElement | null = null
  let arrow: HTMLElement | null = null
  let dx = 0
  let horizontal: boolean | null = null

  const reset = () => {
    if (el) {
      el.style.transition = motionOk() ? 'transform 180ms ease-out' : ''
      el.style.transform = ''
      const done = el
      setTimeout(() => (done.style.transition = ''), 200)
    }
    arrow?.remove()
    start = el = arrow = null
    dx = 0
    horizontal = null
  }

  return {
    onTouchStart(e: TouchEvent<HTMLElement>) {
      const target = e.target as Element
      // Things that scroll or take a drag of their own keep it.
      if (e.touches.length !== 1 || target.closest('pre, input, textarea, video, audio, [data-no-swipe], .overflow-x-auto')) return
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY }
      el = e.currentTarget
    },
    onTouchMove(e: TouchEvent<HTMLElement>) {
      if (!start || !el) return
      const t = e.touches[0]
      const mx = t.clientX - start.x
      const my = t.clientY - start.y
      if (horizontal === null) {
        if (Math.hypot(mx, my) < 10) return
        horizontal = Math.abs(mx) > Math.abs(my) * 1.5 && mx < 0
        if (!horizontal) return reset()
      }
      dx = Math.max(-MAX, Math.min(0, mx))
      el.style.transform = `translateX(${dx}px)`
      if (!arrow) {
        arrow = document.createElement('span')
        arrow.innerHTML = ARROW
        arrow.className = 'lm-swipe-arrow'
        el.append(arrow)
      }
      arrow.style.opacity = String(Math.min(1, -dx / THRESHOLD))
      arrow.classList.toggle('lm-swipe-ready', -dx >= THRESHOLD)
    },
    onTouchEnd() {
      const go = horizontal && -dx >= THRESHOLD
      reset()
      if (go) {
        navigator.vibrate?.(10)
        onReply()
      }
    },
    onTouchCancel: reset,
  }
}
