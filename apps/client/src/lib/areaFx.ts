// Area effects: any profile effect (classic, shader or simulation) as a live background of an app
// area: server rail, channel list, chat, member list, header, own bar. Only on this device
// (localStorage `lumen.areaFx`), drawn by components/AreaEffects.tsx behind the area's content.

import { create } from 'zustand'
import { load, save } from './storage'

export interface Area {
  id: string
  label: string
  /** Where the area lives in the DOM (first match). */
  selector: string
}

export const AREAS: Area[] = [
  { id: 'rail', label: 'Serverleiste', selector: '.lm-rail' },
  { id: 'sidebar', label: 'Kanal- und DM-Liste', selector: '.lm-sidebar' },
  { id: 'chat', label: 'Chat', selector: '.lm-main' },
  { id: 'head', label: 'Kopfzeile', selector: '.lm-main .lm-head' },
  { id: 'members', label: 'Mitgliederliste', selector: '.lm-members, .lm-side-panel' },
  { id: 'self', label: 'Deine Leiste unten', selector: '.lm-self' },
]

export interface AreaChoice {
  /** Profile effect id. */
  fx: string
  /** Strength 10–100 (layer opacity). */
  strength: number
}

const KEY = 'lumen.areaFx'

export const useAreaFx = create<Record<string, AreaChoice>>(() => load<Record<string, AreaChoice>>(KEY, {}))
useAreaFx.subscribe((s) => save(KEY, s))

export function setAreaFx(area: string, choice: AreaChoice | null) {
  useAreaFx.setState((s) => {
    const next = { ...s }
    if (choice) next[area] = choice
    else delete next[area]
    return next
  }, true)
}
