import { ImagePlus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { deleteEmoji, deleteSticker, renameEmoji, updateSticker, uploadEmoji, uploadSticker } from '../lib/actions'
import { mediaUrl } from '../lib/connection'
import { MAX_EMOJIS_PER_SPACE, MAX_EMOJI_BYTES, MAX_STICKERS_PER_SPACE, MAX_STICKER_BYTES, displayName } from '../lib/protocol'
import type { CustomEmoji, Sticker } from '../lib/protocol'
import { useStore } from '../lib/store'
import { MAX_NICKNAME_LEN, setNickname, useViewSpaceId } from '../lib/nicknames'
import { ConfirmDialog } from './Overlay'

// Settings pages "Emojis" and "Sticker": everyone sees the lists, the space owner manages them.

const NAME = /^[a-z0-9_]{2,32}$/
const TYPES = ['image/png', 'image/gif', 'image/webp']
const inputClass = 'rounded-lg border border-line bg-app/50 px-3 py-2 text-[15px] outline-none transition-colors placeholder:text-faint focus:border-accent'

/** A name the server accepts, derived from a file name. */
function nameFromFile(file: string): string {
  const base = file.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32)
  return base.length >= 2 ? base : `${base}_`.padEnd(2, '_')
}

const kb = (n: number) => `${Math.round(n / 1024)} KB`

type Item = CustomEmoji | Sticker

