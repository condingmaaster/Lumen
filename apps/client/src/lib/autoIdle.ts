// "Abwesend" by itself after ten minutes without input, as in Discord, and back to "Online" with the next move.
// Only while "Online" is chosen, and never during a voice call. The desktop app asks the system instead, so
// playing Minecraft in another window still counts as being there.
// The server keeps one status per person (the last one sent), so a browser tab in the background stays out of it:
// it can't tell whether I'm busy on another device, and its "Abwesend" would win over that one's "Online".

import { setAutoIdle } from './actions'
import { getVoiceState } from './voice'

const IDLE_MS = 10 * 60_000

export function startAutoIdle() {
  let last = Date.now()
  const active = () => {
    last = Date.now()
    setAutoIdle(false)
  }
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) addEventListener(ev, active, { capture: true, passive: true })
  const desktop = (window as unknown as { lumenDesktop?: { systemIdle?: () => Promise<number> } }).lumenDesktop
  // Some Linux sessions (Wayland) can't tell and always answer 0: the system's answer counts once it was above 0.
  let systemWorks = false
  setInterval(async () => {
    let idle = Date.now() - last
    if (desktop?.systemIdle)
      try {
        const sys = (await desktop.systemIdle()) * 1000
        if (sys > 0) systemWorks = true
        if (systemWorks) idle = sys
      } catch {
        /* older desktop app: the page's own clock */
      }
    else if (document.hidden) return
    setAutoIdle(idle >= IDLE_MS && getVoiceState().channelId === null)
  }, 30_000)
}
