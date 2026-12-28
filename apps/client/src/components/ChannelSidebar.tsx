import { CheckCheck, ChevronDown, Copy, Search, HeadphoneOff, Hash, Mail, MessageSquare, MicOff, Pencil, Plus, Settings, Star, Trash2, Users, Video, Volume2 } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { HTMLAttributes } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { markRead, markUnread } from '../lib/actions'
import { useDrafts } from '../lib/drafts'
import { toggleFavorite, useFavorites } from '../lib/favorites'
import { toggleMuted, useMuted } from '../lib/muted'
import type { Category, Channel, Space, VoiceState } from '../lib/protocol'
import { reducedMotion } from '../lib/motion'
import { categoriesScope, channelsScope, moveInScope, sortedCategories, sortedChannels, useOrder } from '../lib/order'
import { useReorder } from '../lib/reorder'
import { saverOn } from '../lib/saver'
import { load, save } from '../lib/storage'
import { displayName } from '../lib/protocol'
import { useStore, voiceIn } from '../lib/store'
import { useUi } from '../lib/ui'
import { useVoice } from '../lib/voice'
import { UserAvatar } from './Avatar'
import { Badge, DmList } from './DmList'
import { UserBar } from './UserBar'
import { VoicePanel } from './voice/VoicePanel'
import { ChannelDialog, DeleteChannelDialog } from './ChannelDialog'
import { useSwitcher } from './QuickSwitcher'
import { Floating, MenuItem, MenuPanel, MenuSeparator, copyText, useAnchor, useContextMenu } from './Overlay'

function SidebarFrame({ header, children }: { header: React.ReactNode; children: React.ReactNode }) {
  return (
    <aside className="lm-sidebar glass flex w-60 shrink-0 flex-col border-r border-line bg-sidebar">
      {header}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">{children}</div>
      <VoicePanel />
      <UserBar />
    </aside>
  )
}

// ---------- Home (DMs) ----------

