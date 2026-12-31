import { Bookmark, CheckCheck, Copy, Eye, EyeOff, Folder, FolderMinus, FolderPlus, HeadphoneOff, MessageCircle, PictureInPicture2, Plus, Search, Smile, Tag } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { HTMLAttributes, ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useBookmarks } from '../lib/bookmarks'
import { settleMentionsRead, useMentionsInbox, useMentionsRead } from '../lib/mentionsInbox'
import type { MentionEntry } from '../lib/mentionsInbox'
import { FOLDER_COLORS, addToFolder, dissolveFolder, folderOf, mergeServers, recolorFolder, removeFromFolder, renameFolder, toggleFolder, useServerFolders } from '../lib/serverFolders'
import type { ServerFolder } from '../lib/serverFolders'
import { motionOk, play, springFrames } from '../lib/anim'
import { mediaUrl } from '../lib/connection'
import { muteFor, toggleHideMuted, unmute, useHiddenChannels, useHideMuted, useMuted } from '../lib/muted'
import { useIgnored } from '../lib/ignored'
import { replay } from '../lib/fx'
import { moveId, moveInScope, setOrder, sortedCategories, useOrder, useOrdered } from '../lib/order'
import type { Target } from '../lib/order'
import { useReorder } from '../lib/reorder'
import type { Space } from '../lib/protocol'
import { openQuickList } from '../lib/quickList'
import { useFriendNicks } from '../lib/friendNicks'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { Badge, GroupIcon, dmTitle } from './DmList'
import { UserAvatar } from './Avatar'
import { markRead } from '../lib/actions'
import { InviteItem, MUTE_TIMES, markSpaceRead, NotifyLevelItems, untilText } from './ChannelSidebar'
import { MenuItem, MenuSeparator, Portal, copyText, useContextMenu } from './Overlay'
import { ChannelDialog } from './ChannelDialog'
import { useSwitcher } from './QuickSwitcher'
import { dockFromList } from './dockParts'
import { panelKey, popChat } from '../lib/dock'
import { isMobile } from '../lib/mobile'
import { EdgePill, useUnreadEdges } from './UnreadPills'
import { linkTarget } from '../lib/links'

function RailButton({
  label,
  active,
  unread,
  badge,
  onClick,
  onContextMenu,
  disabled,
  className = '',
  has,
  pulse,
  sortProps,
  intentSpace,
  children,
}: {
  label: string
  active?: boolean
  unread?: boolean
  badge?: number
  onClick?: () => void
  onContextMenu?: (e: React.MouseEvent) => void
  disabled?: boolean
  className?: string
  /** Lit state (the bookmark when the open chat holds a saved message). */
  has?: boolean
  /** A counter: every change plays a short pulse on the button. */
  pulse?: number
  /** A server: Vorausladen fetches the channel last open there when the pointer heads for it. */
  intentSpace?: string
  /** Drag-and-drop props for a movable entry (servers). */
  sortProps?: HTMLAttributes<HTMLDivElement>
  children: ReactNode
}) {
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (pulse && btn.current) replay(btn.current, 'lm-bm-pulse')
  }, [pulse])
  return (
    <div
      {...sortProps}
      data-unread={(unread && !active) || undefined}
      className="group relative flex w-full justify-center"
      onMouseEnter={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        setTip({ x: r.right + 4, y: r.top + r.height / 2 })
      }}
      onMouseLeave={() => setTip(null)}
    >
      <span
        className={`lm-rail-pill absolute top-1/2 left-0 w-1 -translate-y-1/2 rounded-r-full bg-fg transition-all duration-200 ${
          // The active one is the gliding Steg in ServerRail.
          active ? 'h-0' : unread ? 'h-2 group-hover:h-5' : 'h-0 group-hover:h-5'
        }`}
      />
      <button
        ref={btn}
        aria-label={label}
        onClick={onClick}
        onContextMenu={
          onContextMenu &&
          ((e) => {
            setTip(null)
            onContextMenu(e)
          })
        }
        disabled={disabled}
        data-active={active || undefined}
        data-has={has || undefined}
        data-intent-space={intentSpace}
        className={`${className} lm-rail-btn relative grid h-12 w-12 place-items-center transition-all duration-200 ${
          active
            ? 'rounded-2xl bg-accent text-on-accent neon-glow pixel-edge'
            : disabled
              ? 'cursor-default rounded-3xl bg-surface-2 text-faint'
              : 'rounded-3xl bg-surface-2 text-muted hover:rounded-2xl hover:bg-accent hover:text-on-accent'
        }`}
      >
        <span className="grid h-full w-full place-items-center overflow-hidden rounded-[inherit]">{children}</span>
        <Badge count={badge ?? 0} className="absolute -right-1 -bottom-1 ring-4 ring-[var(--lm-bg)]" />
      </button>
      {tip && (
        <Portal>
          <span
            className="pointer-events-none fixed z-[80] -translate-y-1/2 rounded-lg border border-line bg-elevated px-3 py-1.5 text-sm font-semibold whitespace-nowrap text-fg shadow-xl animate-in"
            style={{ left: tip.x, top: tip.y }}
          >
            {label}
          </span>
        </Portal>
      )}
    </div>
  )
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 3)
    .toUpperCase()

