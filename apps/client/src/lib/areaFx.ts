// Area effects: any profile effect (classic, shader or simulation) as a live background of an app
// area: server rail, channel list, chat, member list, header, own bar. Only on this device
// (localStorage `lumen.areaFx`), drawn by components/AreaEffects.tsx behind the area's content.

import { create } from 'zustand'
import { load, onOtherTab, save } from './storage'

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
  /** Whole-app effect only: SPARES ids it leaves free. */
  spare?: string[]
}

/** The whole-app effect is stored under this key and drawn over everything, with holes. */
export const APP = 'app'

/** Spots the whole-app effect can leave free (soft holes in its mask), so it never covers what you read. */
export const SPARES: Area[] = [
  { id: 'messages', label: 'Nachrichten', selector: '.lm-msgs' },
  { id: 'composer', label: 'Eingabefeld', selector: '.lm-composer' },
  { id: 'head', label: 'Kopfzeile', selector: '.lm-main .lm-head' },
  { id: 'sidebar', label: 'Kanalliste', selector: '.lm-sidebar' },
  { id: 'members', label: 'Mitgliederliste', selector: '.lm-members, .lm-side-panel' },
  { id: 'self', label: 'Deine Leiste', selector: '.lm-self' },
]
export const DEFAULT_SPARE = ['messages', 'composer']

const KEY = 'lumen.areaFx'

// Hand-edited or old entries that are no choice are left out (a string strength would break the opacity).
const valid = (c: unknown): c is AreaChoice => {
  const x = c as AreaChoice
  return !!x && typeof x.fx === 'string' && typeof x.strength === 'number' && Number.isFinite(x.strength) && (x.spare === undefined || (Array.isArray(x.spare) && x.spare.every((s) => typeof s === 'string')))
}
const read = (): Record<string, AreaChoice> => ((v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, c]) => valid(c))) : {}))(load<unknown>(KEY, {}))
export const useAreaFx = create<Record<string, AreaChoice>>(read)
onOtherTab(KEY, () => useAreaFx.setState(read(), true))
useAreaFx.subscribe((s) => save(KEY, s))

export function setAreaFx(area: string, choice: AreaChoice | null) {
  useAreaFx.setState((s) => {
    const next = { ...s }
    if (choice) next[area] = choice
    else delete next[area]
    return next
  }, true)
}