export function HomeSidebar() {
  const view = useUi((s) => s.view)
  const openHome = useUi((s) => s.openHome)
  const incoming = useStore((s) => Object.values(s.friends).filter((f) => f.kind === 'incoming').length)
  const friendsActive = view.kind === 'home' && view.dmId === null
  return (
    <SidebarFrame
      header={
        <header className="flex h-12 shrink-0 items-center border-b border-line px-2.5 shadow-sm">
          <button
            onClick={() => useSwitcher.getState().set(true)}
            className="flex w-full items-center gap-2 rounded-lg border border-line bg-app/50 px-2.5 py-1.5 text-left text-[13px] text-faint transition-colors hover:border-accent/30 hover:text-muted"
          >
            <Search size={14} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">Unterhaltung finden</span>
            <span className="lm-kbd">Strg K</span>
          </button>
        </header>
      }
    >
      <button
        onClick={() => {
          openHome(null)
          useUi.getState().setMobileMain(true)
        }}
        className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-[15px] font-medium transition-colors ${
          friendsActive ? 'bg-accent-soft text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg'
        }`}
      >
        <Users size={22} />
        <span className="flex-1 text-left">Freunde</span>
        {incoming > 0 && <Badge count={incoming} />}
      </button>
      <DmList />
    </SidebarFrame>
  )
}

// ---------- Space ----------

export function SpaceSidebar({ space }: { space: Space }) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => load('lumen.collapsed', {}))
  const view = useUi((s) => s.view)
  const current = view.kind === 'space' ? view.channelId : null
  const isOwner = useStore((s) => s.me?.id === space.owner_id)
  const [dialog, setDialog] = useState<{ category?: Category; channel?: Channel } | null>(null)
  const [removing, setRemoving] = useState<Channel | null>(null)
  const menu = useAnchor()
  // The shared order (channel positions) with this device's own rearrangement on top: lib/order.
  const lists = useOrder((s) => s.lists)
  const categories = sortedCategories(space, lists)
  const firstCategory = categories[0]
  const catIds = categories.map((c) => c.id)
  const catSort = useReorder({ group: `cats:${space.id}`, ids: catIds, onMove: (id, target) => moveInScope(categoriesScope(space.id), catIds, id, target) })

  const toggle = (id: string) =>
    setCollapsed((c) => {
      const next = { ...c, [id]: !c[id] }
      save('lumen.collapsed', next)
      return next
    })
  const manage = isOwner ? { edit: (channel: Channel) => setDialog({ channel }), remove: setRemoving } : undefined

  return (
    <SidebarFrame
      header={
        <header className="shrink-0 border-b border-line">
          <button
            onClick={(e) => menu.toggle(e.currentTarget)}
            className="group/hdr lm-world lm-hero relative m-2 flex w-[calc(100%-16px)] items-center gap-3 overflow-hidden rounded-xl px-3 py-2.5 text-left transition-[filter] hover:brightness-110"
          >
            <span className="lm-world-mark grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent font-display text-sm font-bold text-on-accent shadow-glow">
              {space.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="lm-world-name block truncate font-display text-[15px] leading-tight font-bold">{space.name}</span>
              <OnlineChip />
            </span>
            <ChevronDown size={18} className={`shrink-0 text-muted transition-transform ${menu.anchor ? 'rotate-180' : 'group-hover/hdr:translate-y-0.5'}`} />
          </button>
          {menu.anchor && (
            <Floating anchor={menu.anchor} side="bottom" align="start" gap={4} onClose={menu.close}>
              <MenuPanel className="w-[224px]">
                {isOwner && firstCategory && (
                  <MenuItem icon={<Plus size={16} />} label="Kanal erstellen" onClick={() => (menu.close(), setDialog({ category: firstCategory }))} />
                )}
                <MenuItem
                  icon={<CheckCheck size={16} />}
                  label="Als gelesen markieren"
                  onClick={() => {
                    menu.close()
                    space.categories.forEach((c) => c.channels.forEach((ch) => markRead(ch.id)))
                  }}
                />
                <MenuSeparator />
                <MenuItem icon={<Settings size={16} />} label="Einstellungen" onClick={() => (menu.close(), useUi.getState().openSettings('appearance'))} />
              </MenuPanel>
            </Floating>
          )}
        </header>
      }
    >
      <div className="space-y-4">
        {categories.map((cat) => (
          <CategorySection
            key={cat.id}
            category={cat}
            channels={sortedChannels(cat, lists)}
            sort={catSort}
            collapsed={!!collapsed[cat.id]}
            onToggle={() => toggle(cat.id)}
            current={current}
            onCreate={isOwner ? () => setDialog({ category: cat }) : undefined}
            manage={manage}
          />
        ))}
      </div>
      {dialog && <ChannelDialog spaceId={space.id} category={dialog.category} channel={dialog.channel} onClose={() => setDialog(null)} />}
      {removing && <DeleteChannelDialog channel={removing} onClose={() => setRemoving(null)} />}
    </SidebarFrame>
  )
}

/**
 * One category: its header grabs the whole section (categories reorder), its rows reorder within it.
 * Both orders are personal (this device): the gateway has no endpoint to change channel positions.
 */
function CategorySection({
  category: cat,
  channels,
  sort,
  collapsed,
  onToggle,
  current,
  onCreate,
  manage,
}: {
  category: Category
  channels: Channel[]
  sort: ReturnType<typeof useReorder>
  collapsed: boolean
  onToggle: () => void
  current: string | null
  onCreate?: () => void
  manage?: Manage
}) {
  const ids = channels.map((c) => c.id)
  const rows = useReorder({ group: `chans:${cat.id}`, ids, onMove: (id, target) => moveInScope(channelsScope(cat.id), ids, id, target) })
  return (
    <section {...sort.frame(cat.id)}>
      <div {...sort.handle(cat.id)} className="group/cat mb-1 flex items-center pr-1">
        <button
          onClick={onToggle}
          aria-expanded={!collapsed}
          className="lm-cat flex min-w-0 flex-1 items-center gap-1 px-1 text-[11px] font-bold tracking-wider text-faint uppercase hover:text-muted"
        >
          <ChevronDown size={12} className={`shrink-0 transition-transform ${collapsed ? '-rotate-90' : ''}`} />
          <span className="truncate">{cat.name}</span>
          <span className="lm-cat-count ml-1 rounded-full bg-surface-2 px-1.5 text-[10px] leading-4 font-semibold tracking-normal tabular-nums">{cat.channels.length}</span>
        </button>
        {onCreate && (
          <button
            title="Kanal erstellen"
            onClick={onCreate}
            className="rounded p-0.5 text-faint opacity-0 transition-opacity group-hover/cat:opacity-100 hover:text-fg focus:opacity-100"
          >
            <Plus size={15} />
          </button>
        )}
      </div>
      {channels.map((ch) =>
        ch.kind === 'text' ? (
          <TextChannelRow key={ch.id} channel={ch} active={current === ch.id} hidden={collapsed} manage={manage} sortProps={rows.item(ch.id)} />
        ) : (
          <VoiceChannelRow key={ch.id} channel={ch} active={current === ch.id} collapsed={collapsed} manage={manage} sortProps={rows.item(ch.id)} />
        ),
      )}
    </section>
  )
}

/** Every known user is a space member in phase 1 (same rule as the member list). */
function OnlineChip() {
  const total = useStore((s) => Object.keys(s.users).length)
  const online = useStore((s) => Object.values(s.presences).filter((p) => p.status !== 'offline').length)
  return (
    <span className="mt-0.5 flex items-center gap-2 text-[11px] whitespace-nowrap text-muted">
      <span className="inline-flex items-center gap-1">
        <span className="h-1.5 w-1.5 rounded-full bg-success shadow-[0_0_6px_var(--lm-success)]" />
        {online} online
      </span>
      <span className="text-faint">·</span>
      <span>{total} Mitglieder</span>
    </span>
  )
}

interface Manage {
  edit: (ch: Channel) => void
  remove: (ch: Channel) => void
}

/** Right-click menu shared by text and voice channel rows. */
function ChannelMenu({ channel, manage, close }: { channel: Channel; manage?: Manage; close: () => void }) {
  const text = channel.kind === 'text'
  const unread = useStore((s) => s.unread[channel.id] ?? 0)
  const open = useStore((s) => s.activeChannelId === channel.id)
  const fav = useFavorites((s) => s.ids.includes(channel.id))
  const muted = useMuted((s) => s.ids.includes(channel.id))
  // Opens the channel, then lands the cursor in the composer or the search field.
  const goAndFocus = (kind: 'composer' | 'search') => {
    close()
    const ui = useUi.getState()
    ui.openSpace(channel.space_id, channel.id)
    ui.requestFocus({ kind, channelId: channel.id, text: kind === 'search' ? `#${channel.name} ` : undefined })
  }
  return (
    <>
      {text && <MenuItem icon={<MessageSquare size={16} />} label="Schreiben" onClick={() => goAndFocus('composer')} />}
      {text && <MenuItem icon={<Search size={16} />} label="Hier suchen" onClick={() => goAndFocus('search')} />}
      <MenuItem
        icon={<Star size={16} className={fav ? 'fill-current' : undefined} />}
        label={fav ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen'}
        onClick={() => (close(), toggleFavorite(channel.id))}
      />
      {text && (
        <MenuItem
          icon={<HeadphoneOff size={16} />}
          label={muted ? 'Stummschaltung aufheben' : 'Stummschalten'}
          onClick={() => (close(), toggleMuted(channel.id))}
        />
      )}
      {text && unread > 0 && <MenuItem icon={<CheckCheck size={16} />} label="Als gelesen markieren" onClick={() => (close(), markRead(channel.id))} />}
      {text && !unread && !open && <MenuItem icon={<Mail size={16} />} label="Als ungelesen markieren" onClick={() => (close(), markUnread(channel.id))} />}
      {manage && (
        <>
          <MenuSeparator />
          <MenuItem icon={<Pencil size={16} />} label="Kanal bearbeiten" onClick={() => (close(), manage.edit(channel))} />
          <MenuItem icon={<Trash2 size={16} />} label="Kanal löschen" danger onClick={() => (close(), manage.remove(channel))} />
        </>
      )}
      <MenuSeparator />
      <MenuItem icon={<Copy size={16} />} label="Kanal-ID kopieren" onClick={() => (close(), copyText(channel.id))} />
    </>
  )
}

// Where the gold bar last sat: the row that loses "active" leaves its position, the next active row slides in from it.
let barFrom: { spaceId: string; top: number; at: number } | null = null
const BAR_TRAVEL_MAX = 360

/** Sets --from / data-travel on the active row so its bar glides in from the previous row (short distances only). */
function useBarTravel(ref: React.RefObject<HTMLButtonElement | null>, spaceId: string, active: boolean) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !active) return
    const delta = barFrom && barFrom.spaceId === spaceId && Date.now() - barFrom.at < 1000 ? barFrom.top - el.getBoundingClientRect().top : 0
    barFrom = null
    if (delta && Math.abs(delta) <= BAR_TRAVEL_MAX && !reducedMotion() && !saverOn()) {
      el.style.setProperty('--from', `${delta}px`)
      el.setAttribute('data-travel', '')
    } else el.removeAttribute('data-travel')
    return () => {
      barFrom = { spaceId, top: el.getBoundingClientRect().top, at: Date.now() }
    }
  }, [ref, spaceId, active])
}