/** Unread messages of a server: its text channels and their threads. A muted server (rail menu) counts none; @mentions still notify. */
function spaceUnread(s: ReturnType<typeof useStore.getState>, space: Space, muted: string[], hidden: string[]) {
  if (muted.includes(space.id)) return 0
  // Channels left out of the list ("Kanäle durchsuchen") count as muted.
  const off = (id: string) => muted.includes(id) || hidden.includes(id)
  let n = 0
  for (const c of space.categories) for (const ch of c.channels) if (ch.kind === 'text' && !off(ch.id)) n += s.unread[ch.id] ?? 0
  // Threads follow their channel's mute.
  for (const t of Object.values(s.threads)) if (t.space_id === space.id && !off(t.parent_id)) n += s.unread[t.id] ?? 0
  return n
}

// A chat read to the end settles its mentions, whenever the unread counts or the mentions change. Not before the
// first "ready" (the counts are empty until then) nor on it (counts and mentions come in one after the other).
useStore.subscribe((s, p) => s.me && p.me && s.unread !== p.unread && settleMentionsRead(s.unread))
useMentionsInbox.subscribe((s, p) => s.items !== p.items && !!useStore.getState().me && settleMentionsRead(useStore.getState().unread))

/**
 * The red number on a server, as in Discord: @mentions (Erwähnungen list) in its channels and threads that are still
 * unread, at most as many as a channel has unread messages. Muted servers keep it: mentions still notify.
 */
function spaceMentions(s: ReturnType<typeof useStore.getState>, space: Space, items: MentionEntry[], readUpTo: Record<string, number>, hidden: string[]) {
  if (!items.length) return 0
  // Hidden channels ("Kanäle durchsuchen") and their threads count as in spaceUnread: not at all.
  const ids = new Set(space.categories.flatMap((c) => c.channels.filter((ch) => !hidden.includes(ch.id)).map((ch) => ch.id)))
  for (const t of Object.values(s.threads)) if (t.space_id === space.id && ids.has(t.parent_id)) ids.add(t.id)
  const per = new Map<string, number>()
  for (const e of items) if (ids.has(e.channelId) && e.at > (readUpTo[e.channelId] ?? 0)) per.set(e.channelId, (per.get(e.channelId) ?? 0) + 1)
  let n = 0
  for (const [id, count] of per) n += Math.min(count, s.unread[id] ?? 0)
  return n
}

