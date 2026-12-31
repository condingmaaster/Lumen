import { clockOpts } from '../lib/reading'
import { toggleSuppressEveryone, useSuppressEveryone } from '../lib/everyone'
import { AtSign, Bell, BellOff, BellRing, CalendarDays, Check, CheckCheck, ChevronDown, ChevronsDownUp, ChevronsUpDown, Copy, Eye, EyeOff, ListChecks, Search, HeadphoneOff, Hash, Link2, Mail, MessageSquare, MessagesSquare, MicOff, PanelTop, Pencil, PencilLine, PictureInPicture2, Plus, Settings, Star, Tag, Trash2, UserPlus, Users, Video, Volume2, VolumeX } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { HTMLAttributes } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { markRead, markUnread, setVoiceStatus } from '../lib/actions'
import { useBarTravel } from '../lib/barTravel'
import { useDrafts } from '../lib/drafts'
import { toggleFavorite, useFavorites } from '../lib/favorites'
import { muteFor, setChannelHidden, setChannelNotifyLevel, setNotifyLevel, toggleHideMuted, unmute, useChannelNotify, useHiddenChannels, useHideMuted, useMuted, useNotifyLevel } from '../lib/muted'
import { BrowseChannels } from './BrowseChannels'
import { UnreadPills } from './UnreadPills'
import type { NotifyLevel } from '../lib/muted'
import type { Category, Channel, Space, Thread, VoiceState } from '../lib/protocol'
import { EASE, cancelEffect, height, motionOk, play, settled, springFrames, stagger } from '../lib/anim'
import { angleOf, nowFrame } from '../lib/navFx'
import { categoriesScope, channelsScope, moveInScope, sortedCategories, sortedChannels, useOrder } from '../lib/order'
import { useReorder } from '../lib/reorder'
import { isMobile } from '../lib/mobile'
import { load, save } from '../lib/storage'
import { channelLink, inviteLink } from '../lib/links'
import { streamerHides } from '../lib/streamer'
import { toast } from '../lib/toast'
import { useChannelSpaceId, useMemberName } from '../lib/nicknames'
import { useStore, voiceIn } from '../lib/store'
import { useUi } from '../lib/ui'
import { dockable, useButtonDock, useDockDrag } from './dockParts'
import { isActiveThread, lastActivity, openThread } from '../lib/threads'
import { bridgeLabel, bridgedOfState, useBridged, useSpeaking, useUserAudioPref, useVoice } from '../lib/voice'
import type { BridgedParticipant } from '../lib/voice'
import { Avatar, UserAvatar } from './Avatar'
import { Badge, DmList } from './DmList'
import { Roll } from './Roll'
import { UserBar } from './UserBar'
import { VoicePanel } from './voice/VoicePanel'
import { VoiceStatusEditor, VoiceStatusLine } from './voice/VoiceStatus'
import { VoiceAudioMenuItems } from './voice/VoiceAudioMenu'
import { UserMenuItems } from './UserMenu'
import { DockChatChoice, DockChatItem, DockSideItems } from './DockMenu'
import { FRIENDS_PANEL, dockCall, dockChat, panelKey, popChat, undockCall, useDock } from '../lib/dock'
import { useCallWindow } from '../lib/callWindow'
import { ChannelDialog, DeleteChannelDialog } from './ChannelDialog'
import { useSwitcher } from './QuickSwitcher'
import { Floating, MenuItem, MenuPanel, MenuSeparator, copyText, useAnchor, useContextMenu } from './Overlay'

