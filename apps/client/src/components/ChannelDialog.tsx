import { Hash, Volume2 } from 'lucide-react'
import { useState } from 'react'
import { createChannel, deleteChannel, updateChannel } from '../lib/actions'
import type { Category, Channel } from '../lib/protocol'
import { useUi } from '../lib/ui'
import { ConfirmDialog, Modal, ModalHeader } from './Overlay'

export const inputClass =
  'w-full rounded-lg border border-line bg-app/60 px-3 py-2 text-[15px] text-fg outline-none transition-colors placeholder:text-faint focus:border-accent'

/** Create a channel in a category, or edit name/topic of an existing one. */
export function ChannelDialog({
  spaceId,
  category,
  channel,
  onClose,
}: {
  spaceId: string
  category?: Category
  channel?: Channel
  onClose: () => void
}) {
  const [kind, setKind] = useState<Channel['kind']>(channel?.kind ?? 'text')
  const [name, setName] = useState(channel?.name ?? '')
  const [topic, setTopic] = useState(channel?.topic ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const preview = kind === 'text' ? name.trim().toLowerCase().split(/\s+/).join('-').replace(/^#+/, '') : name.trim()

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!preview) return setError('Gib dem Kanal einen Namen.')
    setBusy(true)
    setError(null)
    try {
      if (channel) {
        await updateChannel(channel, { name, ...(channel.kind === 'text' ? { topic } : {}) })
      } else if (category) {
        const id = await createChannel(spaceId, category.id, kind, name, kind === 'text' ? topic : undefined)
        if (id) useUi.getState().openSpace(spaceId, id)
      }
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Das hat nicht geklappt.')
      setBusy(false)
    }
  }

  return (
    <Modal onClose={onClose} label={channel ? 'Kanal bearbeiten' : 'Kanal erstellen'}>
      <form onSubmit={submit}>
        <ModalHeader
          title={channel ? 'Kanal bearbeiten' : 'Kanal erstellen'}
          subtitle={category && !channel ? `in ${category.name}` : undefined}
          onClose={onClose}
        />
        <div className="space-y-4 px-5 pb-5">
          {!channel && (
            <div>
              <div className="mb-2 text-[11px] font-bold tracking-wider text-faint uppercase">Kanaltyp</div>
              <div className="space-y-2">
                {(
                  [
                    ['text', Hash, 'Text', 'Nachrichten, Bilder-Links, Emojis und Meinungen'],
                    ['voice', Volume2, 'Sprache', 'Zusammen reden, Video und Bildschirm teilen'],
                  ] as const
                ).map(([k, Icon, label, hint]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKind(k)}
                    className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      kind === k ? 'border-accent/60 bg-accent-soft' : 'border-line bg-surface-2 hover:border-accent/30'
                    }`}
                  >
                    <Icon size={22} className={kind === k ? 'text-accent' : 'text-muted'} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{label}</span>
                      <span className="block text-xs text-muted">{hint}</span>
                    </span>
                    <span className={`grid h-5 w-5 place-items-center rounded-full border-2 ${kind === k ? 'border-accent' : 'border-faint'}`}>
                      {kind === k && <span className="h-2.5 w-2.5 rounded-full bg-accent" />}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <label className="block">
            <span className="mb-2 block text-[11px] font-bold tracking-wider text-faint uppercase">Kanalname</span>
            <div className="relative">
              {kind === 'text' ? (
                <Hash size={17} className="absolute top-1/2 left-3 -translate-y-1/2 text-faint" />
              ) : (
                <Volume2 size={17} className="absolute top-1/2 left-3 -translate-y-1/2 text-faint" />
              )}
              <input
                autoFocus
                value={name}
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
                placeholder={kind === 'text' ? 'neuer-kanal' : 'Neuer Sprachkanal'}
                className={`${inputClass} pl-9`}
              />
            </div>
            {kind === 'text' && preview && preview !== name && <span className="mt-1 block text-xs text-faint">Wird zu #{preview}</span>}
          </label>
          {kind === 'text' && (
            <label className="block">
              <span className="mb-2 block text-[11px] font-bold tracking-wider text-faint uppercase">Thema (optional)</span>
              <textarea
                value={topic}
                maxLength={1024}
                rows={2}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Worum geht es in diesem Kanal?"
                className={`${inputClass} resize-none`}
              />
            </label>
          )}
          {error && <p className="text-sm text-danger">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-line bg-surface px-5 py-3">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-muted hover:text-fg hover:underline">
            Abbrechen
          </button>
          <button
            disabled={busy || !preview}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent shadow-glow transition-colors hover:bg-accent-hover disabled:opacity-50 disabled:shadow-none"
          >
            {channel ? 'Speichern' : 'Kanal erstellen'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function DeleteChannelDialog({ channel, onClose }: { channel: Channel; onClose: () => void }) {
  return (
    <ConfirmDialog title="Kanal löschen" confirmLabel="Kanal löschen" onConfirm={() => deleteChannel(channel)} onClose={onClose}>
      Willst du <strong className="text-fg">{channel.kind === 'text' ? `#${channel.name}` : channel.name}</strong> wirklich löschen?
      {channel.kind === 'text' && ' Die Nachrichten darin verschwinden vom Server.'} Das kann nicht rückgängig gemacht werden.
    </ConfirmDialog>
  )
}
