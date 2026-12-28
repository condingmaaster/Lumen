// Pinned conversations: a local, per-device list of DMs and groups kept on top of the DM list, in the
// user's own order (drag or Alt+Shift+↑/↓). The rest stays sorted by last activity. Persisted in localStorage.

import { create } from 'zustand'
import { moveId } from './order'
import type { Target } from './order'
import { load, save } from './storage'

const stored = load<unknown>('lumen.dms.pinned', [])
export const useDmPins = create<{ ids: string[] }>(() => ({ ids: Array.isArray(stored) ? stored.filter((x) => typeof x === 'string') : [] }))

export const togglePin = (dmId: string) =>
  useDmPins.setState((s) => ({ ids: s.ids.includes(dmId) ? s.ids.filter((x) => x !== dmId) : [...s.ids, dmId] }))

export const movePin = (dmId: string, target: Target) => useDmPins.setState((s) => ({ ids: moveId(s.ids, dmId, target) }))

useDmPins.subscribe((s) => save('lumen.dms.pinned', s.ids.length ? s.ids : null))
