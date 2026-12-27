// Discord Rich Presence (desktop app only): tells the main process what to show in Discord.
// The main process talks to the local Discord client and silently does nothing without one.
import { useEffect, useRef } from 'react'
import { usePrefs } from './prefs'
import { useVoice } from './voice'

interface Activity {
  details: string
  state: string
  start: number
}

type Bridge = { setDiscordActivity?: (p: { enabled: boolean; activity: Activity | null }) => void }
const bridge = () => (window as unknown as { lumenDesktop?: Bridge }).lumenDesktop?.setDiscordActivity

export const hasDiscordActivity = () => !!bridge()

const appStart = Date.now()

export function useDiscordActivity(active: boolean) {
  const enabled = usePrefs((s) => s.discordActivity) && active
  const { channelId, state } = useVoice()
  const inVoice = !!channelId && state === 'connected'
  const voiceStart = useRef(0)

  useEffect(() => {
    const set = bridge()
    if (!set) return
    if (inVoice) voiceStart.current = Date.now()
    const activity: Activity = inVoice
      ? { details: 'Im Sprachkanal', state: 'CousinSMP', start: voiceStart.current }
      : { details: 'Chattet auf Lumen', state: 'CousinSMP', start: appStart }
    set({ enabled, activity })
  }, [enabled, inVoice])

  useEffect(() => () => bridge()?.({ enabled: false, activity: null }), [])
}