function SpaceButton({ space, active, sortProps }: { space: Space; active: boolean; sortProps: HTMLAttributes<HTMLDivElement> }) {
  const muted = useMuted((s) => s.ids)
  const hidden = useHiddenChannels((s) => s.ids)
  const unread = useStore((s) => spaceUnread(s, space, muted, hidden))
  const mentionItems = useMentionsInbox((s) => s.items)
  const readUpTo = useMentionsRead((s) => s.upTo)
  const mentions = useStore((s) => spaceMentions(s, space, mentionItems, readUpTo, hidden))
  const openSpace = useUi((s) => s.openSpace)
  const menu = useContextMenu()
  // "Kanal erstellen" opens the dialog after the menu has closed, so its state lives here.
  const [creating, setCreating] = useState(false)
  const lists = useOrder((s) => s.lists)
  const icon = mediaUrl(space.icon_url)
  return (
    <>
      <RailButton label={mentions ? `${space.name}, ${mentions} Erwähnung${mentions === 1 ? '' : 'en'}` : space.name} active={active} unread={unread > 0} badge={mentions} onClick={() => openSpace(space.id)} onContextMenu={menu.open} sortProps={sortProps} intentSpace={space.id}>
        {icon ? (
          <img src={icon} alt="" className="h-full w-full object-cover" />
        ) : (
          // Themes with banner art show it as the server tile instead of the initials.
          <span className="lm-space-art grid h-full w-full place-items-center">
            <span className="font-display text-base font-bold">{initials(space.name)}</span>
          </span>
        )}
      </RailButton>
      {/* Right click, as in Discord: the server menu without opening the server. */}
      {menu.render((close) => (
        <SpaceMenu space={space} unread={unread} close={close} onCreateChannel={() => setCreating(true)} />
      ))}
      {creating && <ChannelDialog spaceId={space.id} category={sortedCategories(space, lists)[0]} onClose={() => setCreating(false)} />}
    </>
  )
}

/** "In Ordner legen": into one of the folders, a new one, or out of its own. */
function FolderItems({ spaceId, close }: { spaceId: string; close: () => void }) {
  const folders = useServerFolders((s) => s.folders)
  const spaceIds = useStore(useShallow((s) => s.spaces.map((sp) => sp.id)))
  const own = folderOf(folders, spaceId)
  return (
    <>
      {folders
        // A folder whose servers I all left isn't in the rail any more: not offered either.
        .filter((f) => f !== own && f.spaceIds.some((id) => spaceIds.includes(id)))
        .map((f) => (
          <MenuItem key={f.id} icon={<Folder size={16} style={{ color: f.color }} />} label={`In „${f.name}“ legen`} onClick={() => (close(), addToFolder(spaceId, f.id))} />
        ))}
      <MenuItem icon={<FolderPlus size={16} />} label="In neuen Ordner legen" onClick={() => (close(), addToFolder(spaceId, null))} />
      {own && <MenuItem icon={<FolderMinus size={16} />} label={`Aus „${own.name}“ nehmen`} onClick={() => (close(), removeFromFolder(spaceId))} />}
    </>
  )
}

