import { useState } from 'react'
import type { FormEvent } from 'react'
import { sendMessage } from '../lib/connection'
import { inputClass } from './ChannelDialog'
import { Modal, ModalHeader } from './Overlay'

const pad = (n: number) => String(n).padStart(2, '0')
const dateValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** Creates an event card ("Zusagen") as a new message in the channel: title, start and an optional place. */
export function EventDialog({ channelId, onClose }: { channelId: string; onClose: () => void }) {
  const [title, setTitle] = useState('')
  const [date, setDate] = useState(() => dateValue(new Date(Date.now() + 24 * 60 * 60 * 1000)))
  const [time, setTime] = useState('19:00')
  const [place, setPlace] = useState('')
  const [error, setError] = useState<string | null>(null)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const starts = new Date(`${date}T${time}`).getTime()
    if (!title.trim()) return setError('Gib dem Termin einen Titel.')
    if (!Number.isFinite(starts)) return setError('Datum und Uhrzeit fehlen.')
    // A time skipped when the clocks go forward would quietly become an hour later.
    if (new Date(starts).toTimeString().slice(0, 5) !== time.slice(0, 5)) return setError('Diese Uhrzeit gibt es an dem Tag nicht (Zeitumstellung).')
    if (starts < Date.now() - 60_000) return setError('Dieser Zeitpunkt liegt schon in der Vergangenheit.')
    // The gateway takes dates before 2100 (MAX_STARTS_AT); later ones would only fail quietly after sending.
    if (starts >= Date.UTC(2100, 0, 1)) return setError('So weit in der Zukunft geht es nicht (nur bis Ende 2099).')
    if (!sendMessage(channelId, '', undefined, [], { title: title.trim(), starts_at: starts, place: place.trim() || null }))
      return setError('Gerade nicht angemeldet: Der Termin wurde nicht gesendet.')
    onClose()
  }

  return (
    <Modal onClose={onClose} label="Termin erstellen">
      <form onSubmit={submit}>
        <ModalHeader title="Termin erstellen" subtitle="Alle im Kanal können zusagen." onClose={onClose} />
        <div className="space-y-4 px-5 pb-5">
          <label className="block">
            <span className="mb-2 block text-[11px] font-bold tracking-wider text-faint uppercase">Titel</span>
            <input autoFocus value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} placeholder="Kopfjagd am Spawn" className={inputClass} />
          </label>
          <div className="flex gap-3">
            <label className="block flex-1">
              <span className="mb-2 block text-[11px] font-bold tracking-wider text-faint uppercase">Tag</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
            </label>
            <label className="block w-32">
              <span className="mb-2 block text-[11px] font-bold tracking-wider text-faint uppercase">Uhrzeit</span>
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={inputClass} />
            </label>
          </div>
          <label className="block">
            <span className="mb-2 block text-[11px] font-bold tracking-wider text-faint uppercase">Ort (optional)</span>
            <input value={place} maxLength={100} onChange={(e) => setPlace(e.target.value)} placeholder="Spawn, Survival-Server" className={inputClass} />
          </label>
          {error && <p className="text-sm text-danger">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-line bg-surface px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-muted hover:text-fg hover:underline">
            Abbrechen
          </button>
          <button className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent shadow-glow transition-colors hover:bg-accent-hover">Termin erstellen</button>
        </div>
      </form>
    </Modal>
  )
}
