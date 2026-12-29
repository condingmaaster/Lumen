// D1 from the effects plan: the room's light answers what happens. An @mention lets a soft glow in
// the accent colour bloom and fade over the window; switching places sends a faint band of light
// across it in the direction of travel. One fixed layer above the app, pointer-events none, only
// opacity and transform animate. Off with motion off, in the Sparmodus and on weak phones.

import { EASE, motionOk, play } from './anim'
import './aura.css'
import { useUi } from './ui'

let layer: HTMLDivElement | null = null

function host() {
  if (layer?.isConnected) return layer
  layer = document.createElement('div')
  layer.className = 'lm-aura'
  layer.setAttribute('aria-hidden', 'true')
  document.body.append(layer)
  return layer
}

function blob(className: string, style: Partial<CSSStyleDeclaration>) {
  const el = document.createElement('div')
  el.className = className
  Object.assign(el.style, style)
  host().append(el)
  return el
}

/**
 * A glow blooming from `at` (viewport point; default top centre). Several mentions in a row each get
 * their own bloom, capped at three on screen.
 */
export function auraBloom(at?: { x: number; y: number }) {
  if (!motionOk(true)) return
  const h = host()
  while (h.querySelectorAll('.lm-aura-bloom').length >= 3) h.querySelector('.lm-aura-bloom')?.remove()
  const x = at?.x ?? innerWidth / 2
  const y = at?.y ?? 0
  const el = blob('lm-aura-bloom', { left: `${x}px`, top: `${y}px` })
  const a = play(
    el,
    [
      { opacity: 0, transform: 'translate(-50%,-50%) scale(.4)' },
      { opacity: 1, transform: 'translate(-50%,-50%) scale(1)', offset: 0.28 },
      { opacity: 0, transform: 'translate(-50%,-50%) scale(1.35)' },
    ],
    { duration: 1600, easing: EASE.appear, heavy: true },
  )
  if (!a) return el.remove()
  a.addEventListener('finish', () => el.remove())
  a.addEventListener('cancel', () => el.remove())
}

/** A band of light crossing the window: 'down'/'up' within a list, 'left'/'right' between areas. */
export function auraSweep(dir: 'up' | 'down' | 'left' | 'right') {
  if (!motionOk(true)) return
  const h = host()
  h.querySelector('.lm-aura-sweep')?.remove()
  const vertical = dir === 'up' || dir === 'down'
  const el = blob(`lm-aura-sweep ${vertical ? 'is-v' : 'is-h'}`, {})
  const from = dir === 'down' || dir === 'right' ? '-100%' : '100%'
  const to = dir === 'down' || dir === 'right' ? '100%' : '-100%'
  const axis = vertical ? 'translateY' : 'translateX'
  const a = play(
    el,
    [
      { opacity: 0, transform: `${axis}(${from})` },
      { opacity: 1, offset: 0.35 },
      { opacity: 0, transform: `${axis}(${to})` },
    ],
    { duration: 700, easing: EASE.release, heavy: true },
  )
  if (!a) return el.remove()
  a.addEventListener('finish', () => el.remove())
  a.addEventListener('cancel', () => el.remove())
}

// Place changes: a space/DM switch sweeps sideways, a channel change in the same space vertically
// (down when the new channel sits further down the sidebar).
let last = useUi.getState().view
useUi.subscribe((s) => {
  const view = s.view
  if (view === last) return
  const prev = last
  last = view
  if (prev.kind !== view.kind) return auraSweep(view.kind === 'space' ? 'right' : 'left')
  if (view.kind === 'space' && prev.kind === 'space') {
    if (view.spaceId !== prev.spaceId) return auraSweep('right')
    if (!view.channelId || view.channelId === prev.channelId) return
    const row = (id: string | null) => (id ? document.querySelector(`[data-channel-row="${CSS.escape(id)}"]`) : null)
    const a = row(prev.channelId)?.getBoundingClientRect().top
    const b = row(view.channelId)?.getBoundingClientRect().top
    auraSweep(a !== undefined && b !== undefined && b < a ? 'up' : 'down')
  }
})