/** A folder in the rail (its colour is #rrggbb, tinted with a hex alpha: Safari 15 has no color-mix): closed, a tile of its servers' icons (a click opens it); open, its servers below its head. */
function FolderGroup({ folder, spaces, activeId, sortItem }: { folder: ServerFolder; spaces: Space[]; activeId: string | null; sortItem: (id: string) => HTMLAttributes<HTMLDivElement> }) {
  const muted = useMuted((s) => s.ids)
  const hidden = useHiddenChannels((s) => s.ids)
  const unread = useStore((s) => spaces.reduce((n, sp) => n + spaceUnread(s, sp, muted, hidden), 0))
  const mentionItems = useMentionsInbox((s) => s.items)
  const readUpTo = useMentionsRead((s) => s.upTo)
  const mentions = useStore((s) => spaces.reduce((n, sp) => n + spaceMentions(s, sp, mentionItems, readUpTo, hidden), 0))
  const menu = useContextMenu()
  const holdsActive = spaces.some((sp) => sp.id === activeId)
  return (
    <div className="flex w-[56px] shrink-0 flex-col items-center gap-2 rounded-2xl transition-colors" style={folder.open ? { backgroundColor: `${folder.color}29`, paddingBottom: 6 } : undefined}>
      <RailButton
        label={folder.open ? `${folder.name} (zuklappen)` : `${folder.name}: ${spaces.slice(0, 5).map((sp) => sp.name).join(', ')}${spaces.length > 5 ? ` und ${spaces.length - 5} weitere` : ''}`}
        active={!folder.open && holdsActive}
        unread={!folder.open && unread > 0}
        badge={folder.open ? 0 : mentions}
        onClick={() => toggleFolder(folder.id)}
        onContextMenu={menu.open}
        // Closed, the folder is dragged as a whole by its first server (ServerRail moveServer).
        sortProps={folder.open ? undefined : sortItem(spaces[0].id)}
      >
        {folder.open ? (
          <Folder size={24} style={{ color: folder.color }} fill="currentColor" fillOpacity={0.35} />
        ) : (
          <span className="grid h-full w-full grid-cols-2 place-content-center gap-0.5 p-1.5" style={{ backgroundColor: `${folder.color}4d` }}>
            {spaces.slice(0, 4).map((sp) => {
              const icon = mediaUrl(sp.icon_url)
              return icon ? (
                <img key={sp.id} src={icon} alt="" className="aspect-square w-full rounded-md object-cover" />
              ) : (
                <span key={sp.id} className="grid aspect-square w-full place-items-center rounded-md bg-surface-2 text-[8px] font-bold">
                  {initials(sp.name).slice(0, 2)}
                </span>
              )
            })}
          </span>
        )}
      </RailButton>
      {folder.open && spaces.map((sp) => <SpaceButton key={sp.id} space={sp} active={sp.id === activeId} sortProps={sortItem(sp.id)} />)}
      {menu.render((close) => (
        <FolderMenu folder={folder} spaces={spaces} unread={unread} close={close} />
      ))}
    </div>
  )
}

function FolderMenu({ folder, spaces, unread, close }: { folder: ServerFolder; spaces: Space[]; unread: number; close: () => void }) {
  const [name, setName] = useState(folder.name)
  const done = () => (renameFolder(folder.id, name), close())
  return (
    <>
      <div className="px-1.5 pt-1 pb-1.5">
        <input
          value={name}
          autoFocus
          maxLength={40}
          aria-label="Ordnername"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && done()}
          onBlur={() => renameFolder(folder.id, name)}
          className="w-full rounded-md border border-line bg-surface px-2 py-1 text-sm text-fg outline-none focus:border-accent"
        />
      </div>
      <div className="flex flex-wrap gap-1.5 px-2 pb-2" role="group" aria-label="Ordnerfarbe">
        {FOLDER_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`Farbe ${c}`}
            aria-pressed={folder.color === c}
            onClick={() => recolorFolder(folder.id, c)}
            className={`h-5 w-5 rounded-full ring-offset-2 ring-offset-[var(--lm-elevated)] ${folder.color === c ? 'ring-2 ring-fg' : ''}`}
            style={{ backgroundColor: c }}
          />
        ))}
      </div>
      <MenuSeparator />
      {unread > 0 && <MenuItem icon={<CheckCheck size={16} />} label="Alle als gelesen markieren" onClick={() => (close(), spaces.forEach(markSpaceRead))} />}
      <MenuItem icon={<FolderMinus size={16} />} label="Ordner auflösen" onClick={() => (close(), dissolveFolder(folder.id))} />
    </>
  )
}