function SidebarFrame({ header, children }: { header: React.ReactNode; children: React.ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  return (
    <aside className="lm-sidebar glass flex w-60 shrink-0 flex-col border-r border-line bg-sidebar">
      {header}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
          {children}
        </div>
        <UnreadPills scroller={scroller} />
      </div>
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
  // Pulled to an edge of the window, the friends page docks there (or opens as a window where it is let go).
  const friendsDrag = useButtonDock(FRIENDS_PANEL)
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
        {...friendsDrag}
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
        <Badge count={incoming} />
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
  const hideMuted = useHideMuted((s) => s.spaces.includes(space.id))
  const mutedIds = useMuted((s) => s.ids)
  const ownHidden = useHiddenChannels((s) => s.ids)
  // Muted ones (when this server hides them) and the ones left out by hand; never the open channel.
  const hiddenIds = [...(hideMuted ? mutedIds : []), ...ownHidden].filter((id) => id !== current)
  const leftOut = space.categories.reduce((n, c) => n + c.channels.filter((ch) => ownHidden.includes(ch.id)).length, 0)
  const [browsing, setBrowsing] = useState(false)
  const catIds = categories.map((c) => c.id)
  const catSort = useReorder({ group: `cats:${space.id}`, ids: catIds, onMove: (id, target) => moveInScope(categoriesScope(space.id), catIds, id, target) })

  const toggle = (id: string) =>
    setCollapsed((c) => {
      const next = { ...c, [id]: !c[id] }
      save('lumen.collapsed', next)
      return next
    })
  const setAll = (fold: boolean) =>
    setCollapsed((c) => {
      const next = { ...c, ...Object.fromEntries(catIds.map((id) => [id, fold])) }
      save('lumen.collapsed', next)
      return next
    })
  const manage = isOwner ? { edit: (channel: Channel) => setDialog({ channel }), remove: setRemoving } : undefined

  // Server switch (A3): the name rolls (Roll), the banner zooms in and the channel rows stagger in anew.
  const hero = useRef<HTMLButtonElement>(null)
  const rows = useRef<HTMLDivElement>(null)
  const shownSpace = useRef(space.id)
  useLayoutEffect(() => {
    if (shownSpace.current === space.id) return
    shownSpace.current = space.id
    zoomBanner(hero.current)
    stagger(rows.current?.querySelectorAll('[data-channel-row], .lm-cat') ?? [], [{ opacity: 0, transform: 'translateX(-10px)' }, { opacity: 1, transform: 'none' }], {
      step: 24,
      max: 10,
      duration: 300,
    })
  }, [space.id])

  return (
    <SidebarFrame
      header={
        <header className="shrink-0 border-b border-line">
          <button
            onClick={(e) => menu.toggle(e.currentTarget)}
            ref={hero}
            className="group/hdr lm-world lm-hero relative isolate m-2 flex w-[calc(100%-16px)] items-center gap-3 overflow-hidden rounded-xl px-3 py-2.5 text-left transition-[filter] hover:brightness-110"
          >
            <span className="lm-world-mark grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent font-display text-sm font-bold text-on-accent shadow-glow">
              {space.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <Roll text={space.name} className="lm-world-name font-display text-[15px] leading-tight font-bold" />
              <OnlineChip />
            </span>
            <ChevronDown size={18} className={`shrink-0 text-muted transition-transform ${menu.anchor ? 'rotate-180' : 'group-hover/hdr:translate-y-0.5'}`} />
          </button>
          {menu.anchor && (
            <Floating anchor={menu.anchor} side="bottom" align="start" gap={4} onClose={menu.close}>
              <MenuPanel className="w-[224px]">
                <InviteItem close={menu.close} />
                {isOwner && firstCategory && (
                  <MenuItem icon={<Plus size={16} />} label="Kanal erstellen" onClick={() => (menu.close(), setDialog({ category: firstCategory }))} />
                )}
                <MenuItem icon={<CheckCheck size={16} />} label="Als gelesen markieren" onClick={() => (menu.close(), markSpaceRead(space))} />
                {!isMobile() && <MenuItem icon={<CalendarDays size={16} />} label="Ereignisse als Fenster" onClick={() => (menu.close(), popChat(panelKey('events', space.id)))} />}
                <MenuItem
                  icon={hideMuted ? <Eye size={16} /> : <EyeOff size={16} />}
                  label={hideMuted ? 'Stummgeschaltete Kanäle zeigen' : 'Stummgeschaltete Kanäle verbergen'}
                  onClick={() => (menu.close(), toggleHideMuted(space.id))}
                />
                <MenuItem
                  icon={<ListChecks size={16} />}
                  label="Kanäle durchsuchen"
                  hint={leftOut ? <span className="shrink-0 text-xs opacity-70">{leftOut} aus</span> : undefined}
                  onClick={() => (menu.close(), setBrowsing(true))}
                />
                <MenuSeparator />
                <NotifyLevelItems spaceId={space.id} close={menu.close} />
                <MenuSeparator />
                <MenuItem icon={<Tag size={16} />} label="Server-Profil bearbeiten" onClick={() => (menu.close(), useUi.getState().openSettings('server-profile'))} />
                <MenuItem icon={<Settings size={16} />} label="Einstellungen" onClick={() => (menu.close(), useUi.getState().openSettings('appearance'))} />
              </MenuPanel>
            </Floating>
          )}
        </header>
      }
    >
      <div ref={rows} className="space-y-4">
        {/* A category whose channels are all hidden goes too (as in Discord); an empty one stays, to add channels to. */}
        {categories.filter((cat) => !cat.channels.length || cat.channels.some((ch) => !hiddenIds.includes(ch.id))).map((cat) => (
          <CategorySection
            key={cat.id}
            category={cat}
            channels={sortedChannels(cat, lists)}
            sort={catSort}
            collapsed={!!collapsed[cat.id]}
            onToggle={() => toggle(cat.id)}
            onSetAll={setAll}
            current={current}
            onCreate={isOwner ? () => setDialog({ category: cat }) : undefined}
            manage={manage}
            hiddenIds={hiddenIds}
          />
        ))}
      </div>
      {dialog && <ChannelDialog spaceId={space.id} category={dialog.category} channel={dialog.channel} onClose={() => setDialog(null)} />}
      {leftOut > 0 && (
        <button type="button" onClick={() => setBrowsing(true)} className="mt-3 w-full rounded-md px-2 py-1.5 text-left text-xs text-faint hover:bg-surface-2 hover:text-muted">
          {leftOut === 1 ? '1 Kanal ausgeblendet' : `${leftOut} Kanäle ausgeblendet`} · Kanäle durchsuchen
        </button>
      )}
      {removing && <DeleteChannelDialog channel={removing} onClose={() => setRemoving(null)} />}
      {browsing && <BrowseChannels space={space} onClose={() => setBrowsing(false)} />}
    </SidebarFrame>
  )
}

/**
 * Banner art (a theme's banner behind the server name) zooms 1.04 → 1. The art is the button's own
 * background, so a copy of it goes on a layer behind the content that can scale alone.
 */
function zoomBanner(btn: HTMLElement | null) {
  if (!btn || !motionOk()) return
  // A quick second switch reuses the copy that is still zooming.
  let layer = btn.querySelector<HTMLElement>(':scope > .lm-banner-zoom')
  const from: Keyframe = layer ? nowFrame(layer, ['transform', 'opacity']) : { transform: 'scale(1.04)', opacity: 0.55 }
  if (!layer) {
    const cs = getComputedStyle(btn)
    if (!cs.backgroundImage.includes('url(')) return
    layer = document.createElement('span')
    layer.setAttribute('aria-hidden', 'true')
    layer.className = 'lm-banner-zoom'
    for (const p of ['backgroundImage', 'backgroundPosition', 'backgroundSize', 'backgroundRepeat', 'backgroundColor'] as const) layer.style[p] = cs[p]
    btn.prepend(layer)
  }
  const el = layer
  const a = play(el, [from, { transform: 'none', opacity: 1 }], { duration: 520, easing: EASE.out, key: 'banner' })
  if (!a) return el.remove()
  // The button's own art steps aside while the copy moves (same art, so nothing jumps at the end).
  play(btn, [{ backgroundImage: 'none' }, { backgroundImage: 'none' }], { duration: 520, key: 'banner' })
  void settled(a).then(() => !el.getAnimations().length && el.remove())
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
  onSetAll,
  current,
  onCreate,
  manage,
  hiddenIds,
}: {
  category: Category
  channels: Channel[]
  sort: ReturnType<typeof useReorder>
  collapsed: boolean
  onToggle: () => void
  /** Folds or unfolds every category of the server. */
  onSetAll: (fold: boolean) => void
  current: string | null
  onCreate?: () => void
  manage?: Manage
  /** Channels left out: muted ones the server menu hides, and the ones hidden by hand (they keep their place in the order). */
  hiddenIds: string[]
}) {
  const ids = channels.map((c) => c.id)
  const visible = channels.filter((ch) => !hiddenIds.includes(ch.id))
  const menu = useContextMenu()
  // "Kategorie stummschalten" mutes every text channel in it (each one can still be unmuted on its own).
  const textIds = channels.filter((c) => c.kind === 'text').map((c) => c.id)
  const allMuted = useMuted((s) => textIds.length > 0 && textIds.every((id) => s.ids.includes(id)))
  const [muteChoice, setMuteChoice] = useState(false)
  const unreadHere = useStore((s) => ids.some((id) => (s.unread[id] ?? 0) > 0) || Object.values(s.threads).some((t) => ids.includes(t.parent_id) && (s.unread[t.id] ?? 0) > 0))
  const rows = useReorder({
    group: `chans:${cat.id}`,
    ids,
    onMove: (id, target) => moveInScope(channelsScope(cat.id), ids, id, target),
    // A text channel dragged into the chat docks at that edge or opens as a window (lib/dock).
    dockable: (id) => !isMobile() && textIds.includes(id),
    onDock: (id, side, x, y) => (side ? dockChat(id, side) : popChat(id, false, { x, y })),
  })

  // Open/close (A5): the rows' box changes height from wherever it is now, the rows stagger, the arrow
  // turns on a spring. Closing keeps the leaving rows (inert) until the box has shut; motion off hides
  // them at once. A click mid-way turns round from the current height.
  const box = useRef<HTMLDivElement>(null)
  const chev = useRef<SVGSVGElement>(null)
  const [closing, setClosing] = useState(false)
  const from = useRef<number | null>(null)
  const resumed = useRef(false)
  const turn = useRef<number | null>(null)
  const toggle = () => {
    // The arrow's angle right now (mid-spring included): its style changes with the render.
    turn.current = chev.current ? angleOf(chev.current) : null
    from.current = box.current && motionOk() ? box.current.getBoundingClientRect().height : null
    resumed.current = closing
    setClosing(!collapsed && from.current !== null)
    onToggle()
  }
  const shown = useRef(collapsed)
  useLayoutEffect(() => {
    if (shown.current === collapsed) return
    shown.current = collapsed
    const icon = chev.current
    if (icon) {
      const a1 = collapsed ? -90 : 0
      const a0 = turn.current ?? (collapsed ? 0 : -90)
      turn.current = null
      const { frames, duration } = springFrames((t) => ({ transform: `rotate(${a0 + (a1 - a0) * t}deg)` }), { stiffness: 380, damping: 17 })
      play(icon, frames, { duration, easing: 'linear', key: 'chev' })
    }
    const el = box.current
    const h = from.current
    from.current = null
    if (!el || h === null) return
    cancelEffect(el, 'height')
    const moving = [...el.querySelectorAll<HTMLElement>(':scope > [data-foldable]')]
    if (collapsed) {
      // Where the box ends: without the rows that leave (one forced layout, then back).
      for (const row of moving) row.style.display = 'none'
      const to = el.scrollHeight
      for (const row of moving) row.style.display = ''
      const a = play(el, [{ height: `${h}px`, overflow: 'hidden' }, { height: `${to}px`, overflow: 'hidden' }], { duration: 280, easing: EASE.out, key: 'height' })
      // Last row first; each from where it is (a row still fading in turns round).
      const starts = moving.map((row) => nowFrame(row, ['opacity', 'transform']))
      for (let i = moving.length - 1, n = 0; i >= 0; i--, n++) {
        play(moving[i], [starts[i], { opacity: 0, transform: 'translateX(-8px)' }], { duration: 200, delay: Math.min(n, 8) * 18, easing: EASE.in, fill: 'both', key: 'stagger' })
      }
      if (!a) setClosing(false)
      else a.addEventListener('finish', () => setClosing(false))
    } else {
      height(el, h, { duration: 300, easing: EASE.out })
      for (const [i, row] of moving.entries()) {
        const start = resumed.current ? nowFrame(row, ['opacity', 'transform']) : { opacity: 0, transform: 'translateX(-10px)' }
        play(row, [start, { opacity: 1, transform: 'none' }], { duration: 300, delay: Math.min(i, 10) * 24, fill: 'backwards', key: 'stagger' })
      }
    }
  }, [collapsed])
  // Rows are really gone only once the box has shut.
  const fold = collapsed && !closing
  const leaving = collapsed && closing

  return (
    <section {...sort.frame(cat.id)}>
      <div {...sort.handle(cat.id)} className="group/cat mb-1 flex items-center pr-1">
        <button
          onClick={toggle}
          onContextMenu={(e) => (setMuteChoice(false), menu.open(e))}
          aria-expanded={!collapsed}
          className="lm-cat flex min-w-0 flex-1 items-center gap-1 px-1 text-[11px] font-bold tracking-wider text-faint uppercase hover:text-muted"
        >
          <ChevronDown ref={chev} size={12} className="shrink-0" style={collapsed ? { transform: 'rotate(-90deg)' } : undefined} />
          <span className="truncate">{cat.name}</span>
          <span className="lm-cat-count ml-1 rounded-full bg-surface-2 px-1.5 text-[10px] leading-4 font-semibold tracking-normal tabular-nums">{visible.length}</span>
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
      {/* Right click on the name, as in Discord. */}
      {menu.render((close) =>
        muteChoice ? (
          <>
            <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-bold tracking-wider text-faint uppercase">Kategorie stummschalten für</p>
            {MUTE_TIMES.map(([label, ms]) => (
              <MenuItem key={label} icon={<HeadphoneOff size={16} />} label={label} onClick={() => (close(), textIds.forEach((id) => muteFor(id, ms)))} />
            ))}
          </>
        ) : (
          <>
            {unreadHere && (
              <>
                <MenuItem
                  icon={<CheckCheck size={16} />}
                  label="Kategorie als gelesen markieren"
                  onClick={() => {
                    close()
                    ids.forEach(markRead)
                    Object.values(useStore.getState().threads).forEach((t) => ids.includes(t.parent_id) && markRead(t.id))
                  }}
                />
                <MenuSeparator />
              </>
            )}
            {textIds.length > 0 && (
              <MenuItem
                icon={<HeadphoneOff size={16} />}
                label={allMuted ? 'Stummschaltung aufheben' : 'Kategorie stummschalten …'}
                onClick={() => (allMuted ? (close(), textIds.forEach(unmute)) : setMuteChoice(true))}
              />
            )}
            {ids.length > 0 && (
              <MenuItem
                icon={<EyeOff size={16} />}
                label="Kategorie ausblenden"
                onClick={() => {
                  close()
                  ids.filter((id) => id !== current).forEach((id) => setChannelHidden(id, true))
                  // The open channel stays until you leave it, so the category does too.
                  const stays = current && ids.includes(current) ? ' Der offene Kanal bleibt sichtbar, bis du ihn verlässt.' : ''
                  toast(`„${cat.name}“ ausgeblendet.${stays} Zurückholen: Servermenü → „Kanäle durchsuchen“.`, { ttl: 6000 })
                }}
              />
            )}
            <MenuItem icon={<ChevronDown size={16} className={collapsed ? '' : 'rotate-180'} />} label={collapsed ? 'Kategorie ausklappen' : 'Kategorie einklappen'} onClick={() => (close(), toggle())} />
            <MenuItem icon={<ChevronsDownUp size={16} />} label="Alle Kategorien einklappen" onClick={() => (close(), onSetAll(true))} />
            <MenuItem icon={<ChevronsUpDown size={16} />} label="Alle Kategorien ausklappen" onClick={() => (close(), onSetAll(false))} />
          </>
        ),
      )}
      <div ref={box} className="flow-root">
        {visible.map((ch) =>
          ch.kind === 'text' ? (
            <TextChannelRow key={ch.id} channel={ch} active={current === ch.id} hidden={fold} leaving={leaving} manage={manage} sortProps={rows.item(ch.id)} />
          ) : (
            <VoiceChannelRow key={ch.id} channel={ch} active={current === ch.id} collapsed={fold} leaving={leaving} manage={manage} sortProps={rows.item(ch.id)} />
          ),
        )}
      </div>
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

/** Every channel and thread of a server read (server menu, rail menu). */
/** Menu entry "Leute einladen" (server header and server icon). */
export function InviteItem({ close }: { close: () => void }) {
  return (
    <MenuItem
      icon={<UserPlus size={16} />}
      label="Leute einladen"
      onClick={async () => {
        close()
        if (await copyText(inviteLink(), false)) toast('Einladungslink kopiert. Wer sich darüber registriert, ist gleich auf dem Server.', { kind: 'ok' })
        else if (streamerHides('invites')) toast('Kopieren ging nicht. Der Streamer-Modus zeigt den Link nicht an.', { kind: 'error', ttl: 8000 })
        else toast(`Kopieren ging nicht. Der Link: ${inviteLink()}`, { kind: 'error', ttl: 8000 })
      }}
    />
  )
}

export function markSpaceRead(space: Space) {
  space.categories.forEach((c) => c.channels.forEach((ch) => markRead(ch.id)))
  Object.values(useStore.getState().threads).forEach((t) => t.space_id === space.id && markRead(t.id))
}

const NOTIFY_LEVELS: [NotifyLevel, string, typeof Bell][] = [
  ['all', 'Alle Nachrichten', BellRing],
  ['mentions', 'Nur @Erwähnungen', Bell],
  ['none', 'Nichts', BellOff],
]

const levelName = (level: NotifyLevel) => NOTIFY_LEVELS.find(([id]) => id === level)![1]

/** The server's notification setting as menu entries, the current one ticked. */
export function NotifyLevelItems({ spaceId, close }: { spaceId: string; close: () => void }) {
  const level = useNotifyLevel((s) => s.spaces[spaceId] ?? 'mentions')
  const quietAll = useSuppressEveryone((s) => s.spaces.includes(spaceId))
  return (
    <>
      <div className="px-2.5 pt-1 pb-0.5 text-[11px] font-bold uppercase tracking-wider text-faint">Benachrichtigungen</div>
      {NOTIFY_LEVELS.map(([id, label, Icon]) => (
        <MenuItem key={id} icon={<Icon size={16} />} label={label} hint={level === id ? <Check size={15} /> : undefined} onClick={() => (close(), setNotifyLevel(spaceId, id))} />
      ))}
      <MenuItem
        icon={<AtSign size={16} />}
        label="@everyone und @here unterdrücken"
        hint={quietAll ? <Check size={15} /> : undefined}
        onClick={() => (close(), toggleSuppressEveryone(spaceId))}
      />
    </>
  )
}

export const MUTE_TIMES: [string, number | null][] = [
  ['15 Minuten', 15 * 60_000],
  ['1 Stunde', 3600_000],
  ['8 Stunden', 8 * 3600_000],
  ['24 Stunden', 24 * 3600_000],
  ['Bis ich es wieder einschalte', null],
]

/** "14:30" today, "morgen 9:05", else the date. */
export function untilText(at: number) {
  const d = new Date(at)
  const time = d.toLocaleTimeString('de-DE', clockOpts())
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000)
  return days === 0 ? time : days === 1 ? `morgen ${time}` : `${d.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })} ${time}`
}

/** Right-click menu shared by text and voice channel rows. */
function ChannelMenu({
  channel,
  manage,
  close,
  onVoiceStatus,
}: {
  channel: Channel
  manage?: Manage
  close: () => void
  /** Voice channels I'm connected to: opens the status editor. */
  onVoiceStatus?: () => void
}) {
  const text = channel.kind === 'text'
  const unread = useStore((s) => s.unread[channel.id] ?? 0)
  const open = useStore((s) => s.activeChannelId === channel.id)
  const fav = useFavorites((s) => s.ids.includes(channel.id))
  const muted = useMuted((s) => s.ids.includes(channel.id))
  const mutedUntil = useMuted((s) => s.until[channel.id])
  // "Stummschalten" first opens the choice of how long, in place of the menu.
  const [muteChoice, setMuteChoice] = useState(false)
  // "Andocken" opens the choice of side in place of the menu (a text channel, or my running voice call).
  const [dockChoice, setDockChoice] = useState(false)
  const voiceNow = useVoice()
  const myCall = voiceNow.channelId === channel.id && (voiceNow.state === 'connected' || voiceNow.state === 'connecting')
  const callSide = useDock((s) => s.call)
  // "Benachrichtigungen" likewise opens its choice in place of the menu.
  const [notifyChoice, setNotifyChoice] = useState(false)
  const own = useChannelNotify((s) => s.ids[channel.id])
  const serverLevel = useNotifyLevel((s) => s.spaces[channel.space_id] ?? 'mentions')
  // Opens the channel, then lands the cursor in the composer or the search field.
  const goAndFocus = (kind: 'composer' | 'search') => {
    close()
    const ui = useUi.getState()
    ui.openSpace(channel.space_id, channel.id)
    ui.requestFocus({ kind, channelId: channel.id, text: kind === 'search' ? `#${channel.name} ` : undefined })
  }
  if (notifyChoice)
    return (
      <>
        <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-bold tracking-wider text-faint uppercase">Benachrichtigungen für #{channel.name}</p>
        <MenuItem
          icon={<Hash size={16} />}
          label={`Server-Standard (${levelName(serverLevel)})`}
          hint={own === undefined ? <Check size={15} /> : undefined}
          onClick={() => (close(), setChannelNotifyLevel(channel.id, null))}
        />
        {NOTIFY_LEVELS.map(([id, label, Icon]) => (
          <MenuItem key={id} icon={<Icon size={16} />} label={label} hint={own === id ? <Check size={15} /> : undefined} onClick={() => (close(), setChannelNotifyLevel(channel.id, id))} />
        ))}
      </>
    )
  if (dockChoice && text) return <DockChatChoice channelId={channel.id} name={`#${channel.name}`} close={close} />
  if (dockChoice)
    return (
      <>
        <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-bold tracking-wider text-faint uppercase">Sprachkanal andocken</p>
        <DockSideItems current={callSide} onPick={(side) => (useCallWindow.setState({ mini: false }), dockCall(side))} close={close} />
        <MenuSeparator />
        <MenuItem icon={<PictureInPicture2 size={16} />} label="Als Fenster öffnen" onClick={() => (close(), undockCall(), useCallWindow.setState({ popped: true, mini: false }))} />
      </>
    )
  if (muteChoice)
    return (
      <>
        <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-bold tracking-wider text-faint uppercase">Stummschalten für</p>
        {MUTE_TIMES.map(([label, ms]) => (
          <MenuItem key={label} icon={<HeadphoneOff size={16} />} label={label} onClick={() => (close(), muteFor(channel.id, ms))} />
        ))}
      </>
    )
  return (
    <>
      {text && <MenuItem icon={<MessageSquare size={16} />} label="Schreiben" onClick={() => goAndFocus('composer')} />}
      {text && <MenuItem icon={<Search size={16} />} label="Hier suchen" onClick={() => goAndFocus('search')} />}
      {text && <DockChatItem channelId={channel.id} onChoose={() => setDockChoice(true)} />}
      {myCall && <MenuItem icon={<PanelTop size={16} />} label="Andocken / als Fenster …" onClick={() => setDockChoice(true)} />}
      {!text && !isMobile() && <MenuItem icon={<Users size={16} />} label="Wer drin ist, als Fenster" onClick={() => (close(), popChat(panelKey('voice', channel.id)))} />}
      <MenuItem
        icon={<Star size={16} className={fav ? 'fill-current' : undefined} />}
        label={fav ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen'}
        onClick={() => (close(), toggleFavorite(channel.id))}
      />
      {text && (
        <MenuItem
          icon={<HeadphoneOff size={16} />}
          label={muted ? 'Stummschaltung aufheben' : 'Stummschalten …'}
          hint={muted && mutedUntil ? <span className="shrink-0 text-xs opacity-70">bis {untilText(mutedUntil)}</span> : undefined}
          onClick={() => (muted ? (close(), unmute(channel.id)) : setMuteChoice(true))}
        />
      )}
      {text && (
        <MenuItem
          icon={<Bell size={16} />}
          label="Benachrichtigungen …"
          hint={<span className="shrink-0 text-xs opacity-70">{own ? levelName(own) : 'Standard'}</span>}
          onClick={() => setNotifyChoice(true)}
        />
      )}
      <MenuItem
        icon={<EyeOff size={16} />}
        label="Aus meiner Liste ausblenden"
        onClick={() => (close(), setChannelHidden(channel.id, true), toast(`#${channel.name} ausgeblendet. Zurückholen: Servermenü → „Kanäle durchsuchen“.`, { ttl: 5000 }))}
      />
      {onVoiceStatus && (
        <MenuItem icon={<PencilLine size={16} />} label="Status setzen" onClick={() => (close(), onVoiceStatus())} />
      )}
      {!onVoiceStatus && manage && channel.voice_status && (
        <MenuItem
          icon={<Trash2 size={16} />}
          label="Status entfernen"
          onClick={() => (close(), void setVoiceStatus(channel.id, '').catch((e: unknown) => console.warn('[voice-status]', e)))}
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
      <MenuItem icon={<Link2 size={16} />} label="Link kopieren" onClick={() => (close(), copyText(channelLink(channel.id)))} />
      <MenuItem icon={<Copy size={16} />} label="Kanal-ID kopieren" onClick={() => (close(), copyText(channel.id))} />
    </>
  )
}

type SortProps = HTMLAttributes<HTMLDivElement>

function TextChannelRow({
  channel,
  active,
  hidden,
  leaving,
  manage,
  sortProps,
}: {
  channel: Channel
  active: boolean
  hidden: boolean
  /** The category is shutting: a row that folds away is on its way out. */
  leaving?: boolean
  manage?: Manage
  sortProps?: SortProps
}) {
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
  // Its threads active in the last week (newest first), indented below it.
  const threads = useStore(useShallow((s) => threadIdsOf(s.threads, channel.id)))
  const threadHot = useStore((s) => !muted && threads.some((id) => (s.unread[id] ?? 0) > 0))
  const openThreadId = useUi((s) => (active && s.thread && threads.includes(s.thread) ? s.thread : null))
  // Collapsed categories still show the active or unread channels, like Discord.
  if (hidden && !active && !unread && !threadHot) return null
  // Rows that a closed category hides (it keeps the open and unread ones, like Discord).
  const foldable = !active && !unread && !threadHot
  return (
    <div
      {...sortProps}
      data-channel-row={channel.id}
      data-unread={(!active && (unread > 0 || threadHot)) || undefined}
      data-foldable={foldable || undefined}
      inert={(leaving && foldable) || undefined}
      aria-hidden={(leaving && foldable) || undefined}
      className="group relative my-px"
    >
      <button
        ref={btn}
        onClick={() => openSpace(channel.space_id, channel.id)}
        onContextMenu={menu.open}
        data-active={active || undefined}
        aria-current={active ? 'page' : undefined}
        title={draft ? `Entwurf: ${[...draft.trim()].slice(0, 80).join('')}` : undefined}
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
        <Badge count={active ? 0 : unread} className="opacity-90 group-hover:hidden" />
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
      {threads.length > 0 && (
        <div className="relative mt-px ml-4 border-l border-line/70 pl-1.5">
          {threads.map((id) => (
            <ThreadRow key={id} threadId={id} muted={muted} open={openThreadId === id} hidden={hidden && !active} />
          ))}
        </div>
      )}
    </div>
  )
}

/** A channel's threads with activity in the last 7 days, newest first. */
function threadIdsOf(threads: Record<string, Thread>, channelId: string): string[] {
  const now = Date.now()
  return Object.values(threads)
    .filter((t) => t.parent_id === channelId && isActiveThread(t, now))
    .sort((a, b) => lastActivity(b) - lastActivity(a))
    .map((t) => t.id)
}

/** One thread under its channel in the sidebar: bold with a badge while unread, accented while open. */
function ThreadRow({ threadId, muted, open, hidden }: { threadId: string; muted: boolean; open: boolean; hidden: boolean }) {
  const thread = useStore((s) => s.threads[threadId])
  // Threads follow their channel's mute.
  const unread = useStore((s) => (muted || open ? 0 : (s.unread[threadId] ?? 0)))
  // Like channels and DMs: right-click docks it or opens it as a window (not on phones, which have no dock).
  const menu = useContextMenu()
  if (!thread || (hidden && !unread)) return null
  return (
    <>
      <button
        type="button"
        onClick={() => openThread(threadId)}
        onContextMenu={(e) => !isMobile() && menu.open(e)}
        {...dockable(threadId, { thread: true })}
        data-intent-chat={threadId}
        data-active={open || undefined}
        aria-current={open ? 'page' : undefined}
        title={`Thread „${thread.name}“`}
        className={`lm-thread-row relative my-px flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[14px] transition-colors ${
          open ? 'bg-accent-soft text-fg' : unread ? 'font-semibold text-fg hover:bg-surface-2' : 'text-muted hover:bg-surface-2 hover:text-fg'
        } ${muted && !open ? 'opacity-55 hover:opacity-100' : ''}`}
      >
        {unread > 0 && <span className="lm-unread-dot absolute top-1/2 -left-[9px] h-1.5 w-1 -translate-y-1/2 rounded-r-full bg-fg" />}
        <MessagesSquare size={14} className={`shrink-0 ${open ? 'text-accent' : 'text-faint'}`} />
        <span className="min-w-0 flex-1 truncate text-left">{thread.name}</span>
        <Badge count={unread} className="opacity-90" />
      </button>
      {menu.render((close) => (
        <>
          <MenuItem icon={<MessagesSquare size={16} />} label="Thread öffnen" onClick={() => (close(), openThread(threadId))} />
          <MenuSeparator />
          <DockChatChoice channelId={threadId} name={`„${thread.name}“`} thread close={close} />
        </>
      ))}
    </>
  )
}

function VoiceChannelRow({
  channel,
  active,
  collapsed,
  leaving,
  manage,
  sortProps,
}: {
  channel: Channel
  active: boolean
  collapsed: boolean
  leaving?: boolean
  manage?: Manage
  sortProps?: SortProps
}) {
  const menu = useContextMenu()
  const states = useStore(useShallow((s) => voiceIn(s, channel.id)))
  // re-render when a bridged person's LiveKit name arrives (bridgedOfState reads it)
  useBridged()
  const voice = useVoice()
  const openSpace = useUi((s) => s.openSpace)
  const connected = voice.channelId === channel.id
  // Bridged Discord/Minecraft people are voice states too (`state.bridge`), so they count like everyone.
  const count = states.length
  const fav = useFavorites((s) => s.ids.includes(channel.id))
  const [error, setError] = useState<string | null>(null)
  const [editingStatus, setEditingStatus] = useState(false)
  // In this call: pulling the row docks the call at an edge or floats it as the call window (never joins).
  const callDrag = useDockDrag(
    (side, x, y) => {
      if (side) return dockCall(side)
      // Let go over the channel list again: nothing.
      if (document.elementFromPoint(x, y)?.closest('[data-channel-row]')) return
      undockCall()
      useCallWindow.setState({ popped: true, mini: false })
    },
    true,
    { name: () => `Anruf · ${channel.name}`, stay: '[data-channel-row]' },
    false,
  )
  const callDragProps: typeof callDrag = connected
    ? {
        ...callDrag,
        onPointerDown: (e) => {
          // This drag wins over sorting the row.
          ;(e.nativeEvent as PointerEvent & { lmDock?: boolean }).lmDock = true
          callDrag.onPointerDown?.(e)
        },
      }
    : {}

  const onClick = () => {
    openSpace(channel.space_id, channel.id)
    if (!connected) {
      setError(null)
      Promise.resolve(voice.join(channel.id)).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Beitritt fehlgeschlagen'))
    }
  }

  if (collapsed && !active && !states.length) return null
  const foldable = !active && !states.length
  return (
    <div
      {...sortProps}
      data-channel-row={channel.id}
      data-foldable={foldable || undefined}
      inert={(leaving && foldable) || undefined}
      aria-hidden={(leaving && foldable) || undefined}
    >
      <button
        {...callDragProps}
        onClick={onClick}
        onContextMenu={menu.open}
        data-active={active || undefined}
        aria-current={active ? 'page' : undefined}
        title={connected ? 'Ziehen: Anruf andocken oder als Fenster' : undefined}
        className={`lm-chan flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[15px] transition-colors ${
          active ? 'bg-accent-soft text-fg' : connected ? 'text-fg hover:bg-surface-2' : 'text-muted hover:bg-surface-2 hover:text-fg'
        }`}
      >
        <Volume2 size={18} className={`shrink-0 ${connected ? 'text-success' : 'text-faint'}`} />
        <span className="min-w-0 flex-1 truncate text-left">{channel.name}</span>
        {fav && <Star size={12} aria-label="Favorit" className="lm-chan-flag lm-chan-fav shrink-0 fill-current text-warning" />}
        {count > 0 && <span className="text-xs text-faint tabular-nums">{count}</span>}
      </button>
      {editingStatus && connected ? (
        <VoiceStatusEditor channelId={channel.id} current={channel.voice_status ?? null} onDone={() => setEditingStatus(false)} className="mt-0.5 mb-1 ml-7 mr-1" />
      ) : (
        <VoiceStatusLine status={channel.voice_status} className="-mt-1 mb-0.5 ml-[32px] mr-2 text-xs" />
      )}
      {menu.render((close) => (
        <ChannelMenu channel={channel} manage={manage} close={close} onVoiceStatus={connected ? () => setEditingStatus(true) : undefined} />
      ))}
      {error && <div className="ml-7 text-xs text-danger">{error}</div>}
      {count > 0 && (
        <div className="mt-0.5 mb-1 ml-6 space-y-px">
          {states.map((v) => {
            const b = bridgedOfState(v)
            return b ? <BridgedMember key={v.user_id} p={b} /> : <VoiceMember key={v.user_id} state={v} />
          })}
        </div>
      )}
    </div>
  )
}

/** Someone from Discord or Minecraft, carried in by the voice bridge: no profile, no DM. Right click mutes them
 * for me or sets their volume (each talking bridged person has an own LiveKit track with this identity). */
export function BridgedMember({ p }: { p: BridgedParticipant }) {
  const speaking = useSpeaking(p.identity)
  const muted = useUserAudioPref(p.identity).muted
  const menu = useContextMenu()
  return (
    <>
      <div
        onContextMenu={menu.open}
        className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-sm text-muted animate-in hover:bg-surface-2 hover:text-fg"
      >
        <span className="shrink-0">
          <Avatar name={p.name} src={p.avatarUrl} size={22} speaking={speaking && !muted} />
        </span>
        <span className="min-w-0 flex-1 truncate text-left">{p.name}</span>
        {muted && <VolumeX size={14} aria-label="Von dir stummgeschaltet" className="shrink-0 text-danger/80" />}
        <span className="shrink-0 rounded bg-surface-2 px-1 text-[10px] font-semibold text-faint">{bridgeLabel(p.kind)}</span>
      </div>
      {menu.render((close) => (
        <>
          <VoiceAudioMenuItems userId={p.identity} name={p.name} />
          <MenuSeparator />
          <MenuItem icon={<Copy size={16} />} label="Namen kopieren" onClick={() => (close(), copyText(p.name))} />
        </>
      ))}
    </>
  )
}

// Joins whose avatar flight already ran (channel + join time), so remounting the list never replays it.
const flown = new Set<string>()

/** Your own avatar flies from the user bar into the voice channel you just joined. */
/** The reverse of the join flight: a copy of the row's avatar flies back into the user bar. */
function flyHome(el: HTMLElement) {
  const dst = document.querySelector<HTMLElement>('[data-self-avatar]')
  const from = el.getBoundingClientRect()
  const to = dst?.getBoundingClientRect()
  if (!dst || !from.width || !to?.width || !motionOk()) return
  const ghost = el.cloneNode(true) as HTMLElement
  Object.assign(ghost.style, { position: 'fixed', left: `${from.left}px`, top: `${from.top}px`, margin: '0', zIndex: '80', pointerEvents: 'none', transformOrigin: '0 0', opacity: '1' })
  document.body.append(ghost)
  const dx = to.left - from.left
  const dy = to.top - from.top
  const s = to.width / from.width
  const lift = Math.min(60, Math.abs(dy) / 4)
  const anim = ghost.animate(
    [
      { transform: 'translate(0, 0) scale(1)' },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - lift}px) scale(${(1 + s) / 2 + 0.08})`, offset: 0.5 },
      { transform: `translate(${dx}px, ${dy}px) scale(${s})` },
    ],
    { duration: 520, easing: EASE.out },
  )
  anim.onfinish = anim.oncancel = () => {
    ghost.remove()
    play(dst, [{ transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 260, easing: EASE.glass, key: 'land' })
  }
}

function useJoinFlight(ref: React.RefObject<HTMLElement | null>, v: VoiceState, mine: boolean) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !mine) return
    // Leaving: the row is still in the DOM here, so its avatar can fly home to the user bar.
    return () => {
      const me = useStore.getState().me?.id
      if (me && !useStore.getState().voice[me]) flyHome(el)
    }
  }, [ref, mine])
  useLayoutEffect(() => {
    const el = ref.current
    const key = `${v.channel_id}:${v.joined_at}`
    // Only a fresh join (the gateway's clock may differ a little from ours).
    if (!el || !mine || flown.has(key) || Math.abs(Date.now() - v.joined_at) > 4000) return
    flown.add(key)
    const src = document.querySelector<HTMLElement>('[data-self-avatar]')
    const from = src?.getBoundingClientRect()
    const to = el.getBoundingClientRect()
    if (!src || !from?.width || !to.width || !motionOk()) return
    // A fixed copy flies above everything; the sidebar's scroll box would clip the real one.
    const ghost = src.cloneNode(true) as HTMLElement
    Object.assign(ghost.style, { position: 'fixed', left: `${from.left}px`, top: `${from.top}px`, margin: '0', zIndex: '80', pointerEvents: 'none', transformOrigin: '0 0' })
    document.body.append(ghost)
    el.style.opacity = '0'
    const dx = to.left - from.left
    const dy = to.top - from.top
    const s = to.width / from.width
    const lift = Math.min(60, Math.abs(dy) / 4)
    const anim = ghost.animate(
      [
        { transform: 'translate(0, 0) scale(1)' },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - lift}px) scale(${(1 + s) / 2 + 0.08})`, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) scale(${s})` },
      ],
      { duration: 560, easing: EASE.out },
    )
    const land = () => {
      ghost.remove()
      el.style.opacity = ''
      play(el, [{ transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 260, easing: EASE.glass, key: 'land' })
    }
    // No cancel on cleanup: a remount (StrictMode included) must not cut the flight short.
    anim.onfinish = anim.oncancel = land
  }, [ref, v.channel_id, v.joined_at, mine])
}

export function VoiceMember({ state: v }: { state: VoiceState }) {
  const user = useStore((s) => s.users[v.user_id])
  const mine = useStore((s) => s.me?.id === v.user_id)
  const name = useMemberName(useChannelSpaceId(v.channel_id), user)
  const openPopout = useUi((s) => s.openPopout)
  const localMuted = useUserAudioPref(v.user_id).muted && !mine
  const menu = useContextMenu()
  const avatar = useRef<HTMLSpanElement>(null)
  useJoinFlight(avatar, v, mine)
  if (!user) return null
  return (
    <>
      <button
        onClick={(e) => openPopout(user.id, e.currentTarget)}
        onContextMenu={menu.open}
        className="group/vm flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-sm text-muted animate-in hover:bg-surface-2 hover:text-fg"
      >
        <span ref={avatar} className="shrink-0 transition-transform duration-200 group-hover/vm:scale-[1.13]">
          <UserAvatar user={user} size={22} />
        </span>
        <span className="min-w-0 flex-1 truncate text-left">{name}</span>
        <span className="flex shrink-0 items-center gap-1 text-faint">
          {v.streaming && <span className="rounded bg-danger px-1 text-[10px] font-bold text-white">LIVE</span>}
          {v.video && <Video size={14} />}
          {localMuted && <VolumeX size={14} aria-label="Von dir stummgeschaltet" className="text-danger/80" />}
          {v.self_mute && <MicOff size={14} className="text-danger/80" />}
          {v.self_deaf && <HeadphoneOff size={14} className="text-danger/80" />}
        </span>
      </button>
      {menu.render((close) => (
        <>
          {!mine && (
            <>
              <VoiceAudioMenuItems userId={user.id} name={name ?? user.username} />
              <MenuSeparator />
            </>
          )}
          <UserMenuItems user={user} close={close} />
        </>
      ))}
    </>
  )
}

/**
 * "channels:<spaceId>": a server's channel list as a panel or window, to keep an eye on a second server
 * beside the open one. A text channel opens as a window, a voice channel joins.
 */
export function ChannelsPanel({ spaceId }: { spaceId: string }) {
  const space = useStore((s) => s.spaces.find((sp) => sp.id === spaceId))
  const lists = useOrder((s) => s.lists)
  const unread = useStore((s) => s.unread)
  const counts = useStore(useShallow((s) => (space ? space.categories.flatMap((c) => c.channels).map((ch) => (ch.kind === 'voice' ? voiceIn(s, ch.id).length : 0)) : [])))
  if (!space) return <p className="flex-1 bg-surface p-6 text-center text-sm text-muted">Das gibt es hier nicht mehr.</p>
  const all = space.categories.flatMap((c) => c.channels)
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-sidebar p-2">
      {sortedCategories(space, lists).map((cat) => (
        <div key={cat.id} className="mb-2">
          <p className="truncate px-1.5 pt-1 pb-0.5 text-[11px] font-bold tracking-wider text-faint uppercase">{cat.name}</p>
          {sortedChannels(cat, lists).map((ch) => (
            <ChannelsPanelRow key={ch.id} channel={ch} spaceId={space.id} count={ch.kind !== 'voice' ? (unread[ch.id] ?? 0) : counts[all.indexOf(ch)]} />
          ))}
        </div>
      ))}
    </div>
  )
}

/** A channel in ChannelsPanel: a click opens a text channel as a window (or joins a voice one); pull it to dock, right-click for more. */
function ChannelsPanelRow({ channel: ch, spaceId, count: n }: { channel: Channel; spaceId: string; count: number }) {
  const voice = useVoice()
  const menu = useContextMenu()
  const text = ch.kind !== 'voice'
  const inside = !text && voice.channelId === ch.id
  return (
    <>
      <button
        type="button"
        {...dockable(text ? ch.id : null)}
        onClick={() => (text ? popChat(ch.id) : inside || void voice.join(ch.id))}
        onContextMenu={menu.open}
        title={text ? `#${ch.name} als Fenster öffnen (ziehen = andocken)` : inside ? 'Du bist drin' : `${ch.name} beitreten`}
        className={`flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[15px] hover:bg-surface-2 ${text && n ? 'font-semibold text-fg' : 'text-muted hover:text-fg'}`}
      >
        {text ? <Hash size={17} className="shrink-0 opacity-70" /> : <Volume2 size={17} className={`shrink-0 ${inside ? 'text-success' : 'opacity-70'}`} />}
        <span className="min-w-0 flex-1 truncate">{ch.name}</span>
        {text ? <Badge count={n} /> : n > 0 && <span className="shrink-0 text-xs text-faint">{n}</span>}
      </button>
      {menu.render((close) => (
        <>
          <MenuItem icon={<MessageSquare size={16} />} label="In der Hauptansicht öffnen" onClick={() => (close(), useUi.getState().openSpace(spaceId, ch.id))} />
          {text ? (
            <>
              <MenuSeparator />
              <DockChatChoice channelId={ch.id} name={`#${ch.name}`} close={close} />
            </>
          ) : (
            <MenuItem icon={<Users size={16} />} label="Wer drin ist, als Fenster" onClick={() => (close(), popChat(panelKey('voice', ch.id)))} />
          )}
        </>
      ))}
    </>
  )
}
