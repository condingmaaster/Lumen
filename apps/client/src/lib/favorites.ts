// Favourite channels: a local, per-device list (not shared with anyone). Persisted in localStorage.

import { create } from 'zustand'
import { load, onOtherTab, save } from './storage'

const read = () => ((v) => ({ ids: Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [] }))(load<unknown>('lumen.favorites', []))
export const useFavorites = create<{ ids: string[] }>(read)
onOtherTab('lumen.favorites', () => useFavorites.setState(read()))

export const toggleFavorite = (channelId: string) =>
  useFavorites.setState((s) => ({ ids: s.ids.includes(channelId) ? s.ids.filter((x) => x !== channelId) : [...s.ids, channelId] }))

useFavorites.subscribe((s) => save('lumen.favorites', s.ids))