/** The rail's right-click menu for a server. */
function SpaceMenu({ space, unread, close, onCreateChannel }: { space: Space; unread: number; close: () => void; onCreateChannel: () => void }) {
  const openSpace = useUi((s) => s.openSpace)
  const isOwner = useStore((s) => s.me?.id === space.owner_id)
  const settings = (page: 'server-profile' | 'emojis') => {
    close()
    openSpace(space.id)
    useUi.getState().openSettings(page)
  }
  const hideMuted = useHideMuted((s) => s.spaces.includes(space.id))
  const muted = useMuted((s) => s.ids.includes(space.id))
  const mutedUntil = useMuted((s) => s.until[space.id])
  // "Server stummschalten" first asks how long, in place of the menu (as for channels).
  const [muteChoice, setMuteChoice] = useState(false)
  if (muteChoice)
    return (
      <>
        <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-bold tracking-wider text-faint uppercase">Server stummschalten für</p>
        {MUTE_TIMES.map(([label, ms]) => (
          <MenuItem key={label} icon={<HeadphoneOff size={16} />} label={label} onClick={() => (close(), muteFor(space.id, ms))} />
        ))}
      </>
    )
  return (
    <>
      <InviteItem close={close} />
      {isOwner && space.categories.length > 0 && <MenuItem icon={<Plus size={16} />} label="Kanal erstellen" onClick={() => (close(), onCreateChannel())} />}
      {unread > 0 && <MenuItem icon={<CheckCheck size={16} />} label="Als gelesen markieren" onClick={() => (close(), markSpaceRead(space))} />}
      <MenuItem
        icon={<HeadphoneOff size={16} />}
        label={muted ? 'Stummschaltung aufheben' : 'Server stummschalten …'}
        hint={muted && mutedUntil ? <span className="shrink-0 text-xs opacity-70">bis {untilText(mutedUntil)}</span> : undefined}
        onClick={() => (muted ? (close(), unmute(space.id)) : setMuteChoice(true))}
      />
      <MenuItem
        icon={hideMuted ? <Eye size={16} /> : <EyeOff size={16} />}
        label={hideMuted ? 'Stummgeschaltete Kanäle zeigen' : 'Stummgeschaltete Kanäle verbergen'}
        onClick={() => (close(), toggleHideMuted(space.id))}
      />
      <MenuSeparator />
      <NotifyLevelItems spaceId={space.id} close={close} />
      <MenuSeparator />
      <MenuItem icon={<Tag size={16} />} label="Server-Profil bearbeiten" onClick={() => settings('server-profile')} />
      <MenuItem icon={<Smile size={16} />} label="Emojis und Sticker" onClick={() => settings('emojis')} />
      <MenuSeparator />
      <FolderItems spaceId={space.id} close={close} />
      <MenuSeparator />
      {!isMobile() && <MenuItem icon={<PictureInPicture2 size={16} />} label="Kanäle als Fenster (nebenher)" onClick={() => (close(), popChat(panelKey('channels', space.id)))} />}
      <MenuItem icon={<Copy size={16} />} label="Server-ID kopieren" onClick={() => (close(), copyText(space.id))} />
    </>
  )
}

/**
 * The gold Steg beside the active entry (A3): one bar for the whole rail that glides to the new entry
 * on a spring and stretches on the way. A switch mid-glide starts from where the bar is.
 */
function useSteg() {
  const nav = useRef<HTMLElement>(null)
  const bar = useRef<HTMLSpanElement>(null)
  const at = useRef<number | null>(null)
  useLayoutEffect(() => {
    const box = nav.current
    const el = bar.current
    if (!box || !el) return
    const btn = box.querySelector<HTMLElement>('.lm-rail-btn[data-active]')
    if (!btn) {
      el.style.opacity = '0'
      at.current = null
      return
    }
    // Reads first: where the bar is drawn now (mid-glide too), then where it belongs.
    // Centres, so a bar stretched mid-glide is measured right.
    const base = box.getBoundingClientRect().top - box.scrollTop
    const b = el.getBoundingClientRect()
    const r = btn.getBoundingClientRect()
    const shown = b.top + b.height / 2 - base - el.offsetHeight / 2
    const top = Math.round(r.top + r.height / 2 - base - el.offsetHeight / 2)
    if (at.current === top) return
    const before = at.current
    at.current = top
    el.style.opacity = ''
    el.style.transform = `translateY(${top}px)`
    if (before === null || !motionOk()) return
    const from = shown - top
    if (Math.abs(from) < 1) return
    const { frames, duration } = springFrames(
      (t) => ({ transform: `translateY(${top + from * (1 - t)}px) scaleY(${1 + 0.9 * Math.sin(Math.PI * Math.min(1, t))})` }),
      { stiffness: 300, damping: 26 },
    )
    play(el, frames, { duration, easing: 'linear', key: 'steg' })
  })
  return { nav, bar }
}

