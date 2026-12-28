// Muted channels: a local, per-device list (not shared with anyone). Persisted in localStorage.
// Muted channels show no unread badge and stay out of the activity bell, Alt+U and notifications.

import { create } from 'zustand'
import { load, save } from './storage'

export const useMuted = create<{ ids: string[] }>(() => ({ ids: load<string[]>('lumen.muted', []) }))

export const isMuted = (channelId: string) => useMuted.getState().ids.includes(channelId)

export const toggleMuted = (channelId: string) =>
  useMuted.setState((s) => ({ ids: s.ids.includes(channelId) ? s.ids.filter((x) => x !== channelId) : [...s.ids, channelId] }))

useMuted.subscribe((s) => save('lumen.muted', s.ids))
