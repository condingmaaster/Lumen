import { Pencil, Play, Plus, Trash2, Upload, X } from 'lucide-react'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { MAX_SOUNDS_PER_SPACE, MAX_SOUND_NAME_LEN } from '../lib/protocol'
import type { Space } from '../lib/protocol'
import {
  ACCEPTED_AUDIO,
  DEFAULT_SOUNDS,
  createSound,
  deleteSound,
  editSound,
  previewSound,
  setJoinSound,
  useSoundboard,
} from '../lib/soundboard'
import { useStore } from '../lib/store'
import { ConfirmDialog } from './Overlay'

// Stable fallback for spaces without loaded sounds (a new [] per render loops the store subscription).
const NO_SOUNDS: never[] = []

const message = (e: unknown) => (e instanceof Error ? e.message : 'Das hat nicht geklappt.')

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="mb-2 mt-8 border-b border-line pb-2 text-xs font-bold uppercase tracking-wider text-muted">{children}</h3>
}

const field = 'rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-sm outline-none focus:border-accent'
const smallButton = 'rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:border-accent/40 hover:text-fg disabled:opacity-50'

/** Local playback prefs: volume and mute, only for this device. */
function LocalPrefs() {
  const { volume, muted, set } = useSoundboard()
  return (
    <>
      <label className="flex items-center gap-4 border-b border-line py-3 text-sm">
        <span className="w-44 shrink-0 font-medium">Soundboard-Lautstärke</span>
        <input
          type="range"
          min={0}
          max={100}
          value={volume}
          onChange={(e) => set({ volume: Number(e.target.value) })}
          className="min-w-0 flex-1 accent-[var(--lm-accent)]"
        />
        <output className="w-10 shrink-0 text-right text-muted tabular-nums">{volume} %</output>
      </label>
      <label className="flex cursor-pointer items-center gap-3 border-b border-line py-3 text-sm">
        <input type="checkbox" checked={muted} onChange={(e) => set({ muted: e.target.checked })} className="h-4 w-4 accent-[var(--lm-accent)]" />
        <span>
          <span className="font-medium">Soundboard auf diesem Gerät stummschalten</span>
          <span className="block text-xs text-muted">Weder Sounds der anderen noch Beitritts-Sounds werden abgespielt.</span>
        </span>
      </label>
    </>
  )
}

/** Picks the personal sound others hear when this user joins a voice channel. */
function JoinSoundPicker() {
  const spaces = useStore((s) => s.spaces)
  const custom = useSoundboard((s) => s.sounds)
  const joinSound = useSoundboard((s) => s.joinSound)
  const [error, setError] = useState<string | null>(null)
  const change = (id: string | null) => {
    setError(null)
    setJoinSound(id).catch((e) => setError(message(e)))
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 py-3">
        <select value={joinSound ?? ''} onChange={(e) => change(e.target.value || null)} className={`${field} min-w-0 flex-1`} aria-label="Beitritts-Sound">
          <option value="">Keiner</option>
          <optgroup label="Standard">
            {DEFAULT_SOUNDS.map((d) => (
              <option key={d.id} value={d.id}>
                {d.emoji} {d.name}
              </option>
            ))}
          </optgroup>
          {spaces
            .filter((sp) => custom[sp.id]?.length)
            .map((sp) => (
              <optgroup key={sp.id} label={sp.name}>
                {custom[sp.id].map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.emoji || '🔊'} {s.name}
                  </option>
                ))}
              </optgroup>
            ))}
        </select>
        <button type="button" disabled={!joinSound} onClick={() => joinSound && previewSound(joinSound)} className={`${smallButton} flex items-center gap-1`}>
          <Play size={12} /> Anhören
        </button>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
    </>
  )
}

function SoundRow({ space, id }: { space: Space; id: string }) {
  const sound = useSoundboard((s) => s.sounds[space.id]?.find((x) => x.id === id))
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const [emoji, setEmoji] = useState('')
  const [volume, setVolume] = useState(100)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!sound) return null
  const startEdit = () => {
    setName(sound.name)
    setEmoji(sound.emoji ?? '')
    setVolume(sound.volume)
    setEditing(true)
  }
  const save = async () => {
    setError(null)
    try {
      await editSound(space.id, sound.id, { name, emoji: emoji.trim() || null, volume })
      setEditing(false)
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <li className="border-b border-line py-2">
      <div className="flex items-center gap-2 text-sm">
        <span className="w-6 shrink-0 text-center text-base">{sound.emoji || '🔊'}</span>
        <span className="min-w-0 flex-1 truncate font-medium">{sound.name}</span>
        <span className="shrink-0 text-xs text-faint tabular-nums">{(sound.duration_ms / 1000).toFixed(1).replace('.', ',')} s · {sound.volume} %</span>
        <button type="button" onClick={() => previewSound(sound.id)} title="Anhören" className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg">
          <Play size={14} />
        </button>
        <button type="button" onClick={startEdit} title="Bearbeiten" className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg">
          <Pencil size={14} />
        </button>
        <button type="button" onClick={() => setConfirm(true)} title="Löschen" className="rounded-lg p-1.5 text-muted hover:bg-danger/10 hover:text-danger">
          <Trash2 size={14} />
        </button>
      </div>
      {editing && (
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-8">
          <input value={emoji} onChange={(e) => setEmoji(e.target.value)} maxLength={8} placeholder="😀" aria-label="Emoji" className={`${field} w-14 text-center`} />
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={MAX_SOUND_NAME_LEN} aria-label="Name" className={`${field} min-w-0 flex-1`} />
          <input type="range" min={0} max={100} value={volume} onChange={(e) => setVolume(Number(e.target.value))} aria-label="Lautstärke" className="w-28 accent-[var(--lm-accent)]" />
          <button type="button" onClick={() => void save()} disabled={!name.trim()} className={smallButton}>
            Speichern
          </button>
          <button type="button" onClick={() => setEditing(false)} title="Abbrechen" className="rounded-lg p-1.5 text-muted hover:text-fg">
            <X size={14} />
          </button>
        </div>
      )}
      {error && <p className="mt-1 pl-8 text-sm text-danger">{error}</p>}
      {confirm && (
        <ConfirmDialog title="Sound löschen" confirmLabel="Löschen" onConfirm={() => deleteSound(space.id, sound.id)} onClose={() => setConfirm(false)}>
          „{sound.name}“ wird für alle aus dem Soundboard entfernt.
        </ConfirmDialog>
      )}
    </li>
  )
}