/**
 * A server moved in the rail. A closed folder moves as a whole (its head carries its first server); a server moved
 * next to one in an open folder joins that folder, one moved out of its open folder leaves it.
 */
function moveServer(ids: string[], id: string, target: Target) {
  const folders = useServerFolders.getState().folders
  const mine = folderOf(folders, id)
  const there = folderOf(folders, target.id)
  // After a closed folder (its head carries its first server) means after all its hidden servers too.
  if (there && !there.open && there !== mine && target.after) target = { id: ids.filter((x) => there.spaceIds.includes(x)).at(-1) ?? target.id, after: true }
  if (mine && !mine.open) {
    if (mine === there) return
    const members = ids.filter((x) => mine.spaceIds.includes(x))
    let next = ids
    let at = target
    for (const m of members) {
      next = moveId(next, m, at)
      at = { id: m, after: true }
    }
    return setOrder('servers', next)
  }
  moveInScope('servers', ids, id, target)
  if (there?.open && there !== mine) addToFolder(id, there.id)
  else if (mine && mine !== there) removeFromFolder(id)
}

const RAIL_DMS = 5

/** A conversation with unread messages in the rail: its picture with the count; a click opens it. */
function UnreadDm({ id }: { id: string }) {
  const dm = useStore((s) => s.dms[id])
  const count = useStore((s) => s.unread[id] ?? 0)
  const me = useStore((s) => s.me)
  const menu = useContextMenu()
  useFriendNicks((f) => f.nicks) // the title shows private nicknames
  if (!dm) return null
  const title = dmTitle(dm, me)
  return (
    <div className="animate-in w-full">
      <RailButton
        label={`${title}, ${count} ungelesen`}
        badge={count}
        unread
        onClick={() => {
          useUi.getState().openHome(id)
          if (isMobile()) useUi.getState().setMobileMain(true)
        }}
        onContextMenu={menu.open}
      >
        {dm.kind === 'dm' && dm.recipients[0] ? <UserAvatar user={dm.recipients[0]} size={48} /> : <GroupIcon dm={dm} size={48} />}
      </RailButton>
      {menu.render((close) => (
        <MenuItem icon={<CheckCheck size={16} />} label="Als gelesen markieren" onClick={() => (close(), markRead(id))} />
      ))}
    </div>
  )
}

