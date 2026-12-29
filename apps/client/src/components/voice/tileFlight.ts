// Stage choreography: when someone joins or leaves a voice channel (or a screen share starts), the
// tiles don't jump to their new grid places. They glide there (FLIP), a newcomer springs up from the
// middle of its cell, and a leaver's tile stays as a ghost that sinks away where it was. Entering the
// single view grows the chosen tile out of its grid cell, and leaving it lands it back.
// Every tile wrapper carries data-tile="<key>"; rects are remembered per key between renders.

import { useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { EASE, flip, motionOk, play, springFrames } from '../../lib/anim'

type Rect = { left: number; top: number; width: number; height: number }

const snapshot = (root: HTMLElement | null) => {
  const out = new Map<string, { el: HTMLElement; rect: Rect }>()
  if (!root) return out
  for (const el of root.querySelectorAll<HTMLElement>('[data-tile]')) {
    const r = el.getBoundingClientRect()
    if (r.width) out.set(el.dataset.tile!, { el, rect: { left: r.left, top: r.top, width: r.width, height: r.height } })
  }
  return out
}

function ghostOut(el: HTMLElement, rect: Rect) {
  if (!motionOk()) return
  const ghost = el.cloneNode(true) as HTMLElement
  ghost.removeAttribute('data-tile')
  // A cloned entrance class would replay its fade-in on the ghost.
  ghost.classList.remove('animate-in', 'lm-focus-in')
  ghost.setAttribute('aria-hidden', 'true')
  Object.assign(ghost.style, {
    position: 'fixed',
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
    zIndex: '5',
    pointerEvents: 'none',
    order: '',
  })
  document.body.append(ghost)
  const a = play(
    ghost,
    [
      { opacity: 1, transform: 'none', filter: 'saturate(1)' },
      { opacity: 0.6, transform: 'scale(.94)', filter: 'saturate(.3)', offset: 0.35 },
      { opacity: 0, transform: 'translateY(18px) scale(.78)', filter: 'saturate(0)' },
    ],
    { duration: 520, easing: EASE.release, fill: 'forwards' },
  )
  if (!a) return ghost.remove()
  a.addEventListener('finish', () => ghost.remove())
  a.addEventListener('cancel', () => ghost.remove())
}

function springIn(el: HTMLElement, index: number) {
  const { frames, duration } = springFrames(
    (t) => ({ opacity: Math.min(1, t * 1.8), transform: `scale(${0.55 + 0.45 * t})`, filter: `blur(${Math.max(0, (1 - t) * 8)}px)` }),
    { stiffness: 240, damping: 19 },
  )
  play(el, frames, { duration, easing: 'linear', delay: Math.min(index, 4) * 60, fill: 'backwards', key: 'enter' })
}

/**
 * Animates the tiles inside `root` between renders. `mode` changes (grid ↔ single view) are treated
 * as a shared-element move: the same key flies from its old box to its new one.
 */
export function useTileFlight(root: RefObject<HTMLElement | null>, signature: string) {
  const prev = useRef(new Map<string, { el: HTMLElement; rect: Rect }>())
  const first = useRef(true)
  useLayoutEffect(() => {
    const now = snapshot(root.current)
    const before = prev.current
    prev.current = now
    // The stage opening already has its own entrance; only changes after that animate.
    if (first.current) {
      first.current = false
      return
    }
    if (!motionOk()) return
    let fresh = 0
    // A ringing tile that gets answered turns into that person's tile in place: same tile, no ghost.
    const taken = new Set<string>()
    for (const [key, { el }] of now) {
      const old = before.get(key) ?? before.get(`${key}:ring`)
      if (old) {
        taken.add(before.has(key) ? key : `${key}:ring`)
        flip(el, old.rect, { duration: 460, easing: EASE.glass })
      } else springIn(el, fresh++)
    }
    for (const [key, { el, rect }] of before) if (!now.has(key) && !taken.has(key)) ghostOut(el, rect)
  }, [root, signature])
  // Keep the rects current when the window resizes, so a later change starts from the right place.
  useLayoutEffect(() => {
    const onResize = () => (prev.current = snapshot(root.current))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [root])
}
