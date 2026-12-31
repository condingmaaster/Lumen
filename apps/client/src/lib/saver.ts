// Sparmodus: a local, per-device switch for weak GPUs and laptops on battery. Opaque surfaces instead
// of glass (no backdrop blur), no fog, mist, pointer glint or decorative render loops. Independent of
// the animation setting; real voice, video and stream quality are untouched.

import { create } from 'zustand'
import { load, save } from './storage'

export const useSaver = create<{ saver: boolean }>(() => ({ saver: load<unknown>('lumen.saver', false) === true }))

/** True when the power saver is on. */
export const saverOn = () => useSaver.getState().saver

export function setSaver(saver: boolean) {
  useSaver.setState({ saver })
  save('lumen.saver', saver)
}

// CSS reads <html data-saver="on|off">.
const apply = () => (document.documentElement.dataset.saver = saverOn() ? 'on' : 'off')
apply()
useSaver.subscribe(apply)

/** saverOn() as a hook: re-renders when the switch flips. */
export const useSaverOn = () => useSaver((s) => s.saver)
