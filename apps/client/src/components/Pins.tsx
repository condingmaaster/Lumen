// Pinned messages of the open channel: the pin button in the chat header (with the count of this channel only)
// and the list behind it. An entry jumps to its message like a saved one does; unpinning lets the button contract.

import { PanelRight, PictureInPicture2, Pin, PinOff } from 'lucide-react'
import { nameColorVars } from '../lib/cosmetics'
import { useEffect, useRef, useState } from 'react'
import { togglePin } from '../lib/actions'
import { pinPulse } from '../lib/fx'
import { canPin, loadPins, usePinPulse } from '../lib/pins'
import type { Message } from '../lib/protocol'
import { useChannelSpaceId, useMemberNamer } from '../lib/nicknames'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { dockChat, panelKey, popChat } from '../lib/dock'
import { isMobile } from '../lib/mobile'
import { dockable, openInMain, useButtonDock } from './dockParts'
import { UserAvatar } from './Avatar'
import { stampOf } from './MessageItem'
import { Floating, anchorOf, hasOpenLayer } from './Overlay'
import type { Anchor } from './Overlay'

/**
 * The pinned messages of a channel: fetched when shown, and again whenever the list was dropped (reconnect,
 * a pin of a message not loaded here). A failed load says so instead of "Wird geladen …" forever.
 */
function usePinList(channelId: string) {
  const conn = useStore((s) => s.conn)
  const pins = useStore((s) => s.pins[channelId])
  const missing = !pins
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => {
    if (!missing || conn !== 'online') return
    setFailed(null)
    loadPins(channelId).catch(() => setFailed(channelId))
  }, [channelId, conn, missing])
  return { pins, failed: failed === channelId }
}

