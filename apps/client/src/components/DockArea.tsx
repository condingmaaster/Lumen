// Andocken: the middle of the app with its dock zones. The main view sits in the middle; docked chats,
// channels, threads and the running call sit above, below, left or right of it (lib/dock). Each zone
// can be resized at its inner edge; each panel can be dragged by its title bar to another zone, moved
// within its zone, opened as the main view or closed. While something is dragged, the zone it would
// land in lights up. Phones show the main view only.

import { AppWindow, ArrowDown, ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUp, ChevronDown, ChevronUp, ExternalLink, GripVertical, Maximize2, Minus, PanelsTopLeft, Phone, PictureInPicture2, Rows3, X } from 'lucide-react'
import { toast } from '../lib/toast'
import { lastBox, onScreen, osWindowsPossible, popOut } from '../lib/osWindows'
import { Fragment, createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { chatRect, useCallWindow } from '../lib/callWindow'
import type { Rect } from '../lib/callWindow'
import { OPPOSITE, SIDE_NAMES, clampDock, closeZone, swapZones, setDockedGrow, setDockSlim, dockCall, dockChat, dockSize, setDockSize, setDockTabs, setDockedCollapsed, popChat, moveDocked, shiftDocked, showDockTab, undockCall, undockChat, useDock, zoneRect, parsePanel } from '../lib/dock'
import type { DockSide, DockedChat } from '../lib/dock'
import { useIsMobile } from '../lib/mobile'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { useVoice } from '../lib/voice'
import { findChannel } from './ChatView'
import { MenuItem, MenuSeparator, useContextMenu } from './Overlay'
import { DockLayoutItems, DockSideItems, SIDE_ICONS } from './DockMenu'
import { PopLayer } from './PopWindows'
import { OsWindowLayer } from './OsWindows'
import { DockBody, UnreadBadge } from './DockBody'
import { chatIcon, closeWithFlight, openInMain, useChatName, useDockDrag, useFreshFocus } from './dockParts'
import { VoiceStage } from './voice/VoiceStage'
import './dock.css'


/** The channel (server voice or DM) of my running call, when it is up. */
function useMyCall(): string | null {
  const v = useVoice()
  return v.channelId && (v.state === 'connected' || v.state === 'connecting') ? v.channelId : null
}

/** Main view's channel (a server channel or a DM); docked copies of it are not shown twice. */
function useMainChannel(): string | null {
  return useUi((s) => (s.view.kind === 'home' ? s.view.dmId : s.view.channelId))
}

export function DockArea({ children }: { children: ReactNode }) {
  const mobile = useIsMobile()
  const chats = useDock((s) => s.chats)
  const callSide = useDock((s) => s.call)
  const call = useMyCall()
  const mainChannel = useMainChannel()
  const thread = useUi((s) => s.thread)
  const mini = useCallWindow((s) => s.mini)
  // A call can only be docked while it runs; it leaves the dock when it ends.
  useEffect(() => {
    if (!call && callSide) undockCall()
  }, [call, callSide])

  if (mobile) {
    return (
      <div data-lm-center className="flex min-h-0 min-w-0 flex-1">
        {children}
      </div>
    )
  }

  const showCall = !!call && !!callSide && !mini
  const shown = chats.filter((c) => c.channelId !== mainChannel && c.channelId !== thread)
  const zone = (side: DockSide) => {
    const list = shown.filter((c) => c.side === side)
    const withCall = showCall && callSide === side
    if (!list.length && !withCall) return null
    const tabs: ZoneTab[] = [
      ...(withCall ? [{ key: 'call', node: <DockedCall channelId={call!} side={side} />, label: <CallTabLabel channelId={call!} /> }] : []),
      ...list.map((c) => ({
        key: c.channelId,
        node: <DockedChatPanel key={c.channelId} chat={c} first={list[0] === c && !withCall} last={list[list.length - 1] === c} />,
        collapsed: !!c.collapsed && (c.side === 'left' || c.side === 'right'),
        label: <ChatTabLabel chat={c} />,
        chat: c,
      })),
    ]
    return <DockZone side={side} key={side} tabs={tabs} />
  }

  return (
    <div data-lm-center className="lm-dockarea relative flex min-h-0 min-w-0 flex-1 flex-col">
      {zone('top')}
      <div className="lm-dock-row flex min-w-0 flex-1">
        {zone('left')}
        <div className="lm-dock-main flex min-h-0 flex-1">{children}</div>
        {zone('right')}
      </div>
      {zone('bottom')}
      <PopLayer hide={[mainChannel, thread]} />
      <OsWindowLayer />
      <DropPreview />
    </div>
  )
}

/** The lit zone while something is dragged towards an edge. */
function DropPreview() {
  const hover = useDock((s) => s.hover)
  const float = useDock((s) => s.floatHover)
  const size = useDock((s) => (s.hover ? dockSize(s, s.hover) : 0))
  const before = useDock((s) => s.hoverBefore)
  // Read at render: the preview only shows while dragging, when the middle doesn't move.
  const c = hover ? chatRect() : null
  const rect: Rect | null = hover && c ? zoneRect(hover, c, size) : null
  if (float && !hover) {
    const m = chatRect()
    if (!m) return null
    return (
      <div className="lm-dock-drop lm-dock-float" style={{ left: m.left + m.width / 2 - 150, top: m.top + m.height / 2 - 110, width: 300, height: 220 }} aria-hidden="true">
        <span className="lm-dock-drop-label">
          <PictureInPicture2 size={18} /> Als Fenster öffnen
        </span>
      </div>
    )
  }
  if (!hover || !rect) return null
  const Icon = SIDE_ICONS[hover]
  return (
    <>
      <div className="lm-dock-drop" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }} aria-hidden="true">
        <span className="lm-dock-drop-label">
          <Icon size={18} /> {SIDE_NAMES[hover]} andocken
        </span>
      </div>
      {before !== undefined && <GapLine side={hover} before={before} />}
    </>
  )
}

