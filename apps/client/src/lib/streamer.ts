// Streamer-Modus (as in Discord): while streaming or sharing the screen, Lumen hides what viewers
// shouldn't see and stays quiet. Each part can be switched off on its own. Local to this device.

import { create } from 'zustand'
import { load, onOtherTab, save } from './storage'

type Part = 'personal' | 'invites' | 'sounds' | 'notifications'

export interface StreamerState {
  on: boolean
  /** Switch on by itself while this device shares its screen in a call. */
  auto: boolean
  /** E-mail address and other account details stay masked. */
  personal: boolean
  /** Invite links are never shown as text (copying still works). */
  invites: boolean
  /** No app sounds (messages, joins, rings). */
  sounds: boolean
  /** No desktop notifications. */
  notifications: boolean
  /** This device is sharing its screen right now (set by lib/voice.ts, not stored). */
  sharing: boolean
  /** Switched off by hand during this share, so the automatic one waits for the next share (not stored). */
  snoozed: boolean
}

const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)

// What is stored; `sharing` and `snoozed` belong to this tab only.
function read() {
  const v = load<unknown>('lumen.streamer', {})
  const stored: Partial<StreamerState> = v && typeof v === 'object' ? v : {}
  return {
    on: bool(stored.on, false),
    auto: bool(stored.auto, true),
    personal: bool(stored.personal, true),
    invites: bool(stored.invites, true),
    sounds: bool(stored.sounds, false),
    notifications: bool(stored.notifications, true),
  }
}

export const useStreamer = create<StreamerState>(() => ({ ...read(), sharing: false, snoozed: false }))
onOtherTab('lumen.streamer', () => useStreamer.setState(read()))

useStreamer.subscribe(({ on, auto, personal, invites, sounds, notifications }) => save('lumen.streamer', { on, auto, personal, invites, sounds, notifications }))

export const setStreamer = (patch: Partial<Omit<StreamerState, 'sharing' | 'snoozed'>>) => useStreamer.setState(patch)
export const setStreamerSharing = (sharing: boolean) => {
  if (useStreamer.getState().sharing !== sharing) useStreamer.setState({ sharing, snoozed: false })
}

/** Whether the streamer mode is in effect: switched on, or automatically while sharing. */
const active = (s: StreamerState) => s.on || (s.auto && s.sharing && !s.snoozed)
export const useStreamerActive = () => useStreamer(active)

/** Switches the mode off when it is in effect (also the automatic one), else on. */
export const toggleStreamer = () => {
  const s = useStreamer.getState()
  if (active(s)) useStreamer.setState({ on: false, snoozed: s.sharing })
  else useStreamer.setState({ on: true, snoozed: false })
}

/** Whether the streamer mode hides or mutes this part right now. */
export const streamerHides = (part: Part) => {
  const s = useStreamer.getState()
  return active(s) && s[part]
}

/** Hook form of streamerHides, for what a component shows. */
export const useStreamerHides = (part: Part) => useStreamer((s) => active(s) && s[part])