export function PinsButton({ channelId }: { channelId: string }) {
  const { pins, failed } = usePinList(channelId)
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const dockDrag = useButtonDock(panelKey('pins', channelId))
  const count = pins?.length ?? 0

  // My own pins and unpins in this channel: grow or contract for a moment.
  const pulse = usePinPulse()
  const seen = useRef(pulse.n)
  useEffect(() => {
    if (pulse.n === seen.current) return
    seen.current = pulse.n
    if (pulse.channelId === channelId && btn.current) pinPulse(btn.current, pulse.pinned)
  }, [pulse, channelId])

  // Ctrl+P (as in Discord) opens or closes the list of the chat that has the focus (an open thread or the channel).
  const open = !!anchor
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.repeat || e.key.toLowerCase() !== 'p') return
      const el = btn.current
      if (!el || useUi.getState().settings || (hasOpenLayer() && !open)) return
      if (!!el.closest('.lm-thread-main') !== !!document.activeElement?.closest('.lm-thread-main')) return
      e.preventDefault()
      setAnchor(open ? null : anchorOf(el))
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [open])

  return (
    <>
      <button
        ref={btn}
        {...dockDrag}
        title={`${count ? `Angeheftet (${count})` : 'Angeheftet'} – ${navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Strg'}+P`}
        aria-label={count ? `Angeheftete Nachrichten, ${count}` : 'Angeheftete Nachrichten'}
        aria-haspopup="dialog"
        onClick={(e) => setAnchor(anchor ? null : anchorOf(e.currentTarget))}
        className={`lm-head-btn relative rounded-lg p-1.5 transition-colors hover:bg-surface-2 hover:text-fg ${anchor ? 'text-fg' : 'text-muted'}`}
      >
        <Pin size={20} />
        {count > 0 && (
          <span className="lm-badge absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-surface-2 px-1 text-[10px] font-bold text-fg tabular-nums">
            {count}
          </span>
        )}
      </button>
      {anchor && <PinList channelId={channelId} pins={pins} failed={failed} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

function PinList({ channelId, pins, failed, anchor, onClose }: { channelId: string; pins: Message[] | undefined; failed: boolean; anchor: Anchor; onClose: () => void }) {
  const key = panelKey('pins', channelId)
  return (
    <Floating anchor={anchor} side="bottom" align="end" onClose={onClose}>
      <div role="dialog" aria-label="Angeheftete Nachrichten" className="glass flex max-h-[min(70vh,520px)] w-[360px] max-w-[calc(100vw-32px)] flex-col rounded-xl border border-line bg-elevated text-sm shadow-2xl">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5 font-semibold">
          <Pin size={16} className="text-faint" />
          <span className="flex-1">Angeheftet</span>
          {!isMobile() && (
            <>
              <button type="button" className="lm-win-btn" title="Rechts andocken" aria-label="Rechts andocken" onClick={() => (onClose(), dockChat(key, 'right'))}>
                <PanelRight size={15} />
              </button>
              <button type="button" className="lm-win-btn" title="Als Fenster öffnen" aria-label="Als Fenster öffnen" onClick={() => (onClose(), popChat(key))}>
                <PictureInPicture2 size={15} />
              </button>
            </>
          )}
        </div>
        <PinItems channelId={channelId} pins={pins} failed={failed} onPicked={onClose} />
      </div>
    </Floating>
  )
}

/** Pinned messages of a channel docked or in a window (lib/dock panel "pins:<channelId>"). */
export function PinsPanel({ channelId }: { channelId: string }) {
  const { pins, failed } = usePinList(channelId)
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface text-sm">
      <PinItems channelId={channelId} pins={pins} failed={failed} />
    </div>
  )
}

function PinItems({ channelId, pins, failed, onPicked }: { channelId: string; pins: Message[] | undefined; failed: boolean; onPicked?: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const nameOf = useMemberNamer(useChannelSpaceId(channelId))
  const open = (m: Message) => {
    onPicked?.()
    // Same jump as a saved message: the chat scrolls to it (if it is in the history on this device). Shown
    // nowhere yet (a docked list of a channel not open): it opens as the main view first.
    const st = useStore.getState()
    if (st.activeChannelId !== channelId && !st.shownChats[channelId]) openInMain({ channelId })
    useUi.getState().setPendingJump({ channelId, messageId: m.id })
  }
  const unpin = (m: Message) => {
    setError(null)
    togglePin(m).catch((e) => setError(e instanceof Error ? e.message : 'Lösen fehlgeschlagen'))
  }
  return (
    <>
      {error && <p className="px-3 pt-2 text-xs text-danger">{error}</p>}
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
        {!pins ? (
          <p className="px-2 py-6 text-center text-muted">{failed ? 'Konnte nicht geladen werden.' : 'Wird geladen …'}</p>
        ) : pins.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-muted">
            <Pin size={26} className="text-faint" />
            <p className="font-semibold text-fg">Keine angehefteten Nachrichten</p>
            <p>Über das Nachrichtenmenü kannst du hier etwas anheften, für alle in diesem Kanal.</p>
          </div>
        ) : (
          pins.map((m) => (
            <div key={m.id} className="relative">
              <button onClick={() => open(m)} {...dockable(m.channel_id)} className="lm-card block w-full rounded-xl p-2.5 pr-9 text-left">
                <div className="flex items-center gap-2">
                  <UserAvatar user={m.author} size={20} />
                  <span className="lm-namec truncate font-semibold" style={nameColorVars(m.author.accent_color)}>
                    {nameOf(m.author)}
                  </span>
                  <span className="ml-auto shrink-0 text-[11px] text-faint">{stampOf(m.created_at)}</span>
                </div>
                <p className="mt-1 line-clamp-3 break-words text-fg/90">{m.content.trim() || (m.attachments?.length ? 'Anhang' : '')}</p>
              </button>
              {canPin(m) && (
                <button
                  onClick={() => unpin(m)}
                  title="Lösen"
                  aria-label="Lösen"
                  className="absolute top-2 right-2 rounded-md p-1 text-faint transition-colors hover:bg-surface-2 hover:text-fg"
                >
                  <PinOff size={15} />
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </>
  )
}