/** The line between the zone's panels where the dragged one goes in. */
function GapLine({ side, before }: { side: DockSide; before: string | null }) {
  const zone = document.querySelector<HTMLElement>(`.lm-dockzone[data-dock="${side}"]`)
  const panels = zone ? [...zone.querySelectorAll<HTMLElement>(':scope > .lm-dockpanel[data-dock-key]')] : []
  const at = before ? panels.find((p) => p.dataset.dockKey === before) : panels[panels.length - 1]
  if (!zone || !at) return null
  const z = zone.getBoundingClientRect()
  const r = at.getBoundingClientRect()
  const across = side === 'left' || side === 'right'
  // Held inside the zone, so the line at its very start or end still shows.
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi - 4, Math.max(lo, v - 2))
  const style = across
    ? { left: z.left + 6, width: z.width - 12, top: clamp(before ? r.top : r.bottom, z.top, z.bottom), height: 4 }
    : { top: z.top + 6, height: z.height - 12, left: clamp(before ? r.left : r.right, z.left, z.right), width: 4 }
  return <div className="lm-dock-gap" style={style} aria-hidden="true" />
}

interface ZoneTab {
  key: string
  node: ReactNode
  label: ReactNode
  /** A folded panel takes no room from the others. */
  collapsed?: boolean
  /** The docked chat or list behind the tab (not the call). */
  chat?: DockedChat
}

/** Whether the zone shows its panels as tabs: there a panel never folds. */
const TabbedZone = createContext(false)

/** Below this many px per panel a zone switches to tabs by itself. */
const CRAMPED = { vertical: 170, horizontal: 260 }

