// Choreography for the chat (Effekte-Plan B): the sent text flying from the composer into its row,
// new rows rising in, deleted rows collapsing, the golden jump target and a small presence hook
// for bars that need to animate out before they unmount. Everything goes through lib/anim.ts, so
// motion "Aus" means: nothing here runs, nothing is hidden, nothing waits.

import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { EASE, motionOk, play, settled, springFrames } from '../lib/anim'

// ---------- B2: the sent text lands in its message ----------

interface Flight {
  channelId: string
  /** Fixed layer on <body>; follows the target when the list scrolls (plain style, no animation). */
  outer: HTMLDivElement
  /** The text itself; runs the spring flight. */
  inner: HTMLDivElement
  target?: Element
  anchor?: { left: number; top: number }
  timer: number
}

const flights = new Map<string, Flight>()
const FLY_MS = 420

/**
 * Lifts the composer text off as a ghost, right before the field is cleared. The ghost waits (at
 * most 1.6 s) for its row to render, then `landSend` flies it there.
 */
export function launchSend(channelId: string, nonce: string, field: HTMLTextAreaElement | null, text: string) {
  if (!field || !text.trim() || !motionOk()) return
  const r = field.getBoundingClientRect()
  if (!r.width || !r.height) return
  const cs = getComputedStyle(field)
  const padL = parseFloat(cs.paddingLeft) || 0
  const padT = parseFloat(cs.paddingTop) || 0
  const padR = parseFloat(cs.paddingRight) || 0
  const outer = document.createElement('div')
  outer.className = 'lm-ghost'
  outer.setAttribute('aria-hidden', 'true')
  Object.assign(outer.style, {
    left: `${r.left + padL}px`,
    top: `${r.top + padT}px`,
    width: `${Math.max(40, r.width - padL - padR)}px`,
  })
  const inner = document.createElement('div')
  inner.className = 'lm-ghost-text'
  Object.assign(inner.style, {
    font: cs.font,
    lineHeight: cs.lineHeight,
    letterSpacing: cs.letterSpacing,
    color: cs.color,
    maxHeight: `${Math.max(24, r.height - padT)}px`,
  })
  // A long text scrolled inside the field: show the part the user was looking at.
  const span = document.createElement('div')
  span.textContent = text
  if (field.scrollTop) span.style.marginTop = `${-field.scrollTop}px`
  inner.append(span)
  outer.append(inner)
  document.body.append(outer)
  const timer = window.setTimeout(() => dropFlight(nonce), 1600)
  const old = flights.get(nonce)
  if (old) {
    clearTimeout(old.timer)
    old.outer.remove()
  }
  flights.set(nonce, { channelId, outer, inner, timer })
}

/** True while a ghost for this message waits for its row. */
export const awaitsLanding = (nonce: string | null | undefined) => !!nonce && !!flights.get(nonce) && !flights.get(nonce)!.target

/**
 * The row of a sent message is on screen (and the list already scrolled): fly the ghost onto its
 * text. The row's header fades in meanwhile, the real text appears under the ghost at the end.
 */
export function landSend(nonce: string, row: HTMLElement | null) {
  const f = flights.get(nonce)
  if (!f || f.target || !row) return false
  const body = row.querySelector('.lm-body') ?? row
  // Measure everything first, then start the animations.
  const g = f.inner.getBoundingClientRect()
  const t = body.getBoundingClientRect()
  const grouped = row.hasAttribute('data-grouped')
  if (!t.width) {
    dropFlight(nonce)
    return false
  }
  clearTimeout(f.timer)
  f.target = body
  f.anchor = { left: t.left, top: t.top }
  const dx = t.left - g.left
  const dy = t.top - g.top
  // Translate only (scaled text looks stretched), with a slight lift in the middle of the way.
  const { frames } = springFrames(
    (v) => ({ transform: `translate(${dx * v}px, ${dy * v}px) scale(${1 + 0.035 * Math.sin(Math.min(1, v) * Math.PI)})` }),
    { stiffness: 170, damping: 19 },
  )
  for (const k of frames) {
    const o = k.offset as number
    k.opacity = o < 0.68 ? 1 : Math.max(0, 1 - (o - 0.68) / 0.32)
  }
  const a = play(f.inner, frames, { duration: FLY_MS, easing: 'linear', key: 'fly' })
  if (!a) {
    removeFlight(nonce)
    return false
  }
  play(body, [{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }], { duration: FLY_MS, easing: 'linear', key: 'land' })
  if (!grouped) {
    play(row, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: 60, fill: 'backwards', easing: EASE.appear, key: 'arrive' })
  }
  void settled(a).then(() => removeFlight(nonce))
  return true
}

/** Keeps landed ghosts glued to their rows while the list moves (scrolling, rows arriving). */
export function trackFlights() {
  for (const f of flights.values()) {
    if (!f.target || !f.anchor) continue
    const t = f.target.getBoundingClientRect()
    f.outer.style.transform = `translate(${t.left - f.anchor.left}px, ${t.top - f.anchor.top}px)`
  }
}

/** The chat closed (channel switch): ghosts that are still in the air fade out where they are. */
export function dropFlights(channelId: string) {
  for (const [nonce, f] of flights) if (f.channelId === channelId) dropFlight(nonce)
}

function dropFlight(nonce: string) {
  const f = flights.get(nonce)
  if (!f) return
  clearTimeout(f.timer)
  const a = play(f.outer, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: EASE.in, fill: 'forwards', key: 'drop' })
  void settled(a).then(() => removeFlight(nonce))
}

function removeFlight(nonce: string) {
  const f = flights.get(nonce)
  if (!f) return
  clearTimeout(f.timer)
  f.outer.remove()
  flights.delete(nonce)
}

