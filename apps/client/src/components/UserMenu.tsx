import { AtSign, Ban, Copy, Eye, EyeOff, IdCard, MessageCircle, PictureInPicture2, Tag, UserCheck, UserPlus, UserRound, UserX } from 'lucide-react'
import { create } from 'zustand'
import { acceptFriend, addFriend, blockUser, openDm, removeFriend, unblockUser } from '../lib/actions'
import { displayName } from '../lib/protocol'
import type { PublicUser } from '../lib/protocol'
import { useStore } from '../lib/store'
import { panelKey, popChat } from '../lib/dock'
import { isMobile } from '../lib/mobile'
import { toast } from '../lib/toast'
import { useUi } from '../lib/ui'
import { canEditNickname, useViewSpaceId } from '../lib/nicknames'
import { openNicknameDialog } from './NicknameDialog'
import { ConfirmDialog, MenuItem, MenuSeparator, copyText } from './Overlay'
import { setIgnored, useIgnored } from '../lib/ignored'

/** "Freund entfernen" / "Blockieren" from a right-click menu ask first; the menu closes before the dialog opens. */
const useFriendConfirm = create<{ ask: { user: PublicUser; what: 'remove' | 'block' } | null }>(() => ({ ask: null }))
const closeFriendConfirm = () => useFriendConfirm.setState({ ask: null })

export function FriendConfirmHost() {
  const ask = useFriendConfirm((s) => s.ask)
  if (!ask) return null
  const name = displayName(ask.user)
  return ask.what === 'remove' ? (
    <ConfirmDialog title={`${name} entfernen`} confirmLabel="Freund entfernen" onConfirm={() => removeFriend(ask.user.id)} onClose={closeFriendConfirm}>
      Willst du <strong className="text-fg">{name}</strong> wirklich aus deiner Freundesliste entfernen?
    </ConfirmDialog>
  ) : (
    <ConfirmDialog title={`${name} blockieren`} confirmLabel="Blockieren" onConfirm={() => blockUser(ask.user)} onClose={closeFriendConfirm}>
      Blockierte Nutzer können dir keine Nachrichten schicken. Eine bestehende Freundschaft wird dabei entfernt.
    </ConfirmDialog>
  )
}

const failed = (e: unknown) => toast(e instanceof Error ? e.message : 'Das hat nicht geklappt.', { kind: 'error' })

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
      {!isMobile() && <MenuItem icon={<PictureInPicture2 size={16} />} label="Profil als Fenster" onClick={() => (close(), popChat(panelKey('profile', user.id)))} />}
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
      {!self && !user.bot && <FriendMenuItems user={user} close={close} />}
      <MenuSeparator />
      <MenuItem icon={<Copy size={16} />} label="Benutzernamen kopieren" onClick={() => (close(), copyText(user.username))} />
      <MenuItem icon={<IdCard size={16} />} label="Benutzer-ID kopieren" onClick={() => (close(), copyText(user.id))} />
    </>
  )
}

/** Friend and block entries for someone else (user menu, 1:1 DM row). */
export function FriendMenuItems({ user, close }: { user: PublicUser; close: () => void }) {
  const friend = useStore((s) => s.friends[user.id]?.kind)
  const ignored = useIgnored((s) => s.ids.includes(user.id))
  const confirm = (what: 'remove' | 'block') => (close(), useFriendConfirm.setState({ ask: { user, what } }))
  return (
    <>
      <MenuSeparator />
      {friend === 'friend' ? (
        <MenuItem icon={<UserX size={16} />} label="Freund entfernen" onClick={() => confirm('remove')} />
      ) : friend === 'incoming' ? (
        <MenuItem icon={<UserCheck size={16} />} label="Freundschaftsanfrage annehmen" onClick={() => (close(), acceptFriend(user.id).catch(failed))} />
      ) : friend === 'outgoing' ? (
        <MenuItem icon={<UserX size={16} />} label="Anfrage zurückziehen" onClick={() => (close(), removeFriend(user.id).catch(failed))} />
      ) : friend !== 'blocked' ? (
        <MenuItem
          icon={<UserPlus size={16} />}
          label="Freund hinzufügen"
          onClick={() => (close(), addFriend(user.username).then(() => toast('Freundschaftsanfrage gesendet', { kind: 'ok', ttl: 2200 }), failed))}
        />
      ) : null}
      {friend !== 'blocked' &&
        (ignored ? (
          <MenuItem icon={<Eye size={16} />} label="Nicht mehr ignorieren" onClick={() => (close(), setIgnored(user.id, false))} />
        ) : (
          <MenuItem
            icon={<EyeOff size={16} />}
            label="Ignorieren"
            onClick={() => (close(), setIgnored(user.id, true), toast(`${displayName(user)} wird ignoriert: Nachrichten eingeklappt, keine Benachrichtigungen. Nur auf diesem Gerät, sie merken nichts.`, { kind: 'ok' }))}
          />
        ))}
      {friend === 'blocked' ? (
        <MenuItem icon={<Ban size={16} />} label="Blockierung aufheben" onClick={() => (close(), unblockUser(user.id).catch(failed))} />
      ) : (
        <MenuItem icon={<Ban size={16} />} label="Blockieren" danger onClick={() => confirm('block')} />
      )}
    </>
  )
}
