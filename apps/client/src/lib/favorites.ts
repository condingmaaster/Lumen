// Favourite channels: a local, per-device list (not shared with anyone). Persisted in localStorage.

import { create } from 'zustand'
import { load, save } from './storage'

export const useFavorites = create<{ ids: string[] }>(() => ({ ids: load<string[]>('lumen.favorites', []) }))

export const toggleFavorite = (channelId: string) =>
  useFavorites.setState((s) => ({ ids: s.ids.includes(channelId) ? s.ids.filter((x) => x !== channelId) : [...s.ids, channelId] }))

useFavorites.subscribe((s) => save('lumen.favorites', s.ids))