type SortProps = HTMLAttributes<HTMLDivElement>

function TextChannelRow({ channel, active, hidden, manage, sortProps }: { channel: Channel; active: boolean; hidden: boolean; manage?: Manage; sortProps?: SortProps }) {
  const muted = useMuted((s) => s.ids.includes(channel.id))
  // A muted channel reads as read: no bold, dot or badge.
  const unread = useStore((s) => (muted ? 0 : (s.unread[channel.id] ?? 0)))
  const openSpace = useUi((s) => s.openSpace)
  const menu = useContextMenu()
  const fav = useFavorites((s) => s.ids.includes(channel.id))
  // The open channel's own draft is right there in the composer; the row only hints at the others.
  const draft = useDrafts((s) => (active ? undefined : s.drafts[channel.id]))
  const btn = useRef<HTMLButtonElement>(null)
  useBarTravel(btn, channel.space_id, active)
  // Collapsed categories still show the active or unread channels, like Discord.
  if (hidden && !active && !unread) return null
  return (
    <div {...sortProps} data-channel-row={channel.id} className="group relative my-px">
      <button
        ref={btn}
        onClick={() => openSpace(channel.space_id, channel.id)}
        onContextMenu={menu.open}
        data-active={active || undefined}
        aria-current={active ? 'page' : undefined}
        title={draft ? `Entwurf: ${draft.trim().slice(0, 80)}` : undefined}
        className={`lm-chan relative flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[15px] transition-colors ${
          active
            ? 'bg-accent-soft text-fg shadow-[inset_2px_0_0_var(--lm-accent)]'
            : unread
              ? 'font-semibold text-fg hover:bg-surface-2'
              : 'text-muted hover:bg-surface-2 hover:text-fg'
        } ${muted && !active ? 'opacity-55 hover:opacity-100' : ''} ${menu.isOpen ? 'bg-surface-2' : ''}`}
      >
        {unread > 0 && !active && <span className="lm-unread-dot absolute top-1/2 -left-2 h-2 w-1 -translate-y-1/2 rounded-r-full bg-fg" />}
        <Hash size={18} className={`shrink-0 ${active ? 'text-accent' : 'text-faint'}`} />
        <span className="min-w-0 flex-1 truncate text-left">{channel.name}</span>
        {muted && <HeadphoneOff size={12} aria-label="Stummgeschaltet" className="lm-chan-flag shrink-0 text-faint" />}
        {draft && <Pencil size={12} aria-label="Entwurf" className="lm-chan-flag shrink-0 text-faint" />}
        {fav && <Star size={12} aria-label="Favorit" className="lm-chan-flag lm-chan-fav shrink-0 fill-current text-warning" />}
        {unread > 0 && !active && <Badge count={unread} className="opacity-90 group-hover:hidden" />}
        {manage && <span className="w-5 shrink-0" />}
      </button>
      {manage && (
        <button
          title="Kanal bearbeiten"
          onClick={() => manage.edit(channel)}
          className={`absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-faint hover:text-fg ${active ? 'block' : 'hidden group-hover:block'}`}
        >
          <Settings size={15} />
        </button>
      )}
      {menu.render((close) => (
        <ChannelMenu channel={channel} manage={manage} close={close} />
      ))}
    </div>
  )
}