function Manager({ kind }: { kind: 'emoji' | 'sticker' }) {
  const spaces = useStore((s) => s.spaces)
  const meId = useStore((s) => s.me?.id)
  const [spaceId, setSpaceId] = useState<string | null>(null)
  const space = spaces.find((s) => s.id === spaceId) ?? spaces[0]
  const isEmoji = kind === 'emoji'
  const items: Item[] = (isEmoji ? space?.emojis : space?.stickers) ?? []
  const max = isEmoji ? MAX_EMOJIS_PER_SPACE : MAX_STICKERS_PER_SPACE
  const maxBytes = isEmoji ? MAX_EMOJI_BYTES : MAX_STICKER_BYTES
  const owner = !!space && space.owner_id === meId

  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [related, setRelated] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<Item | null>(null)
  const pick = useRef<HTMLInputElement>(null)

  const previewRef = useRef<string | null>(null)
  useEffect(() => () => void (previewRef.current && URL.revokeObjectURL(previewRef.current)), [])
  /** Swaps the picked file (and its preview image); null clears. */
  const setPicked = (f: File | null) => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
    previewRef.current = f ? URL.createObjectURL(f) : null
    setPreview(previewRef.current)
    setFile(f)
  }

  const choose = (f: File | undefined) => {
    if (!f) return
    setError(null)
    if (!TYPES.includes(f.type)) return setError('Nur PNG, GIF oder WebP.')
    if (f.size > maxBytes) return setError(`Die Datei ist ${kb(f.size)} groß, erlaubt sind ${kb(maxBytes)}.`)
    setPicked(f)
    setName(nameFromFile(f.name))
  }

  const add = async () => {
    if (!file || !space) return
    setBusy(true)
    setError(null)
    try {
      if (isEmoji) await uploadEmoji(space.id, name, file)
      else await uploadSticker(space.id, name, related.trim(), file)
      setPicked(null)
      setName('')
      setRelated('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Hochladen fehlgeschlagen')
    } finally {
      setBusy(false)
    }
  }

  if (!space) return <p className="text-sm text-muted">Kein Space gefunden.</p>
  const label = isEmoji ? 'Emoji' : 'Sticker'
  return (
    <>
      <h2 className="mb-5 font-display text-xl font-bold">{isEmoji ? 'Emojis' : 'Sticker'}</h2>
      <div className="lm-hero mb-6 rounded-2xl px-6 py-5">
        <div className="font-display text-lg font-bold">{isEmoji ? 'Eigene Emojis für alle' : 'Sticker für jeden Chat'}</div>
        <p className="mt-1 text-sm text-muted">
          {isEmoji
            ? `PNG, GIF oder WebP bis ${kb(MAX_EMOJI_BYTES)}, bis zu ${MAX_EMOJIS_PER_SPACE} pro Space. Alle Mitglieder können sie überall nutzen, auch in Direktnachrichten: tippe :name: oder wähle sie im Emoji-Menü.`
            : `PNG, APNG, GIF oder WebP bis ${kb(MAX_STICKER_BYTES)}, am besten 320 × 320 Pixel, bis zu ${MAX_STICKERS_PER_SPACE} pro Space. Alle Mitglieder können sie überall senden, über den Sticker-Tab im Emoji-Menü.`}
        </p>
      </div>

      {spaces.length > 1 && (
        <select value={space.id} onChange={(e) => setSpaceId(e.target.value)} className={`${inputClass} mb-4`} aria-label="Space">
          {spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}

      {owner ? (
        <div className="mb-6 rounded-card border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => pick.current?.click()}
              disabled={busy || items.length >= max}
              className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm font-medium hover:bg-surface-2/70 disabled:opacity-50"
            >
              <ImagePlus size={16} /> Bild wählen
            </button>
            <input ref={pick} type="file" accept={TYPES.join(',')} hidden onChange={(e) => (choose(e.target.files?.[0]), (e.target.value = ''))} />
            {preview && <img src={preview} alt="" className={`${isEmoji ? 'h-10' : 'h-16'} w-auto rounded-md object-contain`} />}
            {file && (
              <>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value.toLowerCase())}
                  maxLength={32}
                  aria-label={`${label}-Name`}
                  placeholder="name"
                  className={`${inputClass} w-40`}
                />
                {!isEmoji && (
                  <input
                    value={related}
                    onChange={(e) => setRelated(e.target.value)}
                    maxLength={16}
                    aria-label="Passendes Emoji"
                    placeholder="Emoji (optional)"
                    className={`${inputClass} w-36`}
                  />
                )}
                <button
                  onClick={() => void add()}
                  disabled={busy || !NAME.test(name)}
                  className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-40"
                >
                  {busy ? 'Lädt hoch …' : 'Hinzufügen'}
                </button>
              </>
            )}
          </div>
          {file && !NAME.test(name) && <p className="mt-2 text-xs text-faint">Name: 2 bis 32 Zeichen aus a–z, 0–9 und _.</p>}
          {error && <p className="mt-2 text-sm text-danger">{error}</p>}
        </div>
      ) : (
        <p className="mb-6 text-sm text-muted">Nur der Besitzer des Space kann {isEmoji ? 'Emojis' : 'Sticker'} hinzufügen, umbenennen oder löschen.</p>
      )}

      <h3 className="mb-2 text-[11px] font-bold tracking-wider text-faint uppercase">
        {isEmoji ? 'Emojis' : 'Sticker'} – {items.length} von {max}
      </h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted">Noch keine {isEmoji ? 'Emojis' : 'Sticker'}.</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((it) => (
            <Row key={`${it.id}:${it.name}:${'emoji' in it ? (it.emoji ?? '') : ''}`} item={it} isEmoji={isEmoji} owner={owner} onDelete={() => setConfirm(it)} />
          ))}
        </ul>
      )}

      {confirm && (
        <ConfirmDialog
          title={`${label} löschen`}
          confirmLabel="Löschen"
          onConfirm={() => (isEmoji ? deleteEmoji(confirm as CustomEmoji) : deleteSticker(confirm as Sticker))}
          onClose={() => setConfirm(null)}
        >
          <div className="flex items-center gap-3">
            <img src={mediaUrl(confirm.url) ?? ''} alt="" className="h-12 w-12 object-contain" />
            <span>
              {label} <strong className="text-fg">{confirm.name}</strong> für alle löschen? Bestehende Nachrichten zeigen dann nur noch den Namen.
            </span>
          </div>
        </ConfirmDialog>
      )}
    </>
  )
}

