// Einblendung über anderen Apps (lib/overlay): a small window that stays on top of everything while Lumen is
// in the background. Normally only who is speaking right now and new messages; the mouse over it brings the
// call controls and a mini chat. Clicks elsewhere on it fall through to the app below (main.cjs).

import { Headphones, HeadphoneOff, Mic, MicOff, PhoneOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { dress } from '../lib/osWindows'
import { NOTE_MS, dropOverlayNotes, overlayBridge, useOverlayKey, useOverlayNotes, useOverlaySettings } from '../lib/overlay'
import type { OverlayBridge, OverlayCorner, OverlayNote } from '../lib/overlay'
import { usePrefs } from '../lib/prefs'
import { useStore } from '../lib/store'
import { useStreamerHides } from '../lib/streamer'
import { useAnyoneSpeaking, useSpeaking, useVoice } from '../lib/voice'
import type { VoiceState } from '../lib/protocol'
import { Avatar } from './Avatar'
import { DockBody } from './DockBody'
import { PortalHome } from './Overlay'

const GAP = 16
/** The mouse left: it folds back up after this (a short slip off the edge doesn't close the chat). */
const LEAVE_MS = 700
const SPEECH_LINGER_MS = 1500

export function GameOverlay() {
  const on = useOverlaySettings((s) => s.on)
  const bridge = overlayBridge()
  if (!on || !bridge) return null
  return <OverlayHost bridge={bridge} />
}

/** Where the window goes on Lumen's screen, for its size. */
function placeOf(corner: OverlayCorner, w: number, h: number) {
  const sc = window.screen as Screen & { availLeft?: number; availTop?: number }
  const x0 = sc.availLeft ?? 0
  const y0 = sc.availTop ?? 0
  return {
    left: corner.endsWith('left') ? x0 + GAP : x0 + sc.availWidth - w - GAP,
    top: corner.startsWith('top') ? y0 + GAP : y0 + sc.availHeight - h - GAP,
  }
}

function OverlayHost({ bridge }: { bridge: OverlayBridge }) {
  const corner = useOverlaySettings((s) => s.corner)
  const [home, setHome] = useState<{ win: Window; root: HTMLElement } | null>(null)
  const [focused, setFocused] = useState(() => document.hasFocus())
  const [hover, setHover] = useState(false)
  // Someone speaking keeps it up a moment longer (speech has short pauses; no flicker).
  const speaking = useAnyoneSpeaking()
  const [voiceUp, setVoiceUp] = useState(false)
  useEffect(() => {
    if (speaking) return setVoiceUp(true)
    const t = setTimeout(() => setVoiceUp(false), SPEECH_LINGER_MS)
    return () => clearTimeout(t)
  }, [speaking])
  const notes = useOverlayNotes((s) => s.notes)

  // The window itself, for as long as the overlay is switched on.
  useEffect(() => {
    const at = placeOf(useOverlaySettings.getState().corner, 300, 80)
    let win: Window | null = null
    try {
      win = window.open('', 'lumen-overlay', `popup=yes,width=300,height=80,left=${at.left},top=${at.top}`)
    } catch {
      win = null
    }
    if (!win) return
    const doc = win.document
    const undress = dress(doc)
    // See-through: only the cards show (its own sheet, as dress keeps <html> in step with Lumen's).
    const clear = doc.createElement('style')
    clear.textContent = 'html, body { background: transparent !important; overflow: hidden; } body::before, body::after { display: none !important; }'
    doc.head.append(clear)
    doc.title = 'Lumen – Einblendung'
    const root = doc.createElement('div')
    root.className = 'lm-overlay'
    doc.body.replaceChildren(root)
    setHome({ win, root })
    const gone = () => win.close()
    addEventListener('pagehide', gone)
    return () => {
      removeEventListener('pagehide', gone)
      undress()
      setHome(null)
      bridge.show(false)
      win.close()
    }
  }, [bridge])

  // Lumen itself in front: no overlay needed.
  useEffect(() => {
    const check = () => setFocused(document.hasFocus())
    addEventListener('focus', check)
    addEventListener('blur', check)
    const t = setInterval(check, 1000)
    return () => {
      removeEventListener('focus', check)
      removeEventListener('blur', check)
      clearInterval(t)
    }
  }, [])

  // The desktop app tells when the mouse is over it (the window lets clicks through otherwise).
  useEffect(() => {
    let leave: ReturnType<typeof setTimeout> | undefined
    const off = bridge.onHover((inside) => {
      clearTimeout(leave)
      if (inside) setHover(true)
      else leave = setTimeout(() => setHover(false), LEAVE_MS)
    })
    return () => {
      clearTimeout(leave)
      off()
    }
  }, [bridge])

  // New messages go after a while, but not while being read (and not the moment the mouse leaves).
  useEffect(() => {
    if (!hover) useOverlayNotes.setState((s) => ({ notes: s.notes.map((n) => ({ ...n, at: Math.max(n.at, Date.now() - NOTE_MS / 2) })) }))
  }, [hover])
  useEffect(() => {
    if (hover || !notes.length) return
    const t = setInterval(() => dropOverlayNotes(Date.now() - NOTE_MS), 500)
    return () => clearInterval(t)
  }, [hover, notes.length])

  // Its key (system-wide, main.cjs): hidden until pressed again.
  const [away, setAway] = useState(false)
  useEffect(() => {
    void bridge.shortcut?.(true).then((key) => useOverlayKey.setState({ key }))
    const off = bridge.onToggle?.(() => setAway((v) => !v))
    return () => {
      off?.()
      void bridge.shortcut?.(false)
      useOverlayKey.setState({ key: null })
    }
  }, [bridge])

  // Streamer mode (e.g. while sharing the screen) keeps it out of the picture entirely.
  const streaming = useStreamerHides('notifications')
  // Only when there is something to see: an empty see-through window would still catch the mouse.
  const show = !!home && !away && !streaming && ((!focused && (voiceUp || notes.length > 0)) || hover)
  useEffect(() => bridge.show(show), [bridge, show])

  // The window takes the size of what it shows, held in its corner.
  useEffect(() => {
    if (!home) return
    const { win, root } = home
    const fit = () => {
      if (win.closed) return
      const w = Math.max(120, Math.ceil(root.scrollWidth))
      const h = Math.max(40, Math.ceil(root.scrollHeight))
      const at = placeOf(useOverlaySettings.getState().corner, w, h)
      win.resizeTo(w, h)
      win.moveTo(at.left, at.top)
    }
    const ro = new ResizeObserver(fit)
    ro.observe(root)
    fit()
    return () => ro.disconnect()
    // Again on showing: a hidden window may have missed a resize, and its old size would catch the mouse.
  }, [home, corner, show])

  if (!home) return null
  return createPortal(
    <PortalHome.Provider value={home.root}>
      <OverlayContent hover={hover} notes={notes} corner={corner} />
    </PortalHome.Provider>,
    home.root,
  )
}

function OverlayContent({ hover, notes, corner }: { hover: boolean; notes: OverlayNote[]; corner: OverlayCorner }) {
  const voice = useVoice()
  const states = useStore((s) => s.voice)
  const last = useOverlayNotes((s) => s.last)
  const [chat, setChat] = useState<string | null>(null)
  const members = voice.channelId ? Object.values(states).filter((v) => v.channel_id === voice.channelId).sort((a, b) => a.joined_at - b.joined_at) : []
  // "Nachrichtentext verbergen": the chat only on a click on its message, not by itself on hover.
  const hidePreview = usePrefs((s) => s.hidePreview)
  const miniChat = hover ? (chat ?? (hidePreview ? null : last)) : null
  const bottom = corner.startsWith('bottom')
  return (
    <div className="lm-overlay-card" data-hover={hover ? 'yes' : 'no'} style={{ flexDirection: bottom ? 'column-reverse' : 'column' }}>
      {members.length > 0 && (
        <div className="lm-overlay-voice">
          {members.map((v) => (
            <Speaker key={v.user_id} v={v} all={hover} />
          ))}
          {hover && (
            <div className="lm-overlay-controls">
              <button type="button" onClick={voice.toggleMute} title={voice.muted ? 'Stummschaltung aufheben' : 'Stummschalten'} data-on={voice.muted ? 'yes' : 'no'}>
                {voice.muted ? <MicOff size={16} /> : <Mic size={16} />}
              </button>
              <button type="button" onClick={voice.toggleDeafen} title={voice.deafened ? 'Wieder hören' : 'Ton aus'} data-on={voice.deafened ? 'yes' : 'no'}>
                {voice.deafened ? <HeadphoneOff size={16} /> : <Headphones size={16} />}
              </button>
              <button type="button" onClick={voice.leave} title="Auflegen" className="lm-overlay-leave">
                <PhoneOff size={16} />
              </button>
            </div>
          )}
        </div>
      )}
      {notes.map((n) => (
        <button key={n.id} type="button" className="lm-overlay-note" onClick={() => setChat(n.channelId)} data-picked={miniChat === n.channelId ? 'yes' : 'no'}>
          <Avatar name={n.author} src={n.avatar} size={28} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12px] font-semibold">
              {n.author}
              {n.where && <span className="font-normal text-faint"> · {n.where}</span>}
            </span>
            <span className="line-clamp-2 text-[12px] text-muted">{n.text}</span>
          </span>
        </button>
      ))}
      {miniChat && (
        <div className="lm-overlay-chat lm-dockpanel">
          <DockBody chat={{ channelId: miniChat }} />
        </div>
      )}
    </div>
  )
}

/** One person in the call: shown while speaking, everyone while the mouse is over the overlay. */
function Speaker({ v, all }: { v: VoiceState; all: boolean }) {
  const speaking = useSpeaking(v.user_id)
  const user = useStore((s) => s.users[v.user_id])
  if (!speaking && !all) return null
  const name = v.bridge?.name ?? user?.display_name ?? user?.username ?? '?'
  return (
    <div className="lm-overlay-speaker" data-speaking={speaking ? 'yes' : 'no'}>
      <Avatar name={name} src={user?.avatar_url ?? null} size={24} speaking={speaking} />
      <span className="truncate">{name}</span>
      {(v.self_mute || v.self_deaf) && (v.self_deaf ? <HeadphoneOff size={12} /> : <MicOff size={12} />)}
    </div>
  )
}
