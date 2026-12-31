// Ignored people ("Ignorieren", as in Discord): a softer block, only on this device and unseen by them.
// Their messages fold into a bar like blocked ones, they don't notify and their typing doesn't show;
// friendship, DMs and everything on the server stay as they are.

import { create } from 'zustand'
import { load, save } from './storage'

const stored = load<unknown>('lumen.ignored', [])

export const useIgnored = create<{ ids: string[] }>(() => ({
  ids: Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : [],
}))

export const isIgnored = (userId: string) => useIgnored.getState().ids.includes(userId)

export function setIgnored(userId: string, on: boolean) {
  const { ids } = useIgnored.getState()
  if (ids.includes(userId) === on) return
  const next = on ? [...ids, userId] : ids.filter((x) => x !== userId)
  useIgnored.setState({ ids: next })
  save('lumen.ignored', next.length ? next : null)
}