export function ServerRail() {
  // Servers in this device's own order (drag them, or Alt+Shift+↑/↓); new servers join at the end.
  const spaces = useOrdered('servers', useStore((s) => s.spaces), (s) => s.id, 'end')
  const ids = spaces.map((s) => s.id)
  // Pulled into the middle, a server docks the channel last open there (or opens it as a window).
  const sort = useReorder({ group: 'servers', ids, onMove: (id, target) => moveServer(ids, id, target), onMerge: mergeServers, onDock: dockFromList((id) => useUi.getState().lastChannel[id]), dockable: (id) => !!useUi.getState().lastChannel[id] })
  const view = useUi((s) => s.view)
  const activeId = view.kind === 'space' ? view.spaceId : null
  const folders = useServerFolders((s) => s.folders)
  const openHome = useUi((s) => s.openHome)
  // DM unread total + incoming friend requests on the home button.
  const muted = useMuted((s) => s.ids)
  const ignored = useIgnored((s) => s.ids)
  // As in Discord: conversations with unread messages show their pictures under the home button (newest first);
  // the home button counts only the ones that did not fit, plus friend requests. Blocked and ignored people do not show up.
  const unreadDms = useStore(
    useShallow((s) =>
      Object.values(s.dms)
        .filter((d) => (s.unread[d.id] ?? 0) > 0 && !muted.includes(d.id) && !(d.kind === 'dm' && (s.friends[d.recipients[0]?.id]?.kind === 'blocked' || ignored.includes(d.recipients[0]?.id))))
        .sort((a, b) => (b.last_message_at ?? 0) - (a.last_message_at ?? 0))
        .map((d) => d.id),
    ),
  )
  const railDms = unreadDms.slice(0, RAIL_DMS)
  const dmUnread = useStore((s) => unreadDms.slice(RAIL_DMS).reduce((n, id) => n + (s.unread[id] ?? 0), 0))
  const incoming = useStore((s) => Object.values(s.friends).filter((f) => f.kind === 'incoming').length)
  // Saved messages (this device): the count sits on the bookmark, and it lights up when this chat holds one.
  // Only ones the list can show (not from a space left since or a thread that isn't loaded).
  const savedItems = useBookmarks((s) => s.items)
  const saved = useStore((s) => Object.values(savedItems).filter((b) => linkTarget(s, b.channelId)).length)
  const pulse = useBookmarks((s) => s.pulse)
  const here = useBookmarks((s) => {
    const id = view.kind === 'home' ? view.dmId : view.channelId
    return !!id && Object.values(s.items).some((b) => b.channelId === id)
  })

  const { nav, bar } = useSteg()
  const { edge, go } = useUnreadEdges(nav)

  return (
    <nav ref={nav} className="lm-rail glass relative flex w-[72px] shrink-0 flex-col items-center gap-2 overflow-y-auto border-r border-line bg-rail py-3">
      <span ref={bar} aria-hidden="true" className="lm-rail-pill lm-steg pointer-events-none absolute top-0 left-0 h-10 w-1 rounded-r-full bg-fg" />
      {/* Unread servers out of sight: a pill at that edge (sticky, so it stays while the rail scrolls). */}
      {edge.up && (
        <div className="pointer-events-none sticky top-0 z-20 -mb-2 h-0 w-full">
          <div className="absolute inset-x-0 top-0 flex">
            <EdgePill dir="up" label="Neu" onClick={() => go('up')} />
          </div>
        </div>
      )}
      <RailButton
        label="Direktnachrichten"
        active={view.kind === 'home'}
        badge={dmUnread + incoming}
        onClick={() => {
          openHome(view.kind === 'home' ? null : useUi.getState().lastDm)
          useUi.getState().setMobileMain(false)
        }}
      >
        <MessageCircle size={24} className="lm-logo" />
      </RailButton>
      {railDms.map((id) => (
        <UnreadDm key={id} id={id} />
      ))}
      <div className="my-0.5 h-0.5 w-8 rounded-full bg-line" />
      {spaces.map((sp) => {
        const folder = folderOf(folders, sp.id)
        if (!folder) return <SpaceButton key={sp.id} space={sp} active={activeId === sp.id} sortProps={sort.item(sp.id)} />
        // The folder stands where its first server is; its other servers show inside it.
        if (spaces.find((x) => folder.spaceIds.includes(x.id)) !== sp) return null
        return <FolderGroup key={`folder:${folder.id}`} folder={folder} spaces={spaces.filter((x) => folder.spaceIds.includes(x.id))} activeId={activeId} sortItem={sort.item} />
      })}
      <div className="my-0.5 h-0.5 w-8 rounded-full bg-line" />
      <RailButton label="Gemerkt" badge={saved} has={here} pulse={pulse} className="lm-bm" onClick={() => openQuickList('bookmarks')}>
        <Bookmark size={21} />
      </RailButton>
      <RailButton label="Suchen (Strg+K)" onClick={() => useSwitcher.getState().set(true)}>
        <Search size={21} />
      </RailButton>
      {edge.down && (
        <div className="pointer-events-none sticky bottom-0 z-20 -mt-2 h-0 w-full">
          <div className="absolute inset-x-0 bottom-0 flex">
            <EdgePill dir="down" label="Neu" onClick={() => go('down')} />
          </div>
        </div>
      )}
    </nav>
  )
}