function DockZone({ side, tabs }: { side: DockSide; tabs: ZoneTab[] }) {
  const size = useDock((s) => dockSize(s, side))
  const wantTabs = useDock((s) => !!s.tabs[side])
  const slim = useDock((s) => !!s.slim[side])
  const activeKey = useDock((s) => s.active[side])
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; start: number; size: number } | null>(null)
  const vertical = side === 'left' || side === 'right'
  // Zones give way (they shrink) before the main view gets smaller than its minimum (dock.css).
  const style = vertical ? { width: size } : { height: size }
  const [length, setLength] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setLength(vertical ? el.clientHeight : el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [vertical])
  // Unmounted mid-resize (the docked call ended): don't leave the grab cursor behind.
  useEffect(
    () => () => {
      if (drag.current) document.body.classList.remove('lm-moving')
    },
    [],
  )
  const open = Math.max(1, tabs.filter((t) => !t.collapsed).length)
  const cramped = tabs.length > 1 && length > 0 && length / open < (vertical ? CRAMPED.vertical : CRAMPED.horizontal)
  const tabbed = tabs.length > 1 && (wantTabs || cramped)
  const active = tabs.find((t) => t.key === activeKey) ?? tabs[tabs.length - 1]
  const menu = useContextMenu()

  const down = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return
    drag.current = { id: e.pointerId, start: vertical ? e.clientX : e.clientY, size }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    document.body.classList.add('lm-moving')
    e.preventDefault()
  }
  const move = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId || !ref.current) return
    const delta = (vertical ? e.clientX : e.clientY) - d.start
    const grow = side === 'left' || side === 'top' ? delta : -delta
    const px = clampDock(side, d.size + grow)
    ref.current.style[vertical ? 'width' : 'height'] = `${px}px`
  }
  const up = (e: ReactPointerEvent<HTMLSpanElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    document.body.classList.remove('lm-moving')
    const r = ref.current?.getBoundingClientRect()
    if (r) setDockSize(side, vertical ? r.width : r.height)
  }
  const onKey = (e: React.KeyboardEvent<HTMLSpanElement>) => {
    const step = e.shiftKey ? 60 : 20
    const grow = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (e.key === 'Home') {
      e.preventDefault()
      setDockSize(side, null)
    } else if (grow) {
      e.preventDefault()
      setDockSize(side, size + (side === 'left' || side === 'top' ? grow : -grow) * step)
    }
  }

  // Folded to a slim bar: an icon per panel opens the zone with that one in front.
  if (slim) {
    return (
      <div ref={ref} data-dock={side} data-slim="yes" className={`lm-dockzone lm-dockslim flex shrink-0 ${vertical ? 'flex-col' : 'flex-row'}`} role="toolbar" aria-label={`Eingeklappt ${SIDE_NAMES[side]}`}>
        <button type="button" className="lm-win-btn" title="Zone wieder aufklappen" aria-label="Zone wieder aufklappen" onClick={() => setDockSlim(side, false)}>
          <PanelsTopLeft size={16} />
        </button>
        {tabs.map((t) => (t.chat ? <SlimIcon key={t.key} chat={t.chat} /> : (
          <button key={t.key} type="button" className="lm-win-btn text-success" title="Anruf" aria-label="Anruf zeigen" onClick={() => setDockSlim(side, false, 'call')}>
            <Phone size={16} />
          </button>
        )))}
      </div>
    )
  }

  return (
    <div ref={ref} data-dock={side} data-tabbed={tabbed ? 'yes' : undefined} className={`lm-dockzone flex min-h-0 min-w-0 shrink ${vertical || tabbed ? 'flex-col' : 'flex-row'}`} style={style}>
      <TabbedZone.Provider value={tabbed}>
      {tabbed ? (
        <>
          <div className="lm-docktabs" role="tablist" aria-label={`Angedockt ${SIDE_NAMES[side]}`} onContextMenu={(e) => menu.open(e)}>
            {tabs.map((t) =>
              t.chat ? (
                <DockTab key={t.key} chat={t.chat} selected={t === active}>
                  {t.label}
                </DockTab>
              ) : (
                <button key={t.key} type="button" role="tab" aria-selected={t === active} className="lm-docktab" onClick={() => showDockTab(side, t.key)} onAuxClick={(e) => e.button === 1 && (e.preventDefault(), undockCall())}>
                  {t.label}
                </button>
              ),
            )}
          </div>
          {active.node}
        </>
      ) : (
        tabs.map((t, i) => {
          const prev = tabs[i - 1]
          // Between two open panels: a divider that shares the room out between them.
          const split = prev?.chat && t.chat && !prev.collapsed && !t.collapsed
          return (
            <Fragment key={t.key}>
              {split && <ZoneSplit a={prev.chat!} b={t.chat!} across={vertical} />}
              {t.node}
            </Fragment>
          )
        })
      )}
      </TabbedZone.Provider>
      {menu.render((close) => (
        <>
          <MenuItem
            icon={<Rows3 size={16} />}
            label={wantTabs ? 'Nebeneinander zeigen' : 'Als Reiter zeigen'}
            hint={cramped && !wantTabs ? 'gerade zu eng' : undefined}
            onClick={() => (close(), setDockTabs(side, !wantTabs))}
          />
          <MenuItem icon={<Maximize2 size={16} />} label="Standardgröße" onClick={() => (close(), setDockSize(side, null))} />
          <MenuItem icon={<PanelsTopLeft size={16} />} label="Zone einklappen (schmale Leiste)" onClick={() => (close(), setDockSlim(side, true))} />
        </>
      ))}
      <span
        className="lm-dock-sizer"
        role="separator"
        aria-orientation={vertical ? 'vertical' : 'horizontal'}
        aria-label={`Größe der Andock-Fläche ${SIDE_NAMES[side]} ändern, Pfeiltasten, Pos1 für Standard`}
        tabIndex={0}
        title="Ziehen für die Größe · Doppelklick setzt zurück"
        onDoubleClick={() => setDockSize(side, null)}
        onKeyDown={onKey}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onLostPointerCapture={up}
      />
    </div>
  )
}



