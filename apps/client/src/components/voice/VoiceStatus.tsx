// Voice channel status ("Sprachkanal-Status"): a short text on a voice channel, set by whoever is
// connected. Shown under the channel name in the sidebar and in the voice stage header.

import { Check } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FocusEvent, KeyboardEvent } from 'react'
import { setVoiceStatus } from '../../lib/actions'
import { EASE, cancelEffect, play, settled } from '../../lib/anim'
import { MAX_VOICE_STATUS_LEN } from '../../lib/protocol'
import { saverOn } from '../../lib/saver'
import { useStore } from '../../lib/store'

/** The live status of a space voice channel (null when none). */
export function useVoiceStatus(channelId: string | null) {
  return useStore((s) => {
    if (!channelId) return null
    for (const sp of s.spaces)
      for (const cat of sp.categories)
        for (const ch of cat.channels) if (ch.id === channelId) return ch.voice_status ?? null
    return null
  })
}

// A small fade + slide; play() skips it when motion is off, the Sparmodus skips it here too.
const ENTER: Keyframe[] = [
  { opacity: 0, transform: 'translateY(-3px)' },
  { opacity: 1, transform: 'none' },
]
const EXIT: Keyframe[] = [
  { opacity: 1, transform: 'none' },
  { opacity: 0, transform: 'translateY(-3px)' },
]
const animate = (el: Element | null, frames: Keyframe[], duration: number, easing: string, fill?: FillMode) =>
  saverOn() ? null : play(el, frames, { key: 'voice-status', duration, easing, fill })

/**
 * The status text, truncated (full text in the tooltip). Fades in when it changes and out when it is
 * cleared; the first render (channel list loading) stays still.
 */
export function VoiceStatusLine({ status, className = '' }: { status: string | null | undefined; className?: string }) {
  const next = status || null
  const [shown, setShown] = useState(next)
  // A new text shows right away (adjusted during render); a cleared one stays until it faded out.
  const [seen, setSeen] = useState(next)
  if (next !== seen) {
    setSeen(next)
    if (next) setShown(next)
  }
  const ref = useRef<HTMLDivElement>(null)
  const turn = useRef(0)
  const prev = useRef(shown)

  useLayoutEffect(() => {
    const t = ++turn.current
    if (next) {
      // Back before a fade-out finished: drop it (its end state would hide the text).
      cancelEffect(ref.current, 'voice-status')
      return
    }
    void settled(animate(ref.current, EXIT, 160, EASE.in, 'forwards')).then(() => turn.current === t && setShown(null))
  }, [next])

  useLayoutEffect(() => {
    if (shown && shown !== prev.current) animate(ref.current, ENTER, 260, EASE.out)
    prev.current = shown
  }, [shown])

  if (!shown) return null
  return (
    <div ref={ref} title={shown} className={`truncate text-faint ${className}`}>
      {shown}
    </div>
  )
}

/**
 * Inline editor: Enter saves, Esc cancels, "Entfernen" clears. Closes when focus leaves it.
 */
export function VoiceStatusEditor({
  channelId,
  current,
  onDone,
  className = '',
}: {
  channelId: string
  current: string | null
  onDone: () => void
  className?: string
}) {
  const [text, setText] = useState(current ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  // A frame later: a context menu that opened the editor hands focus back as it closes.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      input.current?.focus()
      input.current?.select()
    })
    return () => cancelAnimationFrame(id)
  }, [])

  const save = async (value: string) => {
    if (busy) return
    if (value.trim() === (current ?? '')) return onDone()
    setBusy(true)
    setError(null)
    try {
      await setVoiceStatus(channelId, value)
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Status konnte nicht gesetzt werden')
      setBusy(false)
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onDone()
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      void save(text)
    }
  }
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!busy && !e.currentTarget.contains(e.relatedTarget as Node | null)) onDone()
  }

  return (
    <div onBlur={onBlur} className={`min-w-0 ${className}`}>
      <div className="flex min-w-0 items-center gap-1">
        <input
          ref={input}
          value={text}
          maxLength={MAX_VOICE_STATUS_LEN}
          disabled={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Worum geht's gerade?"
          aria-label="Sprachkanal-Status"
          className="min-w-0 flex-1 rounded-md border border-line bg-surface-2 px-2 py-1 text-xs text-fg outline-none placeholder:text-faint focus:border-accent"
        />
        <button
          type="button"
          title="Speichern (Enter)"
          disabled={busy}
          // Keeps the focus in the input: Safari doesn't focus a tapped button, so the blur would close the editor before the click.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void save(text)}
          className="shrink-0 rounded p-1 text-faint hover:bg-surface-2 hover:text-fg"
        >
          <Check size={14} />
        </button>
        {current && (
          <button
            type="button"
            title="Status entfernen"
            disabled={busy}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void save('')}
            className="shrink-0 rounded px-1.5 py-1 text-xs text-faint hover:bg-surface-2 hover:text-danger"
          >
            Entfernen
          </button>
        )}
      </div>
      {error && <div className="mt-0.5 text-xs text-danger">{error}</div>}
    </div>
  )
}