function Row({ item, isEmoji, owner, onDelete }: { item: Item; isEmoji: boolean; owner: boolean; onDelete: () => void }) {
  const [name, setName] = useState(item.name)
  const [related, setRelated] = useState('emoji' in item ? (item.emoji ?? '') : '')
  const [error, setError] = useState<string | null>(null)

  const run = async (change: () => Promise<void>, undo: () => void) => {
    setError(null)
    try {
      await change()
    } catch (e) {
      undo()
      setError(e instanceof Error ? e.message : 'Speichern fehlgeschlagen')
    }
  }
  const saveName = () => {
    const next = name.trim().toLowerCase()
    if (next === item.name) return setName(next)
    if (!NAME.test(next)) {
      setError('Name: 2 bis 32 Zeichen aus a–z, 0–9 und _.')
      return setName(item.name)
    }
    void run(() => (isEmoji ? renameEmoji(item as CustomEmoji, next) : updateSticker(item as Sticker, { name: next })), () => setName(item.name))
  }
  const saveRelated = () => {
    const sticker = item as Sticker
    if (related.trim() === (sticker.emoji ?? '')) return
    void run(() => updateSticker(sticker, { emoji: related.trim() }), () => setRelated(sticker.emoji ?? ''))
  }

  return (
    <li className="rounded-lg border border-line bg-surface px-3 py-2">
      <div className="flex items-center gap-3">
        <img src={mediaUrl(item.url) ?? ''} alt={item.name} loading="lazy" className={`${isEmoji ? 'h-10 w-10' : 'h-16 w-16'} shrink-0 object-contain`} />
        {owner ? (
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            maxLength={32}
            aria-label="Name"
            className={`${inputClass} min-w-0 flex-1 py-1.5`}
          />
        ) : (
          <span className="min-w-0 flex-1 truncate font-medium">:{item.name}:</span>
        )}
        {!isEmoji &&
          (owner ? (
            <input
              value={related}
              onChange={(e) => setRelated(e.target.value)}
              onBlur={saveRelated}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              maxLength={16}
              aria-label="Passendes Emoji"
              placeholder="Emoji"
              className={`${inputClass} w-24 py-1.5`}
            />
          ) : (
            <span className="text-xl">{(item as Sticker).emoji}</span>
          ))}
        {item.animated && <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-accent uppercase">Animiert</span>}
        {owner && (
          <button onClick={onDelete} title="Löschen" aria-label={`${item.name} löschen`} className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-danger/15 hover:text-danger">
            <Trash2 size={16} />
          </button>
        )}
      </div>
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </li>
  )
}

export const EmojisPage = () => <Manager kind="emoji" />
export const StickersPage = () => <Manager kind="sticker" />

/** "Server-Profil": my nickname per space (shown there instead of my display name). */
export function ServerProfilePage() {
  const spaces = useStore((s) => s.spaces)
  const me = useStore((s) => s.me)
  const viewSpace = useViewSpaceId()
  const [spaceId, setSpaceId] = useState<string | null>(null)
  const space = spaces.find((s) => s.id === (spaceId ?? viewSpace)) ?? spaces[0]
  const current = (me && space?.nicknames?.[me.id]) || ''
  const [value, setValue] = useState(current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  // Another space picked, or the nickname changed elsewhere: show what is stored.
  useEffect(() => setValue(current), [current, space?.id])

  if (!space || !me) return <p className="text-sm text-muted">Kein Space gefunden.</p>
  const save = async (nick: string | null) => {
    setBusy(true)
    setError(null)
    setSaved(false)
    const err = await setNickname(space.id, me.id, nick)
    setBusy(false)
    if (err) setError(err)
    else setSaved(true)
  }
  const changed = value.trim() !== current
  return (
    <>
      <h2 className="mb-5 font-display text-xl font-bold">Server-Profil</h2>
      <div className="lm-hero mb-6 rounded-2xl px-6 py-5">
        <div className="font-display text-lg font-bold">Ein Spitzname pro Server</div>
        <p className="mt-1 text-sm text-muted">
          Auf diesem Server sehen alle deinen Spitznamen statt „{displayName(me)}“: im Chat, in der Mitgliederliste und im Sprachkanal. In Direktnachrichten bleibt dein normaler Name.
        </p>
      </div>
      {spaces.length > 1 && (
        <select value={space.id} onChange={(e) => setSpaceId(e.target.value)} className={`${inputClass} mb-4`} aria-label="Space">
          {spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save(value)
        }}
        className="rounded-card border border-line bg-surface p-4"
      >
        <label className="block">
          <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-faint">Spitzname auf {space.name}</span>
          <input
            value={value}
            maxLength={MAX_NICKNAME_LEN}
            onChange={(e) => (setValue(e.target.value), setSaved(false))}
            placeholder={displayName(me)}
            className={`${inputClass} w-full`}
          />
        </label>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button disabled={busy || !changed} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-50">
            Speichern
          </button>
          <button
            type="button"
            disabled={busy || !current}
            onClick={() => void save(null)}
            className="rounded-lg px-3 py-2 text-sm font-medium text-muted hover:text-fg hover:underline disabled:opacity-40 disabled:hover:no-underline"
          >
            Zurücksetzen
          </button>
          {saved && !changed && <span className="text-xs text-success">Gespeichert</span>}
          {error && <span className="text-xs text-danger">{error}</span>}
        </div>
      </form>
    </>
  )
}
