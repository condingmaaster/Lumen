// Local user preferences (notifications, sounds, own presence). Persisted in localStorage.
// `lumen.sounds` is also read by the voice agent's sound module (boolean JSON, default true).

import { create } from 'zustand'
import type { OwnStatus } from './protocol'
import { load, save } from './storage'

interface PrefsState {
  desktopNotifications: boolean
  sounds: boolean
  mentionsOnly: boolean
  status: OwnStatus
  customStatus: string | null
  /** When the custom status clears itself (unix ms; this device keeps the clock), or null for never. */
  customStatusUntil: number | null
  /** Desktop app: show "Lumen" as activity in Discord (Rich Presence). */
  discordActivity: boolean
  set: (p: Partial<Omit<PrefsState, 'set'>>) => void
}

export const usePrefs = create<PrefsState>((set) => ({
  desktopNotifications: load('lumen.notify.desktop', true),
  sounds: load('lumen.sounds', true),
  mentionsOnly: load('lumen.notify.mentionsOnly', false),
  status: load<OwnStatus>('lumen.presence.status', 'online'),
  customStatus: load<string | null>('lumen.presence.custom', null),
  customStatusUntil: ((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null))(load<unknown>('lumen.presence.customUntil', null)),
  discordActivity: load('lumen.discord.activity', true),
  set: (p) => set(p),
}))

usePrefs.subscribe((s) => {
  save('lumen.notify.desktop', s.desktopNotifications)
  save('lumen.sounds', s.sounds)
  save('lumen.notify.mentionsOnly', s.mentionsOnly)
  save('lumen.presence.status', s.status)
  save('lumen.presence.custom', s.customStatus)
  save('lumen.presence.customUntil', s.customStatusUntil)
  save('lumen.discord.activity', s.discordActivity)
})
