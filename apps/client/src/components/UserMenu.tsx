import { AtSign, Copy, IdCard, MessageCircle, Tag, UserRound } from 'lucide-react'
import { openDm } from '../lib/actions'
import type { PublicUser } from '../lib/protocol'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { canEditNickname, useViewSpaceId } from '../lib/nicknames'
import { openNicknameDialog } from './NicknameDialog'
import { MenuItem, MenuSeparator, copyText } from './Overlay'

/** Asks the open composer to insert text at its caret (used by "Erwähnen"). */
export const insertIntoComposer = (text: string) => dispatchEvent(new CustomEvent('lumen:insert', { detail: text }))

/** Right-click menu for a user (member list, message author, voice member). */
export function UserMenuItems({ user, close, mention = true }: { user: PublicUser; close: () => void; mention?: boolean }) {
  const meId = useStore((s) => s.me?.id)
  const self = user.id === meId
  const spaceId = useViewSpaceId()
  const space = useStore((s) => (spaceId ? s.spaces.find((x) => x.id === spaceId) : undefined))
  const nick = !!spaceId && canEditNickname(space, meId, user.id)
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
      {nick && <MenuItem icon={<Tag size={16} />} label="Spitzname ändern" onClick={() => (close(), openNicknameDialog(spaceId!, user.id))} />}
      {mention && <MenuItem icon={<AtSign size={16} />} label="Erwähnen" onClick={() => (close(), insertIntoComposer(`@${user.username} `))} />}
      <MenuSeparator />
      <MenuItem icon={<Copy size={16} />} label="Benutzernamen kopieren" onClick={() => (close(), copyText(user.username))} />
      <MenuItem icon={<IdCard size={16} />} label="Benutzer-ID kopieren" onClick={() => (close(), copyText(user.id))} />
    </>
  )
}
