// Local user preferences (notifications, sounds, own presence). Persisted in localStorage.
// `lumen.sounds` is also read by the voice agent's sound module (boolean JSON, default true).

import { create } from 'zustand'
import type { OwnStatus } from './protocol'
import { baseKey, load, save } from './storage'

interface PrefsState {
  desktopNotifications: boolean
  sounds: boolean
  mentionsOnly: boolean
  status: OwnStatus
  customStatus: string | null
  /** When the custom status clears itself (unix ms; this device keeps the clock), or null for never. */
  customStatusUntil: number | null
  /** When "Abwesend", "Nicht stören" or "Unsichtbar" goes back to "Online" by itself (unix ms), or null for never. */
  statusUntil: number | null
  /** Desktop app: show "Lumen" as activity in Discord (Rich Presence). */
  discordActivity: boolean
  /** Quiet hours: every day from `quietFrom` to `quietTo` ("HH:MM", may wrap past midnight) this device stays as quiet as "Nicht stören". */
  quiet: boolean
  /** Desktop notifications name the sender only, not the text (screen sharing, streaming). */
  hidePreview: boolean
  /** Desktop app: unread count on the app icon in the taskbar / dock (Discord's "Symbol für ungelesene Nachrichten"). */
  taskbarBadge: boolean
  /** Desktop app: the taskbar entry blinks when a notification comes in while Lumen is in the background. */
  flashTaskbar: boolean
  quietFrom: string
  quietTo: string
  set: (p: Partial<Omit<PrefsState, 'set'>>) => void
}

const minutes = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm)
  // "99:99" is no time of day.
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null
}

// Valid JSON of the wrong type (hand-edited or from an old version) falls back to the default.
const bool = (key: string, d: boolean) => ((v) => (typeof v === 'boolean' ? v : d))(load<unknown>(key, d))
const STATUSES: OwnStatus[] = ['online', 'idle', 'dnd', 'invisible']
const hhmm = (key: string, d: string) => ((v) => (typeof v === 'string' && minutes(v) !== null ? v : d))(load<unknown>(key, d))

const read = (): Omit<PrefsState, 'set'> => ({
  desktopNotifications: bool('lumen.notify.desktop', true),
  sounds: bool('lumen.sounds', true),
  mentionsOnly: bool('lumen.notify.mentionsOnly', false),
  status: ((v) => (STATUSES.includes(v as OwnStatus) ? (v as OwnStatus) : 'online'))(load<unknown>('lumen.presence.status', 'online')),
  customStatus: ((v) => (typeof v === 'string' ? v : null))(load<unknown>('lumen.presence.custom', null)),
  customStatusUntil: ((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null))(load<unknown>('lumen.presence.customUntil', null)),
  statusUntil: ((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null))(load<unknown>('lumen.presence.statusUntil', null)),
  discordActivity: bool('lumen.discord.activity', true),
  quiet: bool('lumen.notify.quiet', false),
  hidePreview: bool('lumen.notify.hidePreview', false),
  taskbarBadge: bool('lumen.notify.taskbarBadge', true),
  flashTaskbar: bool('lumen.notify.flashTaskbar', true),
  quietFrom: hhmm('lumen.notify.quietFrom', '22:00'),
  quietTo: hhmm('lumen.notify.quietTo', '07:00'),
})

export const usePrefs = create<PrefsState>((set) => ({ ...read(), set: (p) => set(p) }))

// Changed in another tab: this one follows (it saves every setting on each change, so it would
// otherwise write its old values back over the other tab's).
const OURS = /^lumen\.(notify\.|presence\.|sounds$|discord\.activity$)/
if (typeof window !== 'undefined')
  addEventListener('storage', (e) => {
    const key = baseKey(e.key)
    if (key === null || OURS.test(key)) usePrefs.setState(read())
  })

usePrefs.subscribe((s) => {
  save('lumen.notify.desktop', s.desktopNotifications)
  save('lumen.sounds', s.sounds)
  save('lumen.notify.mentionsOnly', s.mentionsOnly)
  save('lumen.presence.status', s.status)
  save('lumen.presence.custom', s.customStatus)
  save('lumen.presence.customUntil', s.customStatusUntil)
  save('lumen.presence.statusUntil', s.statusUntil)
  save('lumen.discord.activity', s.discordActivity)
  save('lumen.notify.quiet', s.quiet)
  save('lumen.notify.hidePreview', s.hidePreview)
  save('lumen.notify.taskbarBadge', s.taskbarBadge)
  save('lumen.notify.flashTaskbar', s.flashTaskbar)
  save('lumen.notify.quietFrom', s.quietFrom)
  save('lumen.notify.quietTo', s.quietTo)
})


/** Whether the quiet hours are on right now. */
export function inQuietHours(now = new Date()): boolean {
  const { quiet, quietFrom, quietTo } = usePrefs.getState()
  const from = minutes(quietFrom)
  const to = minutes(quietTo)
  if (!quiet || from === null || to === null || from === to) return false
  const t = now.getHours() * 60 + now.getMinutes()
  return from < to ? t >= from && t < to : t >= from || t < to
}

/** No message sounds or desktop notifications now: "Nicht stören" or the quiet hours. */
export const keepQuiet = () => usePrefs.getState().status === 'dnd' || inQuietHours()
