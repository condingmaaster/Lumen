// Draws the chosen area effects (lib/areaFx.ts): each one is portaled into its area as the bottom
// layer, under the area's content but over its background. Scrolling areas get a sticky layer, so the
// effect stays in view instead of scrolling away with the list. The whole-app effect lies over everything
// and leaves the chosen spots free through a soft-edged mask.

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { APP, AREAS, DEFAULT_SPARE, SPARES, useAreaFx } from '../lib/areaFx'
import type { Area, AreaChoice } from '../lib/areaFx'
import { useUi } from '../lib/ui'
import { ProfileEffect } from './ProfileEffect'

/** The area's element; looked up again when the view changes or the layout re-renders it. */
function useAreaElement(area: Area) {
  const view = useUi((s) => s.view)
  const [el, setEl] = useState<HTMLElement | null>(null)
  useEffect(() => {
    const find = () => {
      const next = document.querySelector<HTMLElement>(area.selector)
      setEl((cur) => (cur === next ? cur : next))
    }
    find()
    // Columns mount and unmount (mobile, reading mode, member list toggle): a cheap re-check.
    const id = setInterval(find, 1000)
    return () => clearInterval(id)
  }, [area.selector, view])
  return el
}

function AreaLayer({ area, choice }: { area: Area; choice: AreaChoice }) {
  const el = useAreaElement(area)
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!el) return
    // An own first child as the layer: first, so a sticky layer sits at the top of a scrolling list.
    const div = document.createElement('div')
    div.className = 'lm-areafx'
    div.setAttribute('aria-hidden', 'true')
    const oy = getComputedStyle(el).overflowY
    const sticky = oy === 'auto' || oy === 'scroll'
    if (sticky) div.classList.add('is-sticky')
    el.classList.add('lm-areafx-host')
    el.prepend(div)
    const fit = () => {
      if (!sticky) return
      div.style.height = `${el.clientHeight}px`
      div.style.marginBottom = `-${el.clientHeight}px`
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    setSlot(div)
    return () => {
      ro.disconnect()
      div.remove()
      el.classList.remove('lm-areafx-host')
      setSlot(null)
    }
  }, [el])
  useEffect(() => {
    if (slot) slot.style.opacity = String(choice.strength / 100)
  }, [slot, choice.strength])
  return slot ? createPortal(<ProfileEffect id={choice.fx} ambient />, slot) : null
}

/** An SVG mask: opaque everywhere, with feathered holes over the given rects. */
function maskFor(rects: DOMRect[]) {
  const w = innerWidth
  const h = innerHeight
  const holes = rects
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => `<rect x="${Math.round(r.left)}" y="${Math.round(r.top)}" width="${Math.round(r.width)}" height="${Math.round(r.height)}" rx="16"/>`)
    .join('')
  // Holes go through an SVG <mask>, so they come out as alpha: CSS masks read alpha in every engine.
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<filter id="b" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="12"/></filter>` +
    `<mask id="m"><rect width="${w}" height="${h}" fill="#fff"/><g fill="#000" filter="url(#b)">${holes}</g></mask>` +
    `<rect width="${w}" height="${h}" fill="#fff" mask="url(#m)"/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

function AppLayer({ choice }: { choice: AreaChoice }) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  const spare = (choice.spare ?? DEFAULT_SPARE).join(',')
  useEffect(() => {
    const div = document.createElement('div')
    div.className = 'lm-areafx is-app'
    div.setAttribute('aria-hidden', 'true')
    document.body.append(div)
    setSlot(div)
    return () => {
      div.remove()
      setSlot(null)
    }
  }, [])
  useEffect(() => {
    if (!slot) return
    const ids = spare ? spare.split(',') : []
    const selectors = SPARES.filter((s) => ids.includes(s.id)).map((s) => s.selector)
    let last = ''
    // Columns move and resize (switches, reading mode, mobile): re-measure a few times a second.
    const update = () => {
      const rects = selectors.flatMap((sel) => [...document.querySelectorAll<HTMLElement>(sel)].map((el) => el.getBoundingClientRect()))
      const mask = rects.length ? maskFor(rects) : ''
      if (mask === last) return
      last = mask
      slot.style.setProperty('mask-image', mask || 'none')
      slot.style.setProperty('-webkit-mask-image', mask || 'none')
      slot.style.setProperty('mask-size', '100% 100%')
      slot.style.setProperty('-webkit-mask-size', '100% 100%')
      slot.style.setProperty('mask-repeat', 'no-repeat')
      slot.style.setProperty('-webkit-mask-repeat', 'no-repeat')
    }
    update()
    const id = setInterval(update, 400)
    addEventListener('resize', update)
    return () => {
      clearInterval(id)
      removeEventListener('resize', update)
    }
  }, [slot, spare])
  useEffect(() => {
    if (slot) slot.style.opacity = String(choice.strength / 100)
  }, [slot, choice.strength])
  return slot ? createPortal(<ProfileEffect id={choice.fx} ambient />, slot) : null
}

export function AreaEffects() {
  const chosen = useAreaFx()
  return (
    <>
      {chosen[APP] && <AppLayer key={chosen[APP].fx} choice={chosen[APP]} />}
      {AREAS.map((a) => {
        const c = chosen[a.id]
        return c ? <AreaLayer key={`${a.id}:${c.fx}`} area={a} choice={c} /> : null
      })}
    </>
  )
}
