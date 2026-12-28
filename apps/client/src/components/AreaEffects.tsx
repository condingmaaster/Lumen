// Draws the chosen area effects (lib/areaFx.ts): each one is portaled into its area as the bottom
// layer, under the area's content but over its background. Scrolling areas get a sticky layer, so the
// effect stays in view instead of scrolling away with the list.

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { AREAS, useAreaFx } from '../lib/areaFx'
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
  return slot ? createPortal(<ProfileEffect id={choice.fx} />, slot) : null
}

export function AreaEffects() {
  const chosen = useAreaFx()
  return (
    <>
      {AREAS.map((a) => {
        const c = chosen[a.id]
        return c ? <AreaLayer key={`${a.id}:${c.fx}`} area={a} choice={c} /> : null
      })}
    </>
  )
}