/**
 * The line between two panels of a zone: pulled, it gives one more room and the other less (each keeps at
 * least SPLIT_MIN). Double click or Home: equal again. Arrow keys move it too.
 */
const SPLIT_MIN = 120
function ZoneSplit({ a, b, across }: { a: DockedChat; b: DockedChat; across: boolean }) {
  const start = useRef<{ id: number; at: number; sa: number; sb: number; ga: number; gb: number } | null>(null)
  const boxes = (el: HTMLElement) => {
    const zone = el.parentElement
    const pa = zone?.querySelector<HTMLElement>(`:scope > [data-dock-key="${CSS.escape(a.channelId)}"]`)
    const pb = zone?.querySelector<HTMLElement>(`:scope > [data-dock-key="${CSS.escape(b.channelId)}"]`)
    if (!pa || !pb) return null
    const size = (x: HTMLElement) => (across ? x.getBoundingClientRect().height : x.getBoundingClientRect().width)
    return { sa: size(pa), sb: size(pb), ga: a.grow ?? 1, gb: b.grow ?? 1 }
  }
  // The two shares for `sa` pixels to the first, out of what both have together.
  const share = (sa: number, sb: number, ga: number, gb: number, nextA: number) => {
    const total = sa + sb
    const na = Math.min(total - SPLIT_MIN, Math.max(SPLIT_MIN, nextA))
    setDockedGrow({ [a.channelId]: ((ga + gb) * na) / total, [b.channelId]: ((ga + gb) * (total - na)) / total })
  }
  // Equal again: every panel of the zone, not just these two.
  const reset = () => setDockedGrow(Object.fromEntries(useDock.getState().chats.filter((c) => c.side === a.side).map((c) => [c.channelId, null])))
  // Gone mid-pull (a panel closed): the page must not stay in moving mode.
  useEffect(
    () => () => {
      if (start.current) document.body.classList.remove('lm-moving')
    },
    [],
  )
  return (
    <span
      className="lm-dock-split"
      data-across={across ? 'yes' : undefined}
      role="separator"
      aria-orientation={across ? 'horizontal' : 'vertical'}
      aria-label="Platz zwischen den beiden Panels verteilen, Pfeiltasten, Pos1 für alle gleich"
      tabIndex={0}
      title="Ziehen verteilt den Platz · Doppelklick: alle gleich groß"
      onDoubleClick={reset}
      onKeyDown={(e) => {
        if (e.key === 'Home') return (e.preventDefault(), reset())
        const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key]
        const m = step && boxes(e.currentTarget)
        if (!step || !m) return
        e.preventDefault()
        share(m.sa, m.sb, m.ga, m.gb, m.sa + step * 24)
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return
        const m = boxes(e.currentTarget)
        if (!m) return
        start.current = { id: e.pointerId, at: across ? e.clientY : e.clientX, ...m }
        e.currentTarget.setPointerCapture?.(e.pointerId)
        document.body.classList.add('lm-moving')
        e.preventDefault()
      }}
      onPointerMove={(e) => {
        const d = start.current
        if (!d || d.id !== e.pointerId) return
        share(d.sa, d.sb, d.ga, d.gb, d.sa + (across ? e.clientY : e.clientX) - d.at)
      }}
      onPointerUp={() => {
        start.current = null
        document.body.classList.remove('lm-moving')
      }}
      onLostPointerCapture={() => {
        start.current = null
        document.body.classList.remove('lm-moving')
      }}
    />
  )
}

