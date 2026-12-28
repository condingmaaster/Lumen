// Favourite channels: a local, per-device list (not shared with anyone). Persisted in localStorage.

import { create } from 'zustand'
import { load, save } from './storage'

const stored = load<unknown>('lumen.favorites', [])
export const useFavorites = create<{ ids: string[] }>(() => ({ ids: Array.isArray(stored) ? stored.filter((x) => typeof x === 'string') : [] }))

export const toggleFavorite = (channelId: string) =>
  useFavorites.setState((s) => ({ ids: s.ids.includes(channelId) ? s.ids.filter((x) => x !== channelId) : [...s.ids, channelId] }))

useFavorites.subscribe((s) => save('lumen.favorites', s.ids))
