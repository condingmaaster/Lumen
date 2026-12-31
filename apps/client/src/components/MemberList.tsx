import { ChevronRight, Crown, PanelRight, PictureInPicture2, UserMinus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { ensureUser, removeGroupMember } from '../lib/actions'
import type { DmChannel, PublicUser, Space } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { useFlipList } from '../lib/navFx'
import { useFriendNicks } from '../lib/friendNicks'
import { useStore } from '../lib/store'
import { dmKeyOf, dockable } from './dockParts'
import { useUi } from '../lib/ui'
import { dockChat, panelKey, popChat } from '../lib/dock'
import { nameColorVars, nameplateOf, useLiveUser } from '../lib/cosmetics'
import { UserAvatar } from './Avatar'
import { Nameplate, StyledName } from './Cosmetics'
import { ConfirmDialog, useContextMenu } from './Overlay'
import { UserMenuItems } from './UserMenu'
import { useIsMobile } from '../lib/mobile'
import { load, save } from '../lib/storage'

/**
 * Space members: READY seeds `users` with every space member; new members arrive as `user_update`.
 * Every verified user is a space member in phase 1, so all known users are listed.
 */
export function SpaceMemberList({ space, fill }: { space: Space; fill?: boolean }) {
  const presenceIds = useStore(useShallow((s) => Object.keys(s.presences)))
  const users = useStore((s) => s.users)
  const me = useStore((s) => s.me)
  useEffect(() => presenceIds.forEach(ensureUser), [presenceIds])
  const members = useMemo(() => {
    const ids = new Set([...presenceIds, ...Object.keys(users)])
    if (me) ids.add(me.id)
    return [...ids].map((id) => users[id]).filter((u): u is PublicUser => !!u)
  }, [presenceIds, users, me])
  return <Grouped users={members} ownerId={space.owner_id} spaceId={space.id} fill={fill} />
}

export function GroupMemberList({ dm, fill }: { dm: DmChannel; fill?: boolean }) {
  const me = useStore((s) => s.me)
  const members = useMemo(() => (me ? [me, ...dm.recipients] : dm.recipients), [me, dm.recipients])
  return <Grouped users={members} ownerId={dm.owner_id} dm={dm} fill={fill} />
}

// "Online" / "Offline" folded away by a click on the heading; one choice for every list on this device.
type Fold = { online?: boolean; offline?: boolean }
const FOLD_KEY = 'lumen.members.fold'
const readFold = (): Fold => ((v) => (v && typeof v === 'object' ? (v as Fold) : {}))(load<unknown>(FOLD_KEY, null))
// A store, not component state: the side list and a docked or popped-out one fold together.
const useFold = create<Fold>(readFold)
const flipFold = (k: keyof Fold) => {
  useFold.setState((f) => ({ [k]: !f[k] }))
  const f = useFold.getState()
  save(FOLD_KEY, f.online || f.offline ? { online: f.online, offline: f.offline } : null)
}

/** Presence and member changes re-sort the list: note the rows' places just before (A8). */
const beforeMembers = (cb: () => void) => useStore.subscribe((s, p) => (s.presences !== p.presences || s.users !== p.users) && cb())

function Grouped({ users, ownerId, dm, spaceId, fill }: { users: PublicUser[]; ownerId: string | null; dm?: DmChannel; spaceId?: string; fill?: boolean }) {
  const presences = useStore((s) => s.presences)
  const nicknames = useStore((s) => (spaceId ? s.spaces.find((x) => x.id === spaceId)?.nicknames : undefined))
  const friendNicks = useFriendNicks((f) => f.nicks)
  const { online, offline } = useMemo(() => {
    const name = (u: PublicUser) => nicknames?.[u.id] || displayName(u)
    const sorted = [...users].sort((a, b) => name(a).localeCompare(name(b), 'de'))
    const isOn = (u: PublicUser) => (presences[u.id]?.status ?? 'offline') !== 'offline'
    return { online: sorted.filter(isOn), offline: sorted.filter((u) => !isOn(u)) }
    // friendNicks: displayName reads them, a change re-sorts and re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [users, presences, nicknames, friendNicks])
  // Someone who goes online or offline glides to the new place instead of jumping (A8).
  const fold = useFold()
  const box = useRef<HTMLElement>(null)
  useFlipList(box, `${online.map((u) => u.id).join()}|${offline.map((u) => u.id).join()}`, beforeMembers)

  return (
    <aside
      ref={box}
      className={
        fill
          ? 'lm-members min-h-0 min-w-0 flex-1 overflow-y-auto bg-sidebar px-2 pt-3 pb-6'
          : 'lm-members glass hidden w-60 shrink-0 overflow-y-auto border-l border-line bg-sidebar px-2 pt-4 pb-6 min-[1061px]:block'
      }
    >
      {(spaceId || dm) && !fill && <MembersDockButtons id={spaceId ?? dm!.id} />}
      {dm && <Heading count={users.length} className="mb-3">Mitglieder</Heading>}
      {online.length > 0 && (
        <Heading count={online.length} folded={!!fold.online} onToggle={() => flipFold('online')}>
          Online
        </Heading>
      )}
      {!fold.online && online.map((u) => (
        <MemberRow key={u.id} user={u} owner={u.id === ownerId} dm={dm} spaceId={spaceId} />
      ))}
      {offline.length > 0 && (
        <Heading count={offline.length} className={online.length ? 'mt-5' : ''} folded={!!fold.offline} onToggle={() => flipFold('offline')}>
          Offline
        </Heading>
      )}
      {!fold.offline && offline.map((u) => (
        <MemberRow key={u.id} user={u} owner={u.id === ownerId} dm={dm} spaceId={spaceId} dim />
      ))}
    </aside>
  )
}

/**
 * The member list at the side (of a server or a group; the profile of a DM) docks or pops out like a chat
 * (it then leaves the side column).
 */
export function MembersDockButtons({ id, what = 'Mitgliederliste', className = '-mt-2 mb-1' }: { id: string; what?: string; className?: string }) {
  const key = panelKey('members', id)
  const away = () => useUi.setState({ showMembers: false, membersDrawer: false })
  if (useIsMobile()) return null
  return (
    <div className={`lm-members-dock flex justify-end gap-0.5 ${className}`}>
      <button type="button" className="lm-win-btn" title={`${what} rechts andocken`} aria-label={`${what} rechts andocken`} onClick={() => (dockChat(key, 'right'), away())}>
        <PanelRight size={14} />
      </button>
      <button type="button" className="lm-win-btn" title={`${what} als Fenster öffnen`} aria-label={`${what} als Fenster öffnen`} onClick={() => (popChat(key), away())}>
        <PictureInPicture2 size={14} />
      </button>
    </div>
  )
}

function Heading({
  children,
  count,
  className = '',
  folded,
  onToggle,
}: {
  children: React.ReactNode
  count: number
  className?: string
  /** With onToggle the heading is a button that folds its rows away (as a channel category). */
  folded?: boolean
  onToggle?: () => void
}) {
  const badge = <span className="rounded-full bg-surface-2 px-1.5 text-[10px] leading-4 font-semibold tracking-normal tabular-nums">{count}</span>
  const look = `lm-member-head mb-1 flex items-center gap-1.5 px-2 text-[11px] font-bold tracking-wider text-faint uppercase ${className}`
  if (!onToggle)
    return (
      <h3 className={look}>
        {children}
        {badge}
      </h3>
    )
  return (
    <h3 className={look}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!folded}
        title={folded ? 'Aufklappen' : 'Zuklappen'}
        className="-mx-1 flex items-center gap-1.5 rounded px-1 uppercase hover:text-muted"
      >
        <ChevronRight size={12} className={`-ml-1 shrink-0 transition-transform ${folded ? '' : 'rotate-90'}`} />
        {children}
        {badge}
      </button>
    </h3>
  )
}

function MemberRow({ user, owner, dim, dm, spaceId }: { user: PublicUser; owner: boolean; dim?: boolean; dm?: DmChannel; spaceId?: string }) {
  const custom = useStore((s) => s.presences[user.id]?.custom_status)
  const meId = useStore((s) => s.me?.id)
  const openPopout = useUi((s) => s.openPopout)
  const [confirm, setConfirm] = useState(false)
  const canKick = !!dm && dm.kind === 'group_dm' && dm.owner_id === meId && user.id !== meId
  const menu = useContextMenu()
  const plated = !!nameplateOf(useLiveUser(user))
  return (
    <div data-flip-id={user.id} className="group relative">
      {menu.render((close) => (
        <UserMenuItems user={user} close={close} />
      ))}
      <button
        data-intent-user={user.id}
        {...dockable(() => dmKeyOf(user.id))}
        onClick={(e) => openPopout(user.id, e.currentTarget, 'left')}
        onContextMenu={menu.open}
        data-dim={dim || undefined}
        className={`lm-member flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-[background,opacity] hover:bg-surface-2 hover:opacity-100 ${dim ? 'opacity-45' : ''} ${plated ? 'cz-plated' : ''}`}
      >
        <UserAvatar user={user} size={32} showStatus={!dim} ring="border-app" />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="flex items-center gap-1">
            <StyledName user={user} spaceId={spaceId} className="lm-namec truncate text-[15px] font-medium" style={dim ? undefined : nameColorVars(user.accent_color)} />
            {owner && (
              <span title={dm ? 'Gruppenbesitzer' : 'Space-Besitzer'}>
                <Crown size={13} className="lm-crown shrink-0 text-warning" />
              </span>
            )}
          </div>
          {custom && !dim && <div className="lm-act truncate text-xs text-faint">{custom}</div>}
        </div>
        {/* Last child: the theme styles the avatar as the row's first child; the plate paints behind anyway. */}
        {plated && <Nameplate user={user} />}
      </button>
      {canKick && (
        <button
          onClick={() => setConfirm(true)}
          title="Aus Gruppe entfernen"
          className="absolute top-1/2 right-2 hidden -translate-y-1/2 rounded-md p-1 text-faint group-focus-within:block group-hover:block [@media(hover:none)]:block hover:bg-danger/15 hover:text-danger"
        >
          <UserMinus size={16} />
        </button>
      )}
      {confirm && dm && (
        <ConfirmDialog
          title={`${displayName(user)} entfernen`}
          confirmLabel="Entfernen"
          onConfirm={() => removeGroupMember(dm.id, user.id)}
          onClose={() => setConfirm(false)}
        >
          Willst du <strong className="text-fg">{displayName(user)}</strong> aus der Gruppe entfernen?
        </ConfirmDialog>
      )}
    </div>
  )
}