function SpaceSounds({ space }: { space: Space }) {
  const list = useSoundboard((s) => s.sounds[space.id] ?? NO_SOUNDS)
  const fileRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [name, setName] = useState('')
  const [emoji, setEmoji] = useState('')
  const [volume, setVolume] = useState(100)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const full = list.length >= MAX_SOUNDS_PER_SPACE

  const pick = (f: File | undefined) => {
    setFile(f ?? null)
    setError(null)
    if (f && !name) setName(f.name.replace(/\.[^.]+$/, '').slice(0, MAX_SOUND_NAME_LEN))
  }
  const add = async () => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      await createSound(space.id, file, name.trim(), emoji, volume)
      setFile(null)
      setName('')
      setEmoji('')
      setVolume(100)
      if (fileRef.current) fileRef.current.value = ''
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mb-6">
      <div className="mb-1 flex items-baseline justify-between text-sm">
        <span className="font-semibold">{space.name}</span>
        <span className="text-xs text-muted tabular-nums">
          {list.length} / {MAX_SOUNDS_PER_SPACE}
        </span>
      </div>
      {list.length === 0 ? (
        <p className="py-2 text-sm text-muted">Noch keine eigenen Sounds.</p>
      ) : (
        <ul>
          {list.map((s) => (
            <SoundRow key={s.id} space={space} id={s.id} />
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input ref={fileRef} type="file" accept={ACCEPTED_AUDIO} onChange={(e) => pick(e.target.files?.[0])} disabled={full} className="hidden" />
        <button type="button" disabled={full || busy} onClick={() => fileRef.current?.click()} className={`${smallButton} flex items-center gap-1.5`}>
          <Upload size={13} /> {file ? file.name : 'Datei wählen'}
        </button>
        <input value={emoji} onChange={(e) => setEmoji(e.target.value)} maxLength={8} placeholder="😀" aria-label="Emoji (optional)" className={`${field} w-14 text-center`} />
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={MAX_SOUND_NAME_LEN} placeholder="Name" aria-label="Name" className={`${field} min-w-0 flex-1`} />
        <input type="range" min={0} max={100} value={volume} onChange={(e) => setVolume(Number(e.target.value))} aria-label="Lautstärke" title={`Lautstärke ${volume} %`} className="w-24 accent-[var(--lm-accent)]" />
        <button type="button" disabled={!file || !name.trim() || busy} onClick={() => void add()} className={`${smallButton} flex items-center gap-1`}>
          <Plus size={13} /> Hinzufügen
        </button>
      </div>
      <p className="mt-1.5 text-xs text-faint">MP3, OGG oder WAV · höchstens 512 KB und 5,2 Sekunden.</p>
      {error && <p className="mt-1 text-sm text-danger">{error}</p>}
    </div>
  )
}

/** Soundboard settings: local volume/mute, own join sound and (for space owners) the sound list. */
export function SoundboardSettings() {
  const meId = useStore((s) => s.me?.id)
  // useShallow: a fresh array per call would make React re-render forever.
  const owned = useStore(useShallow((s) => s.spaces.filter((sp) => sp.owner_id === meId)))
  return (
    <>
      <Heading>Soundboard</Heading>
      <LocalPrefs />
      <h4 className="mt-5 text-sm font-semibold">Beitritts-Sound</h4>
      <p className="text-xs text-muted">Alle im Sprachkanal hören ihn, wenn du beitrittst.</p>
      <JoinSoundPicker />
      {owned.length > 0 && (
        <>
          <h4 className="mt-5 mb-3 text-sm font-semibold">Eigene Sounds verwalten</h4>
          {owned.map((sp) => (
            <SpaceSounds key={sp.id} space={sp} />
          ))}
        </>
      )}
    </>
  )
}
