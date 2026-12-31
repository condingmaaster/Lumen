// Pinned conversations: a local, per-device list of DMs and groups kept on top of the DM list, in the
// user's own order (drag or Alt+Shift+↑/↓). The rest stays sorted by last activity. Persisted in localStorage.

import { create } from 'zustand'
import { moveId } from './order'
import type { Target } from './order'
import { baseKey, load, save } from './storage'

const KEY = 'lumen.dms.pinned'
const read = () => {
  const stored = load<unknown>(KEY, [])
  return Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : []
}
export const useDmPins = create<{ ids: string[] }>(() => ({ ids: read() }))

// Changed in another tab: this one follows, so it never writes its old list back over it.
if (typeof window !== 'undefined')
  addEventListener('storage', (e) => {
    const key = baseKey(e.key)
    if (key === KEY || key === null) useDmPins.setState({ ids: read() })
  })

export const togglePin = (dmId: string) =>
  useDmPins.setState((s) => ({ ids: s.ids.includes(dmId) ? s.ids.filter((x) => x !== dmId) : [...s.ids, dmId] }))

export const movePin = (dmId: string, target: Target) => useDmPins.setState((s) => ({ ids: moveId(s.ids, dmId, target) }))

useDmPins.subscribe((s) => save(KEY, s.ids.length ? s.ids : null))
