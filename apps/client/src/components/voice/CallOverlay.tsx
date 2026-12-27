import { Phone, PhoneOff, Video } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Avatar } from '../Avatar'
import type { Call } from '../../lib/protocol'
import { displayName } from '../../lib/protocol'
import { playSound, startLoop } from '../../lib/sounds'
import { useStore } from '../../lib/store'
import { sendVoice, useVoice, voiceActions } from '../../lib/voice'
import { ScreenPicker } from './ScreenPicker'
import { RoundButton, useChannelLabel } from './shared'

function PulsingAvatar({ userId, size = 96 }: { userId: string; size?: number }) {
  const user = useStore((s) => s.users[userId])
  const name = user ? displayName(user) : '?'
  return (
    <div className="relative grid place-items-center" style={{ width: size + 64, height: size + 64 }}>
      <span className="absolute inset-6 animate-ping rounded-full bg-success/25 [animation-duration:1.8s]" />
      <span className="absolute inset-3 animate-ping rounded-full bg-success/15 [animation-delay:0.5s] [animation-duration:1.8s]" />
      <div className="relative rounded-full shadow-[0_0_0_4px_var(--lm-success)]">
        <Avatar name={name} src={user?.avatar_url} size={size} />
      </div>
    </div>
  )
}

function IncomingCall({ call }: { call: Call }) {
  const caller = useStore((s) => s.users[call.started_by])
  const dm = useStore((s) => s.dms[call.channel_id])
  const label = useChannelLabel(call.channel_id)
  const v = useVoice()

  useEffect(() => startLoop('ringIncoming'), [call.channel_id])

  const accept = async (withVideo: boolean) => {
    await v.join(call.channel_id)
    if (withVideo) await voiceActions.toggleVideo()
  }
  const decline = () => sendVoice({ op: 'call_decline', channel_id: call.channel_id })

  const callerName = caller ? displayName(caller) : 'Jemand'
  const group = dm?.kind === 'group_dm'

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/55 p-4 animate-in" role="dialog" aria-label="Eingehender Anruf">
      <div className="glass flex w-full max-w-xs flex-col items-center rounded-card border border-line bg-elevated px-6 pb-6 pt-4 text-center shadow-2xl">
        <PulsingAvatar userId={call.started_by} />
        <div className="font-display text-xl font-bold">{callerName}</div>
        <div className="mt-1 text-sm text-muted">
          {group ? (
            <>
              ruft in <span className="font-medium text-fg">{label?.name}</span> an…
            </>
          ) : (
            'ruft dich an…'
          )}
        </div>
        {v.state === 'connected' && v.channelId !== call.channel_id && (
          <div className="mt-2 text-xs text-faint">Annehmen beendet deine aktuelle Sprachverbindung.</div>
        )}
        <div className="mt-6 flex items-center gap-5">
          <div className="flex flex-col items-center gap-1.5">
            <RoundButton size="lg" danger onClick={decline} title="Ablehnen">
              <PhoneOff size={22} />
            </RoundButton>
            <span className="text-xs text-muted">Ablehnen</span>
          </div>
          <div className="flex flex-col items-center gap-1.5">
            <RoundButton size="lg" onClick={() => void accept(true)} title="Mit Video annehmen">
              <Video size={22} />
            </RoundButton>
            <span className="text-xs text-muted">Video</span>
          </div>
          <div className="flex flex-col items-center gap-1.5">
            <RoundButton size="lg" success onClick={() => void accept(false)} title="Annehmen">
              <Phone size={22} />
            </RoundButton>
            <span className="text-xs text-muted">Annehmen</span>
          </div>
        </div>
      </div>
    </div>
  )
}

function OutgoingCall({ call }: { call: Call }) {
  const users = useStore((s) => s.users)
  const v = useVoice()
  const label = useChannelLabel(call.channel_id)

  useEffect(() => startLoop('ringOutgoing'), [call.channel_id])

  const first = call.ringing[0]
  const names = call.ringing.map((id) => (users[id] ? displayName(users[id]) : '…'))
  return (
    <div className="pointer-events-none fixed inset-x-0 top-4 z-[55] flex justify-center px-4">
      <div className="glass pointer-events-auto flex items-center gap-3 rounded-full border border-line bg-elevated py-2 pl-2 pr-2 shadow-2xl animate-in">
        <div className="relative">
          <span className="absolute inset-0 animate-ping rounded-full bg-success/30 [animation-duration:1.6s]" />
          <div className="relative">
            <Avatar name={names[0] ?? '?'} src={first ? users[first]?.avatar_url : null} size={36} />
          </div>
        </div>
        <div className="min-w-0 leading-tight">
          <div className="max-w-56 truncate text-sm font-semibold">{label?.kind === 'group_dm' ? label.name : names.join(', ')}</div>
          <div className="text-xs text-muted">Klingelt…</div>
        </div>
        <button
          type="button"
          onClick={v.leave}
          title="Anruf abbrechen"
          className="ml-2 grid h-9 w-9 place-items-center rounded-full bg-danger text-white transition-all hover:brightness-110 active:scale-95"
        >
          <PhoneOff size={17} />
        </button>
      </div>
    </div>
  )
}

/** Global: incoming-call modal, outgoing ringing pill, call sounds and the screen-share picker. Mount once. */
export function CallOverlay() {
  const me = useStore((s) => s.me?.id)
  const calls = useStore((s) => s.calls)
  const dms = useStore((s) => s.dms)
  const v = useVoice()

  // Call-ended sound for calls I was part of.
  const prev = useRef<Record<string, Call>>(calls)
  const joinedCalls = useRef(new Set<string>())
  useEffect(() => {
    if (v.state === 'connected' && v.channelId && calls[v.channelId]) joinedCalls.current.add(v.channelId)
  }, [v.state, v.channelId, calls])
  useEffect(() => {
    const before = prev.current
    prev.current = calls
    for (const id of Object.keys(before)) {
      if (calls[id]) continue
      const wasMine = joinedCalls.current.has(id) || before[id].started_by === me
      joinedCalls.current.delete(id)
      if (wasMine) playSound('callEnd')
    }
  }, [calls, me])

  if (!me) return <ScreenPicker />
  const list = Object.values(calls)
  const incoming = list.find(
    (c) => dms[c.channel_id] && c.ringing.includes(me) && !(v.channelId === c.channel_id && v.state !== 'idle' && v.state !== 'error'),
  )
  const outgoing = list.find(
    (c) =>
      c.started_by === me &&
      c.ringing.length > 0 &&
      v.channelId === c.channel_id &&
      (v.state === 'connected' || v.state === 'connecting'),
  )

  return (
    <>
      <ScreenPicker />
      {incoming && <IncomingCall key={incoming.channel_id} call={incoming} />}
      {!incoming && outgoing && <OutgoingCall key={outgoing.channel_id} call={outgoing} />}
    </>
  )
}
