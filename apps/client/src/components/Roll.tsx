// Rolling text: when `text` changes, the old text leaves upwards and the new one comes in from below
// (server name in the channel column A3, badge numbers A6). A change while one is still rolling takes
// over from where the text is; motion off just shows the new text.

import { useLayoutEffect, useRef } from 'react'
import { EASE, motionOk, play, settled } from '../lib/anim'
import { nowFrame } from '../lib/navFx'

export function Roll({ text, className = '', center, duration = 280 }: { text: string; className?: string; center?: boolean; duration?: number }) {
  const box = useRef<HTMLSpanElement>(null)
  const live = useRef<HTMLSpanElement>(null)
  const prev = useRef(text)
  useLayoutEffect(() => {
    const old = prev.current
    prev.current = text
    const el = live.current
    const wrap = box.current
    if (old === text || !el || !wrap || !motionOk()) return
    // The outgoing copy starts where the visible text is right now (mid-roll included).
    const from = nowFrame(el, ['opacity', 'transform'])
    const ghost = document.createElement('span')
    ghost.className = center ? 'lm-roll-ghost lm-roll-c' : 'lm-roll-ghost'
    ghost.textContent = old
    ghost.setAttribute('aria-hidden', 'true')
    wrap.append(ghost)
    const out = play(ghost, [from, { opacity: 0, transform: 'translateY(-100%)' }], { duration, easing: EASE.out, fill: 'forwards' })
    if (!out) return ghost.remove()
    void settled(out).then(() => ghost.remove())
    play(el, [{ opacity: 0, transform: 'translateY(100%)' }, { opacity: 1, transform: 'none' }], { duration, easing: EASE.out, key: 'roll' })
  }, [text, center, duration])
  return (
    <span ref={box} className={`relative block overflow-hidden ${className}`}>
      <span ref={live} className="block truncate">
        {text}
      </span>
    </span>
  )
}
