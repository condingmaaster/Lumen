import { LoaderCircle, Phone, PhoneCall, PhoneOff, Video } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useStore, voiceIn } from '../../lib/store'
import { getVoiceState, sendVoice, useVoice, voiceActions } from '../../lib/voice'

/** Phone + video buttons for a DM header; shows "Beitreten" while a call is running there. */
export function CallButton({ channelId }: { channelId: string }) {
  const v = useVoice()
  const call = useStore((s) => s.calls[channelId])
  const inCall = useStore(useShallow((s) => voiceIn(s, channelId).map((x) => x.user_id)))
  const here = v.channelId === channelId && (v.state === 'connected' || v.state === 'connecting')
  const active = !!call || inCall.length > 0

  const start = async (video: boolean) => {
    await v.join(channelId)
    const s = getVoiceState()
    if (s.channelId !== channelId || s.state !== 'connected') return
    // Only ring if nobody else is in the call yet (otherwise we just joined it).
    const others = voiceIn(useStore.getState(), channelId).filter((x) => x.user_id !== useStore.getState().me?.id)
    if (others.length === 0) sendVoice({ op: 'call_ring', channel_id: channelId })
    if (video && !s.video) await voiceActions.toggleVideo()
  }

  const iconBtn =
    'grid h-8 w-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-50'

  if (here) {
    return (
      <div className="flex items-center gap-1">
        {v.state === 'connecting' && <LoaderCircle size={16} className="animate-spin text-muted" />}
        <button
          type="button"
          onClick={v.leave}
          title="Auflegen"
          aria-label="Auflegen"
          className="grid h-8 w-8 place-items-center rounded-lg text-danger transition-colors hover:bg-danger/15"
        >
          <PhoneOff size={18} />
        </button>
      </div>
    )
  }

  if (active) {
    return (
      <button
        type="button"
        onClick={() => void start(false)}
        title="Dem Anruf beitreten"
        className="flex h-8 items-center gap-1.5 rounded-lg bg-success px-3 text-sm font-semibold text-white shadow-sm transition-all hover:brightness-110 active:scale-95"
      >
        <PhoneCall size={15} /> Beitreten
      </button>
    )
  }

  return (
    <div className="flex items-center gap-0.5">
      <button type="button" onClick={() => void start(false)} title="Sprachanruf starten" aria-label="Sprachanruf starten" className={iconBtn}>
        <Phone size={18} />
      </button>
      <button type="button" onClick={() => void start(true)} title="Videoanruf starten" aria-label="Videoanruf starten" className={iconBtn}>
        <Video size={19} />
      </button>
    </div>
  )
}
