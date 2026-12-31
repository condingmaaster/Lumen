// Muted channels: a local, per-device list (not shared with anyone). Persisted in localStorage.
// Muted channels show no unread badge and stay out of the activity bell, Alt+U and notifications.
// A mute can run out ("für 1 Stunde"): then the channel has an end time in `until` and comes back by itself.

import { create } from 'zustand'
import { baseKey, load, save } from './storage'

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [])
const levels = (v: unknown, ok: readonly NotifyLevel[]): Record<string, NotifyLevel> =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, l]) => ok.includes(l))) : {}

const cleanUntil = (v: unknown): Record<string, number> =>
  v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, at]) => typeof at === 'number' && Number.isFinite(at))) : {}

export const useMuted = create<{ ids: string[]; until: Record<string, number> }>(() => ({
  ids: strings(load<unknown>('lumen.muted', [])),
  until: cleanUntil(load<unknown>('lumen.mutedUntil', {})),
}))

// The end time counts as well: the timer that lifts it can run late after the computer slept.
export const isMuted = (channelId: string) => {
  const { ids, until } = useMuted.getState()
  return ids.includes(channelId) && !(until[channelId] <= Date.now())
}

const without = <T>(o: Record<string, T>, key: string): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key))

/** Mutes for `ms` milliseconds, or until unmuted when null. */
export const muteFor = (channelId: string, ms: number | null) =>
  useMuted.setState((s) => ({
    ids: s.ids.includes(channelId) ? s.ids : [...s.ids, channelId],
    until: ms === null ? without(s.until, channelId) : { ...s.until, [channelId]: Date.now() + ms },
  }))

export const unmute = (channelId: string) => useMuted.setState((s) => ({ ids: s.ids.filter((x) => x !== channelId), until: without(s.until, channelId) }))

export const toggleMuted = (channelId: string) => (isMuted(channelId) ? unmute(channelId) : muteFor(channelId, null))

// Mutes that ran out are lifted, also while the app stays open (one timer for the next end time).
let timer: ReturnType<typeof setTimeout> | undefined
function expire() {
  const now = Date.now()
  const { ids, until } = useMuted.getState()
  const done = Object.entries(until).filter(([, at]) => at <= now).map(([id]) => id)
  if (done.length) useMuted.setState({ ids: ids.filter((x) => !done.includes(x)), until: Object.fromEntries(Object.entries(until).filter(([id]) => !done.includes(id))) })
  clearTimeout(timer)
  const next = Object.values(useMuted.getState().until).reduce((a, b) => Math.min(a, b), Infinity)
  // setTimeout holds at most ~24.8 days; a longer mute is checked again then.
  if (Number.isFinite(next)) timer = setTimeout(expire, Math.min(Math.max(next - Date.now(), 1000), 2 ** 31 - 1))
}

// Back from sleep: lift what ran out meanwhile at once.
if (typeof window !== 'undefined') addEventListener('focus', expire)

useMuted.subscribe((s, prev) => {
  save('lumen.muted', s.ids)
  save('lumen.mutedUntil', s.until)
  if (s.until !== prev.until) expire()
})
expire()

// "Stummgeschaltete Kanäle verbergen" (server menu): per server, on this device. The open channel stays.
export const useHideMuted = create<{ spaces: string[] }>(() => ({ spaces: strings(load<unknown>('lumen.hideMuted', [])) }))
export const toggleHideMuted = (spaceId: string) =>
  useHideMuted.setState((s) => ({ spaces: s.spaces.includes(spaceId) ? s.spaces.filter((x) => x !== spaceId) : [...s.spaces, spaceId] }))
useHideMuted.subscribe((s) => save('lumen.hideMuted', s.spaces))

// Server notifications as in Discord: "Alle Nachrichten", "Nur @Erwähnungen" (the default, not stored) or "Nichts".
// Per server, on this device.
export type NotifyLevel = 'all' | 'mentions' | 'none'
export const useNotifyLevel = create<{ spaces: Record<string, NotifyLevel> }>(() => ({ spaces: levels(load<unknown>('lumen.notifyLevel', {}), ['all', 'none']) }))
export const notifyLevel = (spaceId: string): NotifyLevel => useNotifyLevel.getState().spaces[spaceId] ?? 'mentions'
export const setNotifyLevel = (spaceId: string, level: NotifyLevel) =>
  useNotifyLevel.setState((s) => ({ spaces: level === 'mentions' ? without(s.spaces, spaceId) : { ...s.spaces, [spaceId]: level } }))
useNotifyLevel.subscribe((s) => save('lumen.notifyLevel', s.spaces))

// A channel can override its server's setting ("Server-Standard" when not stored); threads follow their channel.
export const useChannelNotify = create<{ ids: Record<string, NotifyLevel> }>(() => ({ ids: levels(load<unknown>('lumen.notifyLevel.channels', {}), ['all', 'mentions', 'none']) }))
export const channelNotifyLevel = (channelId: string): NotifyLevel | undefined => useChannelNotify.getState().ids[channelId]
/** null goes back to the server's setting. */
export const setChannelNotifyLevel = (channelId: string, level: NotifyLevel | null) =>
  useChannelNotify.setState((s) => ({ ids: level === null ? without(s.ids, channelId) : { ...s.ids, [channelId]: level } }))
useChannelNotify.subscribe((s) => save('lumen.notifyLevel.channels', s.ids))

// "Kanäle durchsuchen" as in Discord: channels left out of this device's sidebar. The open channel stays.
export const useHiddenChannels = create<{ ids: string[] }>(() => ({ ids: strings(load<unknown>('lumen.hiddenChannels', [])) }))
export const setChannelHidden = (id: string, hidden: boolean) =>
  useHiddenChannels.setState((s) => ({ ids: hidden ? (s.ids.includes(id) ? s.ids : [...s.ids, id]) : s.ids.filter((x) => x !== id) }))
useHiddenChannels.subscribe((s) => save('lumen.hiddenChannels', s.ids.length ? s.ids : null))

// Changed in another tab: this one follows, so it never writes its old lists back over them.
if (typeof window !== 'undefined')
  addEventListener('storage', (e) => {
    const k = baseKey(e.key)
    if (k === null || k === 'lumen.muted' || k === 'lumen.mutedUntil')
      useMuted.setState({ ids: strings(load<unknown>('lumen.muted', [])), until: cleanUntil(load<unknown>('lumen.mutedUntil', {})) })
    if (k === null || k === 'lumen.hideMuted') useHideMuted.setState({ spaces: strings(load<unknown>('lumen.hideMuted', [])) })
    if (k === null || k === 'lumen.notifyLevel') useNotifyLevel.setState({ spaces: levels(load<unknown>('lumen.notifyLevel', {}), ['all', 'none']) })
    if (k === null || k === 'lumen.notifyLevel.channels') useChannelNotify.setState({ ids: levels(load<unknown>('lumen.notifyLevel.channels', {}), ['all', 'mentions', 'none']) })
    if (k === null || k === 'lumen.hiddenChannels') useHiddenChannels.setState({ ids: strings(load<unknown>('lumen.hiddenChannels', [])) })
  })
