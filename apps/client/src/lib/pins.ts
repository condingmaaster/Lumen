// Pinned messages ("Anheften"), kept on the server for the whole channel (max 50, newest pin first).
// The list of the open channel lives in the store (`pins`); it is fetched when the channel is shown and
// again after every reconnect, and live frames keep it current in between.

import { create } from 'zustand'
import { isDemoMode, rest } from './connection'
import type { Message } from './protocol'
import { useStore } from './store'

export const MAX_PINS = 50

/** Ids being fetched, so a re-render doesn't ask twice. */
const loading = new Set<string>()

/** Fetches a channel's pins (demo mode: the pinned messages on this device). */
export async function loadPins(channelId: string) {
  if (loading.has(channelId)) return
  loading.add(channelId)
  try {
    const list = isDemoMode()
      ? (useStore.getState().messages[channelId] ?? []).filter((m) => m.pinned).reverse()
      : await rest<Message[]>('GET', `/channels/${channelId}/pins`)
    useStore.getState().setPins(channelId, list)
  } finally {
    loading.delete(channelId)
  }
}

/**
 * Who may pin or unpin a message: in DMs and groups everyone, in space channels whoever may also delete
 * it (the author or the space owner; same rule as the gateway).
 */
export function canPin(m: Message): boolean {
  const s = useStore.getState()
  if (s.dms[m.channel_id]) return true
  if (m.author.id === s.me?.id) return true
  const thread = s.threads[m.channel_id]
  return s.spaces.some((sp) => sp.owner_id === s.me?.id && (thread ? sp.id === thread.space_id : sp.categories.some((c) => c.channels.some((ch) => ch.id === m.channel_id))))
}

/** `n` counts my own pins and unpins, so the header button can answer each one; it is not stored. */
export const usePinPulse = create<{ n: number; channelId: string | null; pinned: boolean }>(() => ({ n: 0, channelId: null, pinned: false }))

export const pulsePin = (channelId: string, pinned: boolean) => usePinPulse.setState((s) => ({ n: s.n + 1, channelId, pinned }))
