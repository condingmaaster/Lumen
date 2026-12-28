import { Phone, PhoneIncoming, PhoneOff, Video } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Avatar } from '../Avatar'
import type { Call } from '../../lib/protocol'
import { displayName } from '../../lib/protocol'
import { playSound, startLoop } from '../../lib/sounds'
import { useStore } from '../../lib/store'
import { getVoiceState, sendVoice, useVoice, voiceActions } from '../../lib/voice'
import { ScreenPicker } from './ScreenPicker'
import { useChannelLabel } from './shared'
import { prefersReducedMotion, runFog } from './fog'
import { FloatFrame, Grip } from './CallWindow'
import type { WindowHandle } from './CallWindow'
import { endCallSession, startCallSession } from '../../lib/callWindow'
import { useIsMobile } from '../../lib/mobile'
import './call.css'

/**
 * Bumped by every accept or decline: an accept whose join finishes after the user declined, accepted
 * again or another ring came in must not switch the camera on.
 */
let answerSeq = 0
let answering = false

function IncomingCall({ call }: { call: Call }) {
  const caller = useStore((s) => s.users[call.started_by])
  const dm = useStore((s) => s.dms[call.channel_id])
  const label = useChannelLabel(call.channel_id)
  const v = useVoice()
  const mobile = useIsMobile()
  const fog = useRef<HTMLCanvasElement>(null)

  // The ring card and the call window after accepting share one window session (same spot).
  useEffect(() => {
    const id = call.channel_id
    startCallSession(id)
    return () => {
      const now = getVoiceState()
      if (now.channelId !== id || now.state === 'idle' || now.state === 'error') endCallSession()
    }
  }, [call.channel_id])

  const stopRing = useRef<() => void>(() => {})
  useEffect(() => {
    // A new ring invalidates any accept still waiting on its join.
    answerSeq++
    const stop = startLoop('ringIncoming')
    stopRing.current = stop
    return stop
  }, [call.channel_id])
  // The fog is part of the Nebula look only; other themes keep the plain card.
  useEffect(() => {
    if (!fog.current || document.documentElement.dataset.theme !== 'nebula') return
    return runFog(fog.current)
  }, [call.channel_id])

  const accept = async (withVideo: boolean) => {
    if (answering) return
    answering = true
    stopRing.current()
    const seq = ++answerSeq
    const id = call.channel_id
    try {
      await v.join(id)
    } finally {
      answering = false
    }
    const now = getVoiceState()
    if (seq !== answerSeq || now.channelId !== id || now.state !== 'connected') return
    if (withVideo && !now.video) await voiceActions.toggleVideo()
  }
  const decline = () => {
    answerSeq++
    sendVoice({ op: 'call_decline', channel_id: call.channel_id })
  }

  // Glint follows the mouse across the glass, like the design.
  const shine = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || prefersReducedMotion()) return
    const card = e.currentTarget.closest<HTMLElement>('.lm-call')
    const r = card?.getBoundingClientRect()
    if (!card || !r?.width || !r.height) return
    const x = Math.min(100, Math.max(0, (100 * (e.clientX - r.left)) / r.width))
    const y = Math.min(100, Math.max(0, (100 * (e.clientY - r.top)) / r.height))
    card.style.setProperty('--gx', `${Math.round(x)}%`)
    card.style.setProperty('--gy', `${Math.round(y)}%`)
  }
  const unshine = (e: React.PointerEvent<HTMLDivElement>) => {
    const card = e.currentTarget.closest<HTMLElement>('.lm-call')
    card?.style.removeProperty('--gx')
    card?.style.removeProperty('--gy')
  }

  const callerName = caller ? displayName(caller) : 'Jemand'
  const group = dm?.kind === 'group_dm'

  const label_ = `Eingehender Anruf von ${callerName}`
  const body = (h?: WindowHandle): ReactNode => (
    <>
        <div className="lm-call-horizon" />
        <canvas ref={fog} className="lm-call-fog" aria-hidden="true" />
        <div className={`lm-call-top ${h ? 'lm-win-handle' : ''}`} {...h?.handle}>
          <div className="lm-call-origin">
            {h ? <Grip /> : <PhoneIncoming />}
            <span>
              Lumen <span style={{ opacity: 0.58 }}>·</span> {group ? label?.name : (label?.context ?? 'Anruf')}
            </span>
          </div>
          {h?.sizeButton}
        </div>
        <div className="lm-call-calling">
          <div className="lm-call-caller">
            {[0, 0.82, 1.64].map((delay) => (
              <span key={delay} className="lm-call-ring" style={{ '--delay': `${delay}s` } as React.CSSProperties} />
            ))}
            <div className="lm-call-av">
              <Avatar name={callerName} src={caller?.avatar_url} size={104} />
            </div>
          </div>
          <div className="lm-call-text">
            <h2 className="lm-call-name">{callerName}</h2>
            <div className="lm-call-cap">{group ? <>ruft in {label?.name} an…</> : 'ruft dich an…'}</div>
            {v.state === 'connected' && v.channelId !== call.channel_id && (
              <div className="lm-call-warn">Annehmen beendet deine aktuelle Sprachverbindung.</div>
            )}
          </div>
          <div className="lm-call-answers">
            <button type="button" className="lm-call-answer" onClick={decline} title="Ablehnen">
              <span>
                <PhoneOff />
              </span>
              Ablehnen
            </button>
            <button type="button" className="lm-call-answer" data-kind="video" onClick={() => void accept(true)} title="Mit Video annehmen">
              <span>
                <Video />
              </span>
              Video
            </button>
            <button type="button" className="lm-call-answer" data-kind="yes" onClick={() => void accept(false)} title="Annehmen">
              <span>
                <Phone />
              </span>
              Annehmen
            </button>
          </div>
        </div>
    </>
  )

  // Phones keep the full-screen ring; elsewhere it's a window that leaves the chat usable.
  if (mobile)
    return (
      <div className="lm-call-backdrop" role="dialog" aria-label={label_}>
        <div className="lm-call" onPointerMove={shine} onPointerLeave={unshine}>
          {body()}
        </div>
      </div>
    )
  return (
    <FloatFrame view="ring" className="lm-call lm-callring" label={label_}>
      {(h) => (
        <div className="contents" onPointerMove={shine} onPointerLeave={unshine}>
          {body(h)}
        </div>
      )}
    </FloatFrame>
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
      <div className="lm-call-pill glass pointer-events-auto flex items-center gap-3 rounded-full border border-line bg-elevated py-2 pl-2 pr-2 shadow-2xl animate-in">
        <div className="lm-call-pill-av">
          <Avatar name={names[0] ?? '?'} src={first ? users[first]?.avatar_url : null} size={36} />
        </div>
        <div className="min-w-0 leading-tight">
          <div className="max-w-56 truncate text-sm font-semibold">{label?.kind === 'group_dm' ? label.name : names.join(', ')}</div>
          <div className="lm-call-cap text-xs text-muted">Klingelt…</div>
        </div>
        <button
          type="button"
          onClick={v.leave}
          title="Anruf abbrechen"
          className="lm-call-hang ml-2 grid h-9 w-9 place-items-center rounded-full text-white transition-all hover:brightness-110 active:scale-95"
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
