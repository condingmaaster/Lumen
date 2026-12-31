// Ignored people ("Ignorieren", as in Discord): a softer block, only on this device and unseen by them.
// Their messages fold into a bar like blocked ones, they don't notify and their typing doesn't show;
// friendship, DMs and everything on the server stay as they are.

import { create } from 'zustand'
import { baseKey, load, save } from './storage'

const KEY = 'lumen.ignored'
const read = () => {
  const stored = load<unknown>(KEY, [])
  return Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : []
}

export const useIgnored = create<{ ids: string[] }>(() => ({ ids: read() }))

// Changed in another tab: this one follows, so it never writes its old list back over it.
if (typeof window !== 'undefined')
  addEventListener('storage', (e) => {
    const key = baseKey(e.key)
    if (key === KEY || key === null) useIgnored.setState({ ids: read() })
  })

export const isIgnored = (userId: string) => useIgnored.getState().ids.includes(userId)

export function setIgnored(userId: string, on: boolean) {
  const { ids } = useIgnored.getState()
  if (ids.includes(userId) === on) return
  const next = on ? [...ids, userId] : ids.filter((x) => x !== userId)
  useIgnored.setState({ ids: next })
  save(KEY, next.length ? next : null)
}
