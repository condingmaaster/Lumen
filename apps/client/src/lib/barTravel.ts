// The gold bar beside the open channel / DM glides from the row that was open before (short distances only).

import { useLayoutEffect } from 'react'
import { reducedMotion } from './motion'
import { saverOn } from './saver'

// Where the gold bar last sat: the row that loses "active" leaves its position, the next active row slides in from it.
let barFrom: { scope: string; top: number; at: number } | null = null
const BAR_TRAVEL_MAX = 360

/** Sets --from / data-travel on the active row so its bar glides in from the previous row of the same `scope`. */
export function useBarTravel(ref: React.RefObject<HTMLElement | null>, scope: string, active: boolean) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !active) return
    const delta = barFrom && barFrom.scope === scope && Date.now() - barFrom.at < 1000 ? barFrom.top - el.getBoundingClientRect().top : 0
    barFrom = null
    if (delta && Math.abs(delta) <= BAR_TRAVEL_MAX && !reducedMotion() && !saverOn()) {
      el.style.setProperty('--from', `${delta}px`)
      el.setAttribute('data-travel', '')
    } else el.removeAttribute('data-travel')
    return () => {
      barFrom = { scope, top: el.getBoundingClientRect().top, at: Date.now() }
    }
  }, [ref, scope, active])
}
