import { Bookmark, CheckCheck, Copy, Eye, EyeOff, HeadphoneOff, MessageCircle, PictureInPicture2, Plus, Search, Smile, Tag } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { HTMLAttributes, ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useBookmarks } from '../lib/bookmarks'
import { motionOk, play, springFrames } from '../lib/anim'
import { mediaUrl } from '../lib/connection'
import { muteFor, toggleHideMuted, unmute, useHideMuted, useMuted } from '../lib/muted'
import { replay } from '../lib/fx'
import { moveInScope, sortedCategories, useOrder, useOrdered } from '../lib/order'
import { useReorder } from '../lib/reorder'
import type { Space } from '../lib/protocol'
import { openQuickList } from '../lib/quickList'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { Badge } from './DmList'
import { InviteItem, MUTE_TIMES, markSpaceRead, NotifyLevelItems, untilText } from './ChannelSidebar'
import { MenuItem, MenuSeparator, Portal, copyText, useContextMenu } from './Overlay'
import { ChannelDialog } from './ChannelDialog'
import { useSwitcher } from './QuickSwitcher'
import { dockFromList } from './dockParts'
import { panelKey, popChat } from '../lib/dock'
import { isMobile } from '../lib/mobile'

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

function SpaceButton({ space, active, sortProps }: { space: Space; active: boolean; sortProps: HTMLAttributes<HTMLDivElement> }) {
  const channelIds = space.categories.flatMap((c) => c.channels.filter((ch) => ch.kind === 'text').map((ch) => ch.id))
  const muted = useMuted((s) => s.ids)
  // A muted server (rail menu) shows no unread mark; @mentions still notify.
  const spaceMuted = muted.includes(space.id)
  const unread = useStore((s) =>
    spaceMuted
      ? 0
      : channelIds.reduce((n, id) => n + (muted.includes(id) ? 0 : (s.unread[id] ?? 0)), 0) +
        // Threads follow their channel's mute.
        Object.values(s.threads).reduce((n, t) => n + (t.space_id !== space.id || muted.includes(t.parent_id) ? 0 : (s.unread[t.id] ?? 0)), 0),
  )
  const openSpace = useUi((s) => s.openSpace)
  const menu = useContextMenu()
  // "Kanal erstellen" opens the dialog after the menu has closed, so its state lives here.
  const [creating, setCreating] = useState(false)
  const lists = useOrder((s) => s.lists)
  const icon = mediaUrl(space.icon_url)
  return (
    <>
      <RailButton label={space.name} active={active} unread={unread > 0} onClick={() => openSpace(space.id)} onContextMenu={menu.open} sortProps={sortProps} intentSpace={space.id}>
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

export function ServerRail() {
  // Servers in this device's own order (drag them, or Alt+Shift+↑/↓); new servers join at the end.
  const spaces = useOrdered('servers', useStore((s) => s.spaces), (s) => s.id, 'end')
  const ids = spaces.map((s) => s.id)
  // Pulled into the middle, a server docks the channel last open there (or opens it as a window).
  const sort = useReorder({ group: 'servers', ids, onMove: (id, target) => moveInScope('servers', ids, id, target), onDock: dockFromList((id) => useUi.getState().lastChannel[id]), dockable: (id) => !!useUi.getState().lastChannel[id] })
  const view = useUi((s) => s.view)
  const openHome = useUi((s) => s.openHome)
  // DM unread total + incoming friend requests on the home button.
  const muted = useMuted((s) => s.ids)
  const dmUnread = useStore(useShallow((s) => Object.keys(s.dms).reduce((n, id) => n + (muted.includes(id) ? 0 : (s.unread[id] ?? 0)), 0)))
  const incoming = useStore((s) => Object.values(s.friends).filter((f) => f.kind === 'incoming').length)
  // Saved messages (this device): the count sits on the bookmark, and it lights up when this chat holds one.
  const saved = useBookmarks((s) => Object.keys(s.items).length)
  const pulse = useBookmarks((s) => s.pulse)
  const here = useBookmarks((s) => {
    const id = view.kind === 'home' ? view.dmId : view.channelId
    return !!id && Object.values(s.items).some((b) => b.channelId === id)
  })

  const { nav, bar } = useSteg()

  return (
    <nav ref={nav} className="lm-rail glass relative flex w-[72px] shrink-0 flex-col items-center gap-2 overflow-y-auto border-r border-line bg-rail py-3">
      <span ref={bar} aria-hidden="true" className="lm-rail-pill lm-steg pointer-events-none absolute top-0 left-0 h-10 w-1 rounded-r-full bg-fg" />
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
      <div className="my-0.5 h-0.5 w-8 rounded-full bg-line" />
      {spaces.map((sp) => (
        <SpaceButton key={sp.id} space={sp} active={view.kind === 'space' && view.spaceId === sp.id} sortProps={sort.item(sp.id)} />
      ))}
      <div className="my-0.5 h-0.5 w-8 rounded-full bg-line" />
      <RailButton label="Gemerkt" badge={saved} has={here} pulse={pulse} className="lm-bm" onClick={() => openQuickList('bookmarks')}>
        <Bookmark size={21} />
      </RailButton>
      <RailButton label="Suchen (Strg+K)" onClick={() => useSwitcher.getState().set(true)}>
        <Search size={21} />
      </RailButton>
    </nav>
  )
}
