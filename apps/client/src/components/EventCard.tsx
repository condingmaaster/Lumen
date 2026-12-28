// Event cards ("Zusagen") on a message: date line, title, place, the yes counter and the button.

import { CalendarDays, Check, MapPin } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toggleRsvp } from '../lib/actions'
import { checkBurst } from '../lib/fx'
import { reducedMotion } from '../lib/motion'
import type { EventCard, Message } from '../lib/protocol'
import { saverOn } from '../lib/saver'
import { whenOf } from '../lib/events'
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