function VoiceChannelRow({ channel, active, collapsed, manage, sortProps }: { channel: Channel; active: boolean; collapsed: boolean; manage?: Manage; sortProps?: SortProps }) {
  const menu = useContextMenu()
  const states = useStore(useShallow((s) => voiceIn(s, channel.id)))
  const voice = useVoice()
  const openSpace = useUi((s) => s.openSpace)
  const connected = voice.channelId === channel.id
  const fav = useFavorites((s) => s.ids.includes(channel.id))
  const [error, setError] = useState<string | null>(null)

  const onClick = () => {
    openSpace(channel.space_id, channel.id)
    if (!connected) {
      setError(null)
      Promise.resolve(voice.join(channel.id)).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Beitritt fehlgeschlagen'))
    }
  }

  if (collapsed && !active && !states.length) return null
  return (
    <div {...sortProps} data-channel-row={channel.id}>
      <button
        onClick={onClick}
        onContextMenu={menu.open}
        data-active={active || undefined}
        aria-current={active ? 'page' : undefined}
        className={`lm-chan flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[15px] transition-colors ${
          active ? 'bg-accent-soft text-fg' : connected ? 'text-fg hover:bg-surface-2' : 'text-muted hover:bg-surface-2 hover:text-fg'
        }`}
      >
        <Volume2 size={18} className={`shrink-0 ${connected ? 'text-success' : 'text-faint'}`} />
        <span className="min-w-0 flex-1 truncate text-left">{channel.name}</span>
        {fav && <Star size={12} aria-label="Favorit" className="lm-chan-flag lm-chan-fav shrink-0 fill-current text-warning" />}
        {states.length > 0 && <span className="text-xs text-faint tabular-nums">{states.length}</span>}
      </button>
      {menu.render((close) => (
        <ChannelMenu channel={channel} manage={manage} close={close} />
      ))}
      {error && <div className="ml-7 text-xs text-danger">{error}</div>}
      {states.length > 0 && (
        <div className="mt-0.5 mb-1 ml-6 space-y-px">
          {states.map((v) => (
            <VoiceMember key={v.user_id} state={v} />
          ))}
        </div>
      )}
    </div>
  )
}

function VoiceMember({ state: v }: { state: VoiceState }) {
  const user = useStore((s) => s.users[v.user_id])
  const openPopout = useUi((s) => s.openPopout)
  if (!user) return null
  return (
    <button
      onClick={(e) => openPopout(user.id, e.currentTarget)}
      className="group/vm flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-sm text-muted animate-in hover:bg-surface-2 hover:text-fg"
    >
      <span className="shrink-0 transition-transform duration-200 group-hover/vm:scale-[1.13]">
        <UserAvatar user={user} size={22} />
      </span>
      <span className="min-w-0 flex-1 truncate text-left">{displayName(user)}</span>
      <span className="flex shrink-0 items-center gap-1 text-faint">
        {v.streaming && <span className="rounded bg-danger px-1 text-[10px] font-bold text-white">LIVE</span>}
        {v.video && <Video size={14} />}
        {v.self_mute && <MicOff size={14} className="text-danger/80" />}
        {v.self_deaf && <HeadphoneOff size={14} className="text-danger/80" />}
      </span>
    </button>
  )
}
