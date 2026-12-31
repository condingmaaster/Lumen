// Tooltips for everything that carries a `title`. After a short delay a small label slides in from the
// side of its target; moving on to the next target glides the label across instead of fading it out and
// in again. The native title is held back while the label shows and given back afterwards, so nothing
// changes for code that sets `title`. Touch devices keep the system behaviour.

import { EASE, cancelEffect, motionOk, play } from './anim'

const SHOW_DELAY = 480
const WANDER_WINDOW = 420

let tip: HTMLDivElement | null = null
let current: HTMLElement | null = null
let showTimer: ReturnType<typeof setTimeout> | undefined
let hideTimer: ReturnType<typeof setTimeout> | undefined
let lastHidden = 0
let visible = false
let prevBox: { left: number; top: number } | null = null

const stash = new WeakMap<HTMLElement, string>()

function ensureTip() {
  if (tip) return tip
  tip = document.createElement('div')
  tip.className = 'lm-tip'
  tip.id = 'lm-tip'
  tip.setAttribute('role', 'tooltip')
  document.body.appendChild(tip)
  return tip
}

/** Takes the native title off the element (and keeps a name for screen readers). */
function hold(el: HTMLElement) {
  const text = el.getAttribute('title')
  if (text === null) return stash.get(el) ?? ''
  // Our own name follows a changed title; one the element brought itself stays.
  if (el.dataset.lmAria !== undefined || (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby') && !el.textContent?.trim())) {
    el.setAttribute('aria-label', text)
    el.dataset.lmAria = ''
  }
  stash.set(el, text)
  el.removeAttribute('title')
  return text
}

function release(el: HTMLElement | null) {
  if (!el) return
  const text = stash.get(el)
  if (text !== undefined && !el.hasAttribute('title')) el.setAttribute('title', text)
  stash.delete(el)
}

function place(el: HTMLElement, t: HTMLDivElement) {
  const r = el.getBoundingClientRect()
  const w = t.offsetWidth
  const h = t.offsetHeight
  let side: 'top' | 'bottom' = 'bottom'
  let top = r.bottom + 8
  if (top + h > innerHeight - 8) {
    side = 'top'
    top = r.top - h - 8
  }
  const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8))
  return { left, top: Math.max(8, top), side }
}

function show(el: HTMLElement) {
  const text = hold(el)
  if (!text.trim() || !el.isConnected) return
  const t = ensureTip()
  clearTimeout(hideTimer)
  cancelEffect(ensureTip(), 'fade')
  const wander = visible
  // data-tip-glyph (an emoji) or data-tip-img (a picture) shows big beside the text, as Discord's reaction tooltip.
  const { tipGlyph, tipImg } = el.dataset
  if (tipGlyph || tipImg) {
    const icon = document.createElement(tipImg ? 'img' : 'span')
    icon.className = 'lm-tip-icon'
    if (icon instanceof HTMLImageElement) {
      icon.alt = ''
      icon.onerror = () => icon.remove()
      icon.src = tipImg ?? ''
    } else icon.textContent = tipGlyph ?? ''
    const label = document.createElement('span')
    label.textContent = text
    t.replaceChildren(icon, label)
    t.dataset.icon = ''
  } else {
    t.textContent = text
    delete t.dataset.icon
  }
  const { left, top, side } = place(el, t)
  t.style.transform = `translate(${left}px, ${top}px)`
  t.dataset.on = ''
  visible = true
  el.setAttribute('aria-describedby', 'lm-tip')
  if (!motionOk()) {
    prevBox = { left, top }
    return
  }
  if (wander && prevBox) {
    // Glide from the old spot to the new one.
    play(t, [{ transform: `translate(${prevBox.left}px, ${prevBox.top}px)` }, { transform: `translate(${left}px, ${top}px)` }], { duration: 240, easing: EASE.out, key: 'move' })
  } else {
    const from = side === 'bottom' ? -6 : 6
    play(t, [{ opacity: 0, transform: `translate(${left}px, ${top + from}px) scale(.96)` }, { opacity: 1, transform: `translate(${left}px, ${top}px) scale(1)` }], { duration: 170, easing: EASE.out, key: 'move' })
  }
  prevBox = { left, top }
}

function hide(now = false) {
  clearTimeout(showTimer)
  const el = current
  current = null
  if (el) {
    release(el)
    if (el.getAttribute('aria-describedby') === 'lm-tip') el.removeAttribute('aria-describedby')
  }
  if (!tip || !visible) return
  const t = tip
  const done = () => {
    delete t.dataset.on
    visible = false
    prevBox = null
    lastHidden = performance.now()
  }
  if (now || !motionOk()) {
    done()
    return
  }
  // A short grace period: the next target may take over right away.
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    const a = play(t, [{ opacity: 1 }, { opacity: 0 }], { duration: 110, easing: EASE.in, fill: 'forwards', key: 'fade' })
    if (!a) return done()
    a.addEventListener('finish', () => {
      done()
      a.cancel()
    })
  }, 70)
  lastHidden = performance.now()
}

const targetOf = (e: Event): HTMLElement | null => {
  const t = e.target
  if (!(t instanceof Element)) return null
  // A reaction chip's own tooltip wins over the title of the emoji picture inside it.
  const rich = t.closest<HTMLElement>('[data-tip-glyph], [data-tip-img]')
  if (rich && (rich.hasAttribute('title') || stash.has(rich))) {
    // The emoji picture inside keeps no title of its own: the browser would show it over this one.
    rich.querySelectorAll('[title]').forEach((c) => c.removeAttribute('title'))
    return rich
  }
  const el = t.closest<HTMLElement>('[title]')
  if (el && !el.closest('svg') && !el.hasAttribute('data-no-tip') && el.getAttribute('title')?.trim()) return el
  return null
}

if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerover',
    (e) => {
      if (e.pointerType === 'touch') return
      const el = targetOf(e)
      if (!el || el === current) return
      // Leaving one target for another.
      if (current) {
        release(current)
        if (current.getAttribute('aria-describedby') === 'lm-tip') current.removeAttribute('aria-describedby')
      }
      clearTimeout(showTimer)
      current = el
      const quick = visible || performance.now() - lastHidden < WANDER_WINDOW
      // Hold the native title right away so the browser never shows its own.
      hold(el)
      showTimer = setTimeout(() => current === el && show(el), quick ? 40 : SHOW_DELAY)
    },
    true,
  )
  document.addEventListener(
    'pointerout',
    (e) => {
      if (!current) return
      const to = e.relatedTarget
      if (to instanceof Node && current.contains(to)) return
      if (e.target instanceof Node && !current.contains(e.target)) return
      hide()
    },
    true,
  )
  for (const type of ['pointerdown', 'keydown', 'wheel', 'scroll', 'blur'] as const) addEventListener(type, () => (current || visible) && hide(true), true)
}
