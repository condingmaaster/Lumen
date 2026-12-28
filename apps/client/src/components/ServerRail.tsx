import { Bookmark, MessageCircle, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { HTMLAttributes, ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useBookmarks } from '../lib/bookmarks'
import { mediaUrl } from '../lib/connection'
import { useMuted } from '../lib/muted'
import { replay } from '../lib/fx'
import { moveInScope, useOrdered } from '../lib/order'
import { useReorder } from '../lib/reorder'
import type { Space } from '../lib/protocol'
import { openQuickList } from '../lib/quickList'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { Badge } from './DmList'
import { Portal } from './Overlay'
import { useSwitcher } from './QuickSwitcher'

function RailButton({
  label,
  active,
  unread,
  badge,
  onClick,
  disabled,
  className = '',
  has,
  pulse,
  sortProps,
  children,
}: {
  label: string
  active?: boolean
  unread?: boolean
  badge?: number
  onClick?: () => void
  disabled?: boolean
  className?: string
  /** Lit state (the bookmark when the open chat holds a saved message). */
  has?: boolean
  /** A counter: every change plays a short pulse on the button. */
  pulse?: number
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
          active ? 'h-10' : unread ? 'h-2 group-hover:h-5' : 'h-0 group-hover:h-5'
        }`}
      />
      <button
        ref={btn}
        aria-label={label}
        onClick={onClick}
        disabled={disabled}
        data-active={active || undefined}
        data-has={has || undefined}
        className={`${className} lm-rail-btn relative grid h-12 w-12 place-items-center transition-all duration-200 ${
          active
            ? 'rounded-2xl bg-accent text-on-accent neon-glow pixel-edge'
            : disabled
              ? 'cursor-default rounded-3xl bg-surface-2 text-faint'
              : 'rounded-3xl bg-surface-2 text-muted hover:rounded-2xl hover:bg-accent hover:text-on-accent'
        }`}
      >
        <span className="grid h-full w-full place-items-center overflow-hidden rounded-[inherit]">{children}</span>
        {!!badge && <Badge count={badge} className="absolute -right-1 -bottom-1 ring-4 ring-[var(--lm-bg)]" />}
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
  const unread = useStore((s) => channelIds.reduce((n, id) => n + (muted.includes(id) ? 0 : (s.unread[id] ?? 0)), 0))
  const openSpace = useUi((s) => s.openSpace)
  const icon = mediaUrl(space.icon_url)
  return (
    <RailButton label={space.name} active={active} unread={unread > 0} onClick={() => openSpace(space.id)} sortProps={sortProps}>
      {icon ? (
        <img src={icon} alt="" className="h-full w-full object-cover" />
      ) : (
        // Themes with banner art show it as the server tile instead of the initials.
        <span className="lm-space-art grid h-full w-full place-items-center">
          <span className="font-display text-base font-bold">{initials(space.name)}</span>
        </span>
      )}
    </RailButton>
  )
}

export function ServerRail() {
  // Servers in this device's own order (drag them, or Alt+Shift+↑/↓); new servers join at the end.
  const spaces = useOrdered('servers', useStore((s) => s.spaces), (s) => s.id, 'end')
  const ids = spaces.map((s) => s.id)
  const sort = useReorder({ group: 'servers', ids, onMove: (id, target) => moveInScope('servers', ids, id, target) })
  const view = useUi((s) => s.view)
  const openHome = useUi((s) => s.openHome)
  // DM unread total + incoming friend requests on the home button.
  const dmUnread = useStore(useShallow((s) => Object.keys(s.dms).reduce((n, id) => n + (s.unread[id] ?? 0), 0)))
  const incoming = useStore((s) => Object.values(s.friends).filter((f) => f.kind === 'incoming').length)
  // Saved messages (this device): the count sits on the bookmark, and it lights up when this chat holds one.
  const saved = useBookmarks((s) => Object.keys(s.items).length)
  const pulse = useBookmarks((s) => s.pulse)
  const here = useBookmarks((s) => {
    const id = view.kind === 'home' ? view.dmId : view.channelId
    return !!id && Object.values(s.items).some((b) => b.channelId === id)
  })

  return (
    <nav className="lm-rail glass flex w-[72px] shrink-0 flex-col items-center gap-2 overflow-y-auto border-r border-line bg-rail py-3">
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