// ---------- B3: a genuinely new message ----------

/** A new row: rises 12 px (300 ms E); from the same sender in a group only the row grows open. */
export function arrive(wrap: HTMLElement | null, grouped: boolean) {
  if (!wrap || !motionOk()) return
  if (grouped) {
    const h = wrap.offsetHeight
    play(wrap, [{ height: '0px', opacity: 0, overflow: 'hidden' }, { height: `${h}px`, opacity: 1, overflow: 'hidden' }], { duration: 260, easing: EASE.out, key: 'arrive' })
  } else {
    play(wrap, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: EASE.out, key: 'arrive' })
  }
}

// ---------- B4: a deleted row ----------

/** Tints the row red, then collapses it to 0 height and fades it out. Resolves when it's gone. */
export function collapseRow(wrap: HTMLElement, view: DOMRect | undefined) {
  const r = wrap.getBoundingClientRect()
  // Out of view: no motion, the browser's scroll anchoring keeps the visible rows still.
  if (!view || r.bottom <= view.top || r.top >= view.bottom || !motionOk()) return Promise.resolve()
  const row = wrap.querySelector('.lm-msg')
  play(
    row,
    [
      { backgroundColor: 'rgba(237, 66, 69, 0)', boxShadow: 'inset 2px 0 0 rgba(237, 66, 69, 0)' },
      { backgroundColor: 'rgba(237, 66, 69, .2)', boxShadow: 'inset 2px 0 0 rgba(237, 66, 69, .9)', offset: 0.3 },
      { backgroundColor: 'rgba(237, 66, 69, .14)', boxShadow: 'inset 2px 0 0 rgba(237, 66, 69, .6)' },
    ],
    { duration: 380, easing: 'linear', fill: 'forwards', key: 'tint' },
  )
  const h = r.height
  return settled(
    play(
      wrap,
      [
        { height: `${h}px`, opacity: 1, transform: 'none', overflow: 'hidden' },
        { height: `${h}px`, opacity: 1, transform: 'none', overflow: 'hidden', offset: 0.32, easing: EASE.release },
        { height: '0px', opacity: 0, transform: 'translateX(-10px) scale(.985)', overflow: 'hidden' },
      ],
      { duration: 380, easing: 'linear', fill: 'forwards', key: 'leave' },
    ),
  )
}

// ---------- B7: jump target ----------

/** The jump target lights up golden (1350 ms ease, strongest at 25 %); with motion off a still tint. */
export function glowTarget(row: HTMLElement) {
  const a = play(
    row,
    [
      { backgroundColor: 'rgba(255, 207, 116, 0)', boxShadow: 'inset 3px 0 0 rgba(255, 207, 116, 0)' },
      { backgroundColor: 'rgba(255, 207, 116, .26)', boxShadow: 'inset 3px 0 0 rgba(255, 207, 116, 1)', offset: 0.25 },
      { backgroundColor: 'rgba(255, 207, 116, 0)', boxShadow: 'inset 3px 0 0 rgba(255, 207, 116, 0)' },
    ],
    { duration: 1350, easing: 'ease', key: 'target' },
  )
  if (a) return
  row.setAttribute('data-target', '')
  setTimeout(() => row.removeAttribute('data-target'), 1350)
}

// ---------- presence: keep something rendered while it animates out ----------

/**
 * `value` (a primitive or a stable object) stays rendered after it turns falsy until `exit` has
 * played on the ref'd element. Coming back mid-exit continues from where the exit got to.
 * Returns the value to render, whether it is on its way out, and `bind` for the element's ref.
 */
export function usePresence<T>(value: T | null | undefined | false, exit: (el: HTMLElement) => Animation | null) {
  const live = value || null
  const [kept, setKept] = useState<T | null>(live)
  // Adjust during render (not in an effect), so the row never blinks for one frame.
  if (live !== null && live !== kept) setKept(live)
  const leaving = live === null && kept !== null
  const ref = useRef<HTMLElement | null>(null)
  const exitRef = useRef(exit)
  exitRef.current = exit
  useLayoutEffect(() => {
    if (!leaving) return
    const a = ref.current ? exitRef.current(ref.current) : null
    let stale = false
    void settled(a).then(() => !stale && setKept(null))
    return () => {
      stale = true
      // Came back right after the exit finished: its end state (filled forwards) must not stay underneath.
      if (a?.playState === 'finished') a.cancel()
    }
  }, [leaving])
  const bind = useCallback((el: HTMLElement | null) => {
    ref.current = el
  }, [])
  return { shown: live ?? kept, leaving, ref, bind }
}

/** The element's animated state right now (to continue an interrupted effect from there). */
export function nowFrame(el: Element, props: ('opacity' | 'transform' | 'height')[]): Keyframe {
  const cs = getComputedStyle(el)
  const out: Keyframe = {}
  for (const p of props) out[p] = cs[p]
  return out
}

/** Whether an effect is currently running on the element (for "continue from here"). */
export const animating = (el: Element) => (el.getAnimations?.().length ?? 0) > 0

// ---------- B5: remembering a row's height across the edit switch ----------

const slotHeights = new Map<string, number>()

/** Called right before the edit state changes: the text area's height before the switch. */
export function rememberSlot(id: string | null) {
  if (!id) return
  const el = document.getElementById(`msg-${id}`)?.querySelector<HTMLElement>('.lm-slot')
  if (el) slotHeights.set(id, el.offsetHeight)
}

export function takeSlot(id: string) {
  const h = slotHeights.get(id)
  slotHeights.delete(id)
  return h
}