/** A panel in a folded zone: its icon (with what's unread); a click opens the zone with it in front. */
function SlimIcon({ chat }: { chat: DockedChat }) {
  const info = useChatName(chat)
  const Icon = chatIcon(info.kind)
  return (
    <button type="button" className="lm-win-btn lm-dockslim-item" title={info.name} aria-label={`${info.name} zeigen`} onClick={() => setDockSlim(chat.side, false, chat.channelId)}>
      <Icon size={16} />
      <UnreadBadge channelId={chat.channelId} />
    </button>
  )
}

function ChatTabLabel({ chat }: { chat: DockedChat }) {
  const info = useChatName(chat)
  const Icon = chatIcon(info.kind)
  return (
    <>
      <Icon size={13} className="shrink-0" />
      <span className="truncate">{info.name}</span>
      <UnreadBadge channelId={chat.channelId} />
    </>
  )
}

/** A tab of a docked chat or list: pulled to another edge it docks there, let go elsewhere it pops out. */
function DockTab({ chat, selected, children }: { chat: DockedChat; selected: boolean; children: ReactNode }) {
  const drag = useDockDrag((side, x, y) => {
    // Let go on its tab row again: it moves to that spot among the tabs (on itself or the call's tab: it stays).
    // First, as the row lies along the edge that would dock it.
    const hit = document.elementFromPoint(x, y)
    const row = hit?.closest<HTMLElement>('.lm-docktabs')
    if (row && row.closest<HTMLElement>('[data-dock]')?.dataset.dock === chat.side) {
      const tab = hit?.closest<HTMLElement>('.lm-docktab')
      // On the free end of the row: last.
      if (!tab) return moveDocked(chat.channelId, null)
      if (!tab.dataset.dropTarget || tab.dataset.dropTarget === chat.channelId) return
      const r = tab.getBoundingClientRect()
      const keys = [...row.querySelectorAll<HTMLElement>('.lm-docktab[data-drop-target]')].map((t) => t.dataset.dropTarget!).filter((k) => k !== chat.channelId)
      const before = x < r.left + r.width / 2 ? tab.dataset.dropTarget : (keys[keys.indexOf(tab.dataset.dropTarget) + 1] ?? null)
      return moveDocked(chat.channelId, before)
    }
    if (side === chat.side) return
    if (side) return dockChat(chat.channelId, side, chat.thread)
    // Let go on another zone's tab row (a drag given up): it stays.
    if (row) return
    popChat(chat.channelId, chat.thread, { x, y })
  }, true)
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      className="lm-docktab"
      data-drop-target={chat.channelId}
      {...drag}
      onClick={() => showDockTab(chat.side, chat.channelId)}
      onAuxClick={(e) => e.button === 1 && (e.preventDefault(), undockChat(chat.channelId))}
      title="Ziehen zum Umsortieren, Umdocken oder als Fenster lösen · Mittlere Maustaste schließt"
    >
      {children}
    </button>
  )
}

function CallTabLabel({ channelId }: { channelId: string }) {
  const name = useStore((s) => findChannel(s.spaces, channelId)?.name)
  return (
    <>
      <Phone size={13} className="shrink-0 text-success" />
      <span className="truncate">{name ?? 'Anruf'}</span>
    </>
  )
}

