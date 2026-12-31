// Private nicknames for other people ("Freundes-Spitzname" in Discord): only you see them, on this device. Shown
// wherever a display name would be (DMs, friends, notifications …); a space nickname still wins inside its space.

import { create } from 'zustand'
import { baseKey, load, save } from './storage'
import { useStore } from './store'

const KEY = 'lumen.friendNicks'
export const MAX_FRIEND_NICK_LEN = 32

// Valid JSON of the wrong shape (hand-edited or from an old version): only the string entries count.
const nicksOr = (v: unknown): Record<string, string> =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string' && x.trim())) : {}

export const useFriendNicks = create<{ nicks: Record<string, string> }>(() => ({ nicks: nicksOr(load<unknown>(KEY, {})) }))

// Changed in another tab: this one follows, so it never writes its old list back over it.
if (typeof window !== 'undefined')
  addEventListener('storage', (e) => {
    const key = baseKey(e.key)
    if (key === KEY || key === null) useFriendNicks.setState({ nicks: nicksOr(load<unknown>(KEY, {})) })
  })

// Never on your own name (another account may have set one for you on this device). The store is read only
// when called, so the import cycle store → protocol → here stays harmless.
export const friendNickOf = (userId: string | undefined): string | undefined => {
  const meId = useStore.getState().me?.id
  // Before login is known, nobody's: it could be your own id.
  return userId && meId && userId !== meId ? useFriendNicks.getState().nicks[userId] : undefined
}

/** Sets, or with blank text removes, the private nickname for `userId`. */
export function setFriendNick(userId: string, nick: string) {
  const clean = [...nick.split(/\s+/).filter(Boolean).join(' ')].slice(0, MAX_FRIEND_NICK_LEN).join('')
  const nicks = { ...useFriendNicks.getState().nicks }
  if (clean) nicks[userId] = clean
  else delete nicks[userId]
  useFriendNicks.setState({ nicks })
  save(KEY, Object.keys(nicks).length ? nicks : null)
}
