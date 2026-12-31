// Private nicknames for other people ("Freundes-Spitzname" in Discord): only you see them, on this device. Shown
// wherever a display name would be (DMs, friends, notifications …); a space nickname still wins inside its space.

import { create } from 'zustand'
import { load, save } from './storage'

const KEY = 'lumen.friendNicks'
export const MAX_FRIEND_NICK_LEN = 32

export const useFriendNicks = create<{ nicks: Record<string, string> }>(() => ({ nicks: load<Record<string, string>>(KEY, {}) }))

export const friendNickOf = (userId: string | undefined): string | undefined => (userId ? useFriendNicks.getState().nicks[userId] : undefined)

/** Sets, or with blank text removes, the private nickname for `userId`. */
export function setFriendNick(userId: string, nick: string) {
  const clean = [...nick.split(/\s+/).filter(Boolean).join(' ')].slice(0, MAX_FRIEND_NICK_LEN).join('')
  const nicks = { ...useFriendNicks.getState().nicks }
  if (clean) nicks[userId] = clean
  else delete nicks[userId]
  useFriendNicks.setState({ nicks })
  save(KEY, Object.keys(nicks).length ? nicks : null)
}
