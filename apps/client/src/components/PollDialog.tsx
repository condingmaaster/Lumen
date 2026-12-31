import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { sendMessage } from '../lib/connection'
import { inputClass } from './ChannelDialog'
import { Modal, ModalHeader } from './Overlay'

const MAX_OPTIONS = 10
const MIN_OPTIONS = 2

/** Creates a poll ("Umfrage") as a new message in the channel: question, 2–10 answers, single or multiple choice. */
export function PollDialog({ channelId, onClose }: { channelId: string; onClose: () => void }) {
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState(['', ''])
  const [multi, setMulti] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const setOption = (i: number, value: string) => setOptions((o) => o.map((x, n) => (n === i ? value : x)))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const answers = options.map((o) => o.trim()).filter(Boolean)
    if (!question.trim()) return setError('Gib der Umfrage eine Frage.')
    if (answers.length < MIN_OPTIONS) return setError('Eine Umfrage braucht mindestens zwei Antworten.')
    // The server refuses equal answers (ignoring case); its refusal would only show as a failed message.
    if (new Set(answers.map((a) => a.toLowerCase())).size < answers.length) return setError('Zwei Antworten sind gleich.')
    if (!sendMessage(channelId, '', undefined, [], undefined, { question: question.trim(), options: answers, multi }))
      return setError('Gerade nicht angemeldet: Die Umfrage wurde nicht gesendet.')
    onClose()
  }

  return (
    <Modal onClose={onClose} label="Umfrage erstellen">
      <form onSubmit={submit}>
        <ModalHeader title="Umfrage erstellen" subtitle="Alle im Kanal können abstimmen." onClose={onClose} />
        <div className="space-y-4 px-5 pb-5">
          <label className="block">
            <span className="mb-2 block text-[11px] font-bold tracking-wider text-faint uppercase">Frage</span>
            <input autoFocus value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} placeholder="Was bauen wir als Nächstes?" className={inputClass} />
          </label>
          <div>
            <span className="mb-2 block text-[11px] font-bold tracking-wider text-faint uppercase">Antworten</span>
            <div className="space-y-2">
              {options.map((o, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={o}
                    maxLength={80}
                    onChange={(e) => setOption(i, e.target.value)}
                    onKeyDown={(e) => {
                      // Enter in the last filled answer adds the next one instead of submitting early.
                      if (e.key === 'Enter' && i === options.length - 1 && o.trim() && options.length < MAX_OPTIONS) {
                        e.preventDefault()
                        setOptions((x) => [...x, ''])
                      }
                    }}
                    placeholder={`Antwort ${i + 1}`}
                    aria-label={`Antwort ${i + 1}`}
                    autoFocus={i > 1 && i === options.length - 1 && !o}
                    className={inputClass}
                  />
                  <button
                    type="button"
                    onClick={() => setOptions((x) => x.filter((_, n) => n !== i))}
                    disabled={options.length <= MIN_OPTIONS}
                    title="Antwort entfernen"
                    className="shrink-0 rounded-lg p-1.5 text-faint transition-colors hover:text-danger disabled:pointer-events-none disabled:opacity-30"
                  >
                    <X size={16} />
                  </button>
                </div>
              ))}
            </div>
            {options.length < MAX_OPTIONS && (
              <button
                type="button"
                onClick={() => setOptions((x) => [...x, ''])}
                className="mt-2 flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-accent transition-colors hover:bg-surface-2"
              >
                <Plus size={16} /> Antwort hinzufügen
              </button>
            )}
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted select-none">
            <input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} className="size-4 accent-[var(--lm-accent)]" />
            Mehrere Antworten erlauben
          </label>
          {error && <p className="text-sm text-danger">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-line bg-surface px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-muted hover:text-fg hover:underline">
            Abbrechen
          </button>
          <button className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent shadow-glow transition-colors hover:bg-accent-hover">Umfrage erstellen</button>
        </div>
      </form>
    </Modal>
  )
}
