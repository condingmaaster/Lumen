import { useState } from 'react'
import type { FormEvent } from 'react'
import { create } from 'zustand'
import { MAX_NICKNAME_LEN, nicknameIn, setNickname } from '../lib/nicknames'
import { displayName } from '../lib/protocol'
import { useStore } from '../lib/store'
import { inputClass } from './ChannelDialog'
import { Modal, ModalHeader } from './Overlay'

/** Which member's nickname in which space is being edited (menus close before the dialog opens). */
const useNicknameDialog = create<{ target: { spaceId: string; userId: string } | null }>(() => ({ target: null }))

export const openNicknameDialog = (spaceId: string, userId: string) => useNicknameDialog.setState({ target: { spaceId, userId } })
const closeNicknameDialog = () => useNicknameDialog.setState({ target: null })

export function NicknameDialogHost() {
  const target = useNicknameDialog((s) => s.target)
  if (!target) return null
  return <NicknameDialog key={`${target.spaceId}:${target.userId}`} spaceId={target.spaceId} userId={target.userId} onClose={closeNicknameDialog} />
}

/** "Spitzname ändern": input plus "Zurücksetzen"; the gateway decides who may change whose. */
function NicknameDialog({ spaceId, userId, onClose }: { spaceId: string; userId: string; onClose: () => void }) {
  const space = useStore((s) => s.spaces.find((x) => x.id === spaceId))
  const user = useStore((s) => s.users[userId] ?? (s.me?.id === userId ? s.me : undefined))
  const self = useStore((s) => s.me?.id === userId)
  const current = useStore((s) => nicknameIn(s.spaces, spaceId, userId))
  const [value, setValue] = useState(current ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async (nick: string | null) => {
    setBusy(true)
    setError(null)
    const err = await setNickname(spaceId, userId, nick)
    setBusy(false)
    if (err) setError(err)
    else onClose()
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void save(value)
  }
  const name = user ? displayName(user) : 'Mitglied'

  return (
    <Modal onClose={onClose} label="Spitzname ändern">
      <form onSubmit={submit}>
        <ModalHeader
          title="Spitzname ändern"
          subtitle={self ? `So heißt du auf ${space?.name ?? 'diesem Server'}.` : `So heißt ${name} auf ${space?.name ?? 'diesem Server'}.`}
          onClose={onClose}
        />
        <div className="space-y-2 px-5 pb-5">
          <label className="block">
            <span className="mb-2 block text-[11px] font-bold tracking-wider text-faint uppercase">Spitzname</span>
            <input
              autoFocus
              value={value}
              maxLength={MAX_NICKNAME_LEN}
              onChange={(e) => setValue(e.target.value)}
              placeholder={name}
              className={inputClass}
            />
          </label>
          <p className="text-xs text-faint">Leer lassen oder zurücksetzen, damit wieder „{name}“ angezeigt wird. Gilt nur auf diesem Server.</p>
          {error && <p className="text-sm text-danger">{error}</p>}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3">
          <button
            type="button"
            disabled={busy || !current}
            onClick={() => void save(null)}
            className="rounded-lg px-3 py-2 text-sm font-medium text-muted hover:text-fg hover:underline disabled:opacity-40 disabled:hover:no-underline"
          >
            Zurücksetzen
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-muted hover:text-fg hover:underline">
              Abbrechen
            </button>
            <button disabled={busy} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent shadow-glow transition-colors hover:bg-accent-hover disabled:opacity-50">
              Speichern
            </button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
