// Animation preference. Lumen's own setting wins over the system: on Linux, desktops that turn
// off their own animations make every app report "reduce motion", which hid all of Lumen's motion.

import { create } from 'zustand'
import { load, save } from './storage'

export type MotionPref = 'on' | 'system' | 'off'

export const useMotion = create<{ motion: MotionPref }>(() => ({ motion: load<MotionPref>('lumen.motion', 'on') }))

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
