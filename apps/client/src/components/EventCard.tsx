// Event cards ("Zusagen") on a message: date line, title, place, the yes counter and the button.

import { CalendarDays, Check, MapPin } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toggleRsvp } from '../lib/actions'
import { checkBurst } from '../lib/fx'
import { reducedMotion } from '../lib/motion'
import type { EventCard, Message } from '../lib/protocol'
import { saverOn } from '../lib/saver'
import { whenOf } from '../lib/events'
import { openMessageLink } from '../lib/links'
import { useNow } from '../lib/timestamps'
import { toast } from '../lib/toast'
import { useStore } from '../lib/store'
import { useShallow } from 'zustand/react/shallow'
import './event.css'

export function EventCardView({ message, event, meId }: { message: Message; event: EventCard; meId?: string }) {
  const count = event.rsvp_user_ids.length
  const yes = !!meId && event.rsvp_user_ids.includes(meId)
  const button = useRef<HTMLButtonElement>(null)
  const counter = useRef<HTMLSpanElement>(null)
  const last = useRef(count)
  const [error, setError] = useState<string | null>(null)

  // The new number rises 6 px into view (not on first render, not with motion off or the saver on).
  useEffect(() => {
    if (last.current === count) return
    last.current = count
    if (reducedMotion() || saverOn()) return
    counter.current?.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 240, easing: 'ease-out' })
  }, [count])

  const toggle = () => {
    setError(null)
    toggleRsvp(message).then(
      (now) => now && button.current && checkBurst(button.current),
      (e) => setError(e instanceof Error ? e.message : 'Zusage fehlgeschlagen'),
    )
  }

  return (
    <div className="lm-event mt-1.5 max-w-sm rounded-card border border-line bg-surface-2/70 px-4 py-3" data-yes={yes || undefined}>
      <div className="flex items-center gap-1.5 text-xs font-semibold text-faint">
        <CalendarDays size={14} />
        <span>{whenOf(event.starts_at)}</span>
      </div>
      <h3 className="mt-1 font-display text-base font-bold break-words">{event.title}</h3>
      {event.place && (
        <div className="mt-0.5 flex items-center gap-1 text-sm text-muted">
          <MapPin size={14} className="shrink-0" />
          <span className="break-words">{event.place}</span>
        </div>
      )}
      <div className="mt-3 flex items-center justify-between gap-3">
        <button
          ref={button}
          onClick={toggle}
          disabled={message.pending || message.failed}
          title={yes ? 'Zusage zurückziehen' : undefined}
          className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors disabled:opacity-50 ${
            yes ? 'border border-line bg-surface text-fg hover:bg-surface-2' : 'bg-accent text-on-accent shadow-glow hover:bg-accent-hover'
          }`}
        >
          {yes ? (
            <>
              <Check size={16} /> Dabei
            </>
          ) : (
            'Zusagen'
          )}
        </button>
        <span ref={counter} className="text-sm text-muted tabular-nums">
          {count} Zusagen
        </span>
      </div>
      {error && <div className="mt-1.5 text-xs text-danger">{error}</div>}
    </div>
  )
}

/**
 * "events:<spaceId>": the events of a server as a list (from the messages loaded here), the coming ones
 * first, soonest at the top; a click jumps to the card in its channel.
 */
export function EventsPanel({ spaceId }: { spaceId: string }) {
  const space = useStore((s) => s.spaces.find((sp) => sp.id === spaceId))
  const found = useStore(
    useShallow((s) => {
      const sp = s.spaces.find((x) => x.id === spaceId)
      if (!sp) return []
      return sp.categories.flatMap((c) => c.channels).flatMap((ch) => (s.messages[ch.id] ?? []).filter((m) => m.event))
    }),
  )
  const now = useNow(true)
  const meId = useStore((s) => s.me?.id)
  if (!space) return <p className="flex-1 bg-surface p-6 text-center text-sm text-muted">Das gibt es hier nicht mehr.</p>
  // Started up to two hours ago still counts as coming (it is probably running).
  const cut = now - 2 * 60 * 60 * 1000
  const coming = found.filter((m) => m.event!.starts_at >= cut).sort((a, b) => a.event!.starts_at - b.event!.starts_at)
  const past = found.filter((m) => m.event!.starts_at < cut).sort((a, b) => b.event!.starts_at - a.event!.starts_at).slice(0, 10)
  const row = (m: Message) => {
    const yes = !!meId && m.event!.rsvp_user_ids.includes(meId)
    return (
      <div key={m.id} className="flex items-center gap-1 rounded-lg hover:bg-surface-2">
        <button type="button" onClick={() => openMessageLink(m.channel_id, m.id)} className="flex min-w-0 flex-1 items-start gap-2.5 px-2 py-2 text-left">
          <CalendarDays size={16} className="mt-0.5 shrink-0 text-accent" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-fg">{m.event!.title}</span>
            <span className="block truncate text-xs text-muted">
              {whenOf(m.event!.starts_at, now)}
              {m.event!.place && ` · ${m.event!.place}`}
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => void toggleRsvp(m).catch(() => toast('Zusage hat nicht geklappt', { kind: 'error' }))}
          // Over, or not sent yet: the count only (like the card's own button).
          disabled={m.event!.starts_at < cut || !!m.pending || !!m.failed}
          aria-pressed={yes}
          title={yes ? 'Zusage zurücknehmen' : 'Zusagen'}
          className={`mr-1.5 flex shrink-0 items-center disabled:pointer-events-none gap-1 rounded-full px-2 py-0.5 text-xs font-semibold transition-colors ${yes ? 'bg-success/20 text-success' : 'text-faint hover:bg-surface hover:text-fg'}`}
        >
          <Check size={13} /> {m.event!.rsvp_user_ids.length}
        </button>
      </div>
    )
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-sidebar p-2">
      {coming.length === 0 && <p className="px-2 py-3 text-sm text-muted">Keine kommenden Ereignisse in den geladenen Nachrichten.</p>}
      {coming.map(row)}
      {past.length > 0 && (
        <>
          <p className="mt-3 mb-1 px-2 text-[11px] font-bold tracking-wider text-faint uppercase">Vorbei</p>
          <div className="opacity-70">{past.map(row)}</div>
        </>
      )}
    </div>
  )
}
