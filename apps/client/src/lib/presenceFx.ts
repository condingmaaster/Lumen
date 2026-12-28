// Presence effects (Effekte-Plan A7): who comes online gets a one-time ring pulse at the avatar. Only
// real changes count: READY (applied while the connection is not "online" yet) and the first moments
// after it fill the list without a pulse. Rows remount when they move from "Offline" to "Online", so
// the moment is kept per user and a freshly mounted avatar picks it up.

import { EASE, play } from './anim'
import { useStore } from './store'

const cameOnline = new Map<string, number>()
const listeners = new Map<string, Set<() => void>>()
let quietUntil = 0

useStore.subscribe((s, prev) => {
  if (s.conn === 'online' && prev.conn !== 'online') quietUntil = performance.now() + 800
  if (s.presences === prev.presences || s.conn !== 'online' || performance.now() < quietUntil) return
  for (const [id, p] of Object.entries(s.presences)) {
    const before = prev.presences[id]
    if (p === before || p.status === 'offline' || (before && before.status !== 'offline')) continue
    cameOnline.set(id, performance.now())
    listeners.get(id)?.forEach((cb) => cb())
  }
})

/** Calls `cb` whenever this user comes online; also right away if that just happened (remounted row). */
export function onCameOnline(id: string, cb: () => void) {
  const at = cameOnline.get(id)
  if (at !== undefined && performance.now() - at < 700) cb()
  let set = listeners.get(id)
  if (!set) listeners.set(id, (set = new Set()))
  set.add(cb)
  return () => {
    set.delete(cb)
    if (!set.size) listeners.delete(id)
  }
}

/** A ring that leaves the avatar once, in the online colour. */
export function ringPulse(face: Element | null | undefined) {
  play(
    face,
    [
      { boxShadow: '0 0 0 0 var(--lm-success)', transform: 'scale(1)' },
      { boxShadow: '0 0 0 4px var(--lm-success)', transform: 'scale(1.06)', offset: 0.25 },
      { boxShadow: '0 0 0 12px transparent', transform: 'scale(1)' },
    ],
    { duration: 760, easing: EASE.out, key: 'pulse' },
  )
}
