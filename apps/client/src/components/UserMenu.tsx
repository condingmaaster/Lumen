import { AtSign, Copy, IdCard, MessageCircle, UserRound } from 'lucide-react'
import { openDm } from '../lib/actions'
import type { PublicUser } from '../lib/protocol'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { MenuItem, MenuSeparator, copyText } from './Overlay'

/** Asks the open composer to insert text at its caret (used by "Erwähnen"). */
export const insertIntoComposer = (text: string) => dispatchEvent(new CustomEvent('lumen:insert', { detail: text }))

/** Right-click menu for a user (member list, message author, voice member). */
export function UserMenuItems({ user, close, mention = true }: { user: PublicUser; close: () => void; mention?: boolean }) {
  const meId = useStore((s) => s.me?.id)
  const self = user.id === meId
  return (
    <>
      <MenuItem icon={<UserRound size={16} />} label="Profil" onClick={() => (close(), useUi.getState().openProfile(user.id))} />
      {!self && (
        <MenuItem
          icon={<MessageCircle size={16} />}
          label="Nachricht senden"
          onClick={() => {
            close()
            openDm([user.id])
              .then((dm) => useUi.getState().openHome(dm.id))
              .catch(() => {})
          }}
        />
      )}
      {mention && <MenuItem icon={<AtSign size={16} />} label="Erwähnen" onClick={() => (close(), insertIntoComposer(`@${user.username} `))} />}
      <MenuSeparator />
      <MenuItem icon={<Copy size={16} />} label="Benutzernamen kopieren" onClick={() => (close(), copyText(user.username))} />
      <MenuItem icon={<IdCard size={16} />} label="Benutzer-ID kopieren" onClick={() => (close(), copyText(user.id))} />
    </>
  )
}
