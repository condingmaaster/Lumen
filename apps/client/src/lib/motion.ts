// Animation preference. Lumen's own setting wins over the system: on Linux, desktops that turn
// off their own animations make every app report "reduce motion", which hid all of Lumen's motion.

import { useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { load, save } from './storage'

export type MotionPref = 'on' | 'system' | 'off'

export const useMotion = create<{ motion: MotionPref }>(() => ({ motion: ((v) => (v === 'system' || v === 'off' ? v : 'on'))(load<unknown>('lumen.motion', 'on')) }))

const system = matchMedia('(prefers-reduced-motion: reduce)')

/** True when animations should stay still (setting "Aus", or "System" and the system asks for it). */
export const reducedMotion = () => {
  const m = useMotion.getState().motion
  return m === 'off' || (m === 'system' && system.matches)
}

export function setMotion(motion: MotionPref) {
  useMotion.setState({ motion })
  save('lumen.motion', motion)
}

// CSS reads <html data-motion="full|reduced">.
const apply = () => (document.documentElement.dataset.motion = reducedMotion() ? 'reduced' : 'full')
apply()
useMotion.subscribe(apply)
system.addEventListener('change', apply)

/** reducedMotion() as a hook: re-renders on the setting and on system changes. */
export function useReducedMotion() {
  return useSyncExternalStore((cb) => {
    const off = useMotion.subscribe(cb)
    system.addEventListener('change', cb)
    return () => {
      off()
      system.removeEventListener('change', cb)
    }
  }, reducedMotion)
}