function DockedChatPanel({ chat, first, last }: { chat: DockedChat; first: boolean; last: boolean }) {
  const info = useChatName(chat)
  const menu = useContextMenu()
  const vertical = chat.side === 'left' || chat.side === 'right'
  const tabbed = useContext(TabbedZone)
  const folded = vertical && !!chat.collapsed && !tabbed
  const open = () => {
    undockChat(chat.channelId, false)
    openInMain(chat)
  }
  // Let go at an edge: dock there; anywhere else: pop out as a window right there.
  const self = useRef<HTMLElement>(null)
  useFreshFocus(chat.channelId, self, `${info.name} ${SIDE_NAMES[chat.side].toLowerCase()} angedockt.`)
  const drag = useDockDrag((side, x, y) => {
    // Let go on another panel's title bar: the two become tabs of that panel's zone, this one in front.
    const head = document.elementFromPoint(x, y)?.closest<HTMLElement>('.lm-dockpanel-head')
    const host = head?.closest<HTMLElement>('.lm-dockzone > .lm-dockpanel')
    const hostSide = host?.parentElement?.dataset.dock as DockSide | undefined
    if (host && host !== self.current && host.dataset.dockKey && hostSide) {
      if (chat.side !== hostSide) dockChat(chat.channelId, hostSide, chat.thread)
      moveDocked(chat.channelId, host.dataset.dockKey)
      setDockTabs(hostSide, true)
      showDockTab(hostSide, chat.channelId)
      return
    }
    // Its own side again, or let go inside its own zone: it moves to that spot among the zone's panels.
    const zone = self.current?.parentElement
    const z = zone?.getBoundingClientRect()
    const inZone = !!z && x >= z.left && x <= z.right && y >= z.top && y <= z.bottom
    if (side === chat.side || (!side && inZone)) {
      if (!zone) return
      const others = [...zone.querySelectorAll<HTMLElement>(':scope > .lm-dockpanel')].filter((el) => el !== self.current)
      if (!others.length) return
      const pos = vertical ? y : x
      const next = others.find((el) => {
        const r = el.getBoundingClientRect()
        return pos < (vertical ? r.top + r.height / 2 : r.left + r.width / 2)
      })
      return moveDocked(chat.channelId, next?.dataset.dockKey ?? null)
    }
    if (side) return dockChat(chat.channelId, side, chat.thread)
    popChat(chat.channelId, chat.thread, { x, y })
  })
  const Icon = chatIcon(info.kind)
  const items = (close: () => void) => (
    <>
      <MenuItem icon={<ExternalLink size={16} />} label="Als Hauptansicht öffnen" onClick={() => (close(), open())} />
      <MenuItem icon={<PictureInPicture2 size={16} />} label="Als Fenster lösen" onClick={() => (close(), popChat(chat.channelId, chat.thread))} />
      {osWindowsPossible() && (
        <MenuItem
          icon={<AppWindow size={16} />}
          label="In eigenem Fenster öffnen"
          onClick={() => {
            close()
            const r = self.current?.getBoundingClientRect()
            if (!r || !popOut(chat.channelId, lastBox(chat.channelId) ?? onScreen({ left: r.left, top: r.top, width: Math.max(r.width, 420), height: Math.max(r.height, 520) }))) toast('Das Fenster wurde vom Browser blockiert.', { kind: 'error' })
          }}
        />
      )}
      <MenuSeparator />
      <DockSideItems current={chat.side} onPick={(s) => dockChat(chat.channelId, s, chat.thread)} close={close} />
      {vertical && <MenuItem icon={folded ? <ChevronDown size={16} /> : <ChevronUp size={16} />} label={folded ? 'Ausklappen' : 'Einklappen'} onClick={() => (close(), setDockedCollapsed(chat.channelId, !folded))} />}
      {(!first || !last) && <MenuSeparator />}
      {!first && <MenuItem icon={vertical ? <ArrowUp size={16} /> : <ArrowLeft size={16} />} label={vertical ? 'Nach oben' : 'Nach links'} onClick={() => (close(), shiftDocked(chat.channelId, -1))} />}
      {!last && <MenuItem icon={vertical ? <ArrowDown size={16} /> : <ArrowRight size={16} />} label={vertical ? 'Nach unten' : 'Nach rechts'} onClick={() => (close(), shiftDocked(chat.channelId, 1))} />}
      <MenuItem icon={<PanelsTopLeft size={16} />} label="Zone einklappen (schmale Leiste)" onClick={() => (close(), setDockSlim(chat.side, true))} />
      <MenuItem icon={<ArrowLeftRight size={16} />} label={`Mit Zone ${SIDE_NAMES[OPPOSITE[chat.side]].toLowerCase()} tauschen`} onClick={() => (close(), swapZones(chat.side))} />
      <MenuSeparator />
      <DockLayoutItems close={close} />
      <MenuSeparator />
      <MenuItem icon={<X size={16} />} label="Abdocken (schließen)" onClick={() => (close(), undockChat(chat.channelId))} danger />
      {!(first && last) && <MenuItem icon={<X size={16} />} label="Alle in dieser Zone schließen" onClick={() => (close(), closeZone(chat.side))} danger />}
    </>
  )
  return (
    <section ref={self} data-chat-id={parsePanel(chat.channelId) ? undefined : chat.channelId} data-dock-key={chat.channelId} data-chat-thread={chat.thread ? 'yes' : undefined} data-collapsed={folded ? 'yes' : undefined} className="lm-dockpanel flex min-h-0 min-w-0 flex-1 flex-col" style={chat.grow && !folded ? { flexGrow: chat.grow } : undefined} aria-label={`Angedockt: ${info.name}`} onContextMenu={(e) => (e.target as Element).closest('.lm-dockpanel-head') && menu.open(e)}>
      <div
        className="lm-dockpanel-head"
        {...drag}
        onDoubleClick={(e) => vertical && !(e.target as Element).closest('button') && setDockedCollapsed(chat.channelId, !folded)}
        onAuxClick={(e) => e.button === 1 && !(e.target as Element).closest('button') && (e.preventDefault(), undockChat(chat.channelId))}
        title={`Ziehen zum Umdocken oder als Fenster lösen, auf die Titelleiste eines anderen Panels = Reiter${vertical ? ' · Doppelklick klappt ein/aus' : ''} · Mittelklick schließt · Rechtsklick für mehr`}
      >
        <span className="lm-dockpanel-grip" data-dock-grip aria-hidden="true">
          <GripVertical size={14} />
        </span>
        <Icon size={14} className="shrink-0 text-faint" />
        <button type="button" className="min-w-0 truncate text-left text-[13px] font-semibold hover:underline" onClick={open} title="Als Hauptansicht öffnen">
          {info.name}
        </button>
        <UnreadBadge channelId={chat.channelId} />
        <span className="min-w-2 flex-1 self-stretch" aria-hidden="true" />
        {vertical && (
          <button type="button" className="lm-win-btn lm-dock-fold" title={folded ? 'Ausklappen' : 'Einklappen'} aria-label={folded ? 'Ausklappen' : 'Einklappen'} aria-expanded={!folded} onClick={() => setDockedCollapsed(chat.channelId, !folded)}>
            {folded ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
          </button>
        )}
        <button type="button" className="lm-win-btn" title="Andock-Menü" aria-label="Andock-Menü" onClick={(e: ReactMouseEvent) => menu.open(e)}>
          {(() => {
            const S = SIDE_ICONS[chat.side]
            return <S size={15} />
          })()}
        </button>
        <button type="button" className="lm-win-btn" title="Abdocken" aria-label="Abdocken" onClick={() => closeWithFlight(chat.channelId, self.current, () => undockChat(chat.channelId))}>
          <X size={15} />
        </button>
      </div>
      {/* Folded: hidden, not gone, so a draft or a search in it stays. */}
      <div className="lm-dockpanel-body flex min-h-0 min-w-0 flex-1">
        <DockBody chat={chat} folded={folded} />
      </div>
      {menu.render(items)}
    </section>
  )
}

/** My running call in a dock zone. */
function DockedCall({ channelId, side }: { channelId: string; side: DockSide }) {
  const menu = useContextMenu()
  const float = () => {
    undockCall()
    useCallWindow.setState({ mini: false, popped: true })
  }
  const minimize = () => {
    undockCall()
    useCallWindow.setState({ mini: true })
  }
  const drag = useDockDrag(
    (to) => {
      if (to) dockCall(to)
      else float()
    },
    false,
    undefined,
    false,
  )
  const items = (close: () => void) => (
    <>
      <DockSideItems current={side} onPick={dockCall} close={close} />
      <MenuSeparator />
      <MenuItem icon={<PictureInPicture2 size={16} />} label="Als Fenster lösen" onClick={() => (close(), float())} />
      <MenuItem icon={<Minus size={16} />} label="Minimieren" onClick={() => (close(), minimize())} />
    </>
  )
  return (
    <section className="lm-dockpanel lm-dockcall flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Angedockter Anruf" onContextMenu={(e) => (e.target as Element).closest('.lm-stage-top') && menu.open(e)}>
      <VoiceStage
        channelId={channelId}
        embedded
        docked
        handle={{ ...drag, title: 'Ziehen zum Umdocken oder Lösen · Rechtsklick für mehr' }}
        tools={
          <>
            <button type="button" className="lm-win-btn" title="Andock-Menü" aria-label="Andock-Menü" onClick={(e: ReactMouseEvent) => menu.open(e)}>
              {(() => {
                const S = SIDE_ICONS[side]
                return <S size={16} />
              })()}
            </button>
            <button type="button" className="lm-win-btn" onClick={minimize} title="Minimieren" aria-label="Minimieren">
              <Minus size={16} />
            </button>
            <button type="button" className="lm-win-btn" onClick={float} title="Als Fenster lösen" aria-label="Als Fenster lösen">
              <PictureInPicture2 size={16} />
            </button>
          </>
        }
      />
      {menu.render(items)}
    </section>
  )
}
