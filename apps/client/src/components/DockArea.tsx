// Andocken: the middle of the app with its dock zones. The main view sits in the middle; docked chats,
// channels, threads and the running call sit above, below, left or right of it (lib/dock). Each zone
// can be resized at its inner edge; each panel can be dragged by its title bar to another zone, moved
// within its zone, opened as the main view or closed. While something is dragged, the zone it would
// land in lights up. Phones show the main view only.

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ExternalLink, GripVertical, Hash, MessagesSquare, PictureInPicture2, Minus, X, AtSign } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { HTMLAttributes, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { chatRect, useCallWindow } from '../lib/callWindow'
import type { Rect } from '../lib/callWindow'
import { SIDE_NAMES, clampDock, dockCall, dockChat, dockSize, setDockHover, setDockSize, shiftDocked, snapZone, undockCall, undockChat, useDock, zoneRect } from '../lib/dock'
import type { DockSide, DockedChat } from '../lib/dock'
import { useIsMobile } from '../lib/mobile'
import { displayName } from '../lib/protocol'
import { useStore } from '../lib/store'
import { openThread } from '../lib/threads'
import { useUi } from '../lib/ui'
import { useVoice } from '../lib/voice'
import { ChatView, findChannel } from './ChatView'
import { MenuItem, MenuSeparator, useContextMenu } from './Overlay'
import { DockSideItems, SIDE_ICONS } from './DockMenu'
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
    return (
      <DockZone side={side} key={side}>
        {withCall && <DockedCall channelId={call!} side={side} />}
        {list.map((c) => (
          <DockedChatPanel key={c.channelId} chat={c} first={list[0] === c && !withCall} last={list[list.length - 1] === c} />
        ))}
      </DockZone>
    )
  }

  return (
    <div data-lm-center className="lm-dockarea relative flex min-h-0 min-w-0 flex-1 flex-col">
      {zone('top')}
      <div className="flex min-h-0 min-w-0 flex-1">
        {zone('left')}
        <div className="lm-dock-main flex min-h-0 min-w-0 flex-1">{children}</div>
        {zone('right')}
      </div>
      {zone('bottom')}
      <DropPreview />
    </div>
  )
}

/** The lit zone while something is dragged towards an edge. */
function DropPreview() {
  const hover = useDock((s) => s.hover)
  const size = useDock((s) => (s.hover ? dockSize(s, s.hover) : 0))
  // Read at render: the preview only shows while dragging, when the middle doesn't move.
  const c = hover ? chatRect() : null
  const rect: Rect | null = hover && c ? zoneRect(hover, c, size) : null
  if (!hover || !rect) return null
  const Icon = SIDE_ICONS[hover]
  return (
    <div className="lm-dock-drop" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }} aria-hidden="true">
      <span className="lm-dock-drop-label">
        <Icon size={18} /> {SIDE_NAMES[hover]} andocken
      </span>
    </div>
  )
}

function DockZone({ side, children }: { side: DockSide; children: ReactNode }) {
  const size = useDock((s) => dockSize(s, side))
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; start: number; size: number } | null>(null)
  const vertical = side === 'left' || side === 'right'
  const style = vertical ? { width: size } : { height: size }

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

  return (
    <div ref={ref} data-dock={side} className={`lm-dockzone flex min-h-0 min-w-0 shrink-0 ${vertical ? 'flex-col' : 'flex-row'}`} style={style}>
      {children}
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
 * Drag props for a title bar: moving it towards an edge of the middle lights that zone, letting go there
 * calls onDrop with the side (or null when it was let go elsewhere). Buttons in the bar keep their clicks.
 */
export function useDockDrag(onDrop: (side: DockSide | null, x: number, y: number) => void): HTMLAttributes<HTMLElement> {
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null)
  useEffect(
    () => () => {
      if (drag.current?.moved) {
        document.body.classList.remove('lm-moving')
        setDockHover(null)
      }
    },
    [],
  )
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest('button,a,input,textarea,select,[role="button"]:not([data-dock-grip])')) return
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
      e.currentTarget.setPointerCapture?.(e.pointerId)
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current
      if (!d || d.id !== e.pointerId) return
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return
      if (!d.moved) document.body.classList.add('lm-moving', 'lm-docking')
      d.moved = true
      setDockHover(snapZone(e.clientX, e.clientY, chatRect()))
    },
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current
      if (!d || d.id !== e.pointerId) return
      drag.current = null
      if (!d.moved) return
      document.body.classList.remove('lm-moving', 'lm-docking')
      const side = useDock.getState().hover
      setDockHover(null)
      onDrop(side, e.clientX, e.clientY)
    },
    onPointerCancel: () => {
      if (drag.current?.moved) document.body.classList.remove('lm-moving', 'lm-docking')
      drag.current = null
      setDockHover(null)
    },
  }
}

type ChatKind = 'thread' | 'dm' | 'channel'

function useChatName(chat: DockedChat): { name: string; kind: ChatKind } {
  return useStore(
    useShallow((s) => {
      if (chat.thread) return { name: s.threads[chat.channelId]?.name ?? 'Thread', kind: 'thread' as ChatKind }
      const dm = s.dms[chat.channelId]
      if (dm) return { name: dm.name || dm.recipients.map(displayName).join(', ') || 'Gruppe', kind: 'dm' as ChatKind }
      return { name: findChannel(s.spaces, chat.channelId)?.name ?? 'Kanal', kind: 'channel' as ChatKind }
    }),
  )
}

function DockedChatPanel({ chat, first, last }: { chat: DockedChat; first: boolean; last: boolean }) {
  const info = useChatName(chat)
  const menu = useContextMenu()
  const spaceId = useStore((s) => (chat.thread ? undefined : findChannel(s.spaces, chat.channelId)?.space_id))
  const vertical = chat.side === 'left' || chat.side === 'right'
  const open = () => {
    undockChat(chat.channelId)
    if (chat.thread) openThread(chat.channelId)
    else if (spaceId) useUi.getState().openSpace(spaceId, chat.channelId)
    else useUi.getState().openHome(chat.channelId)
  }
  const drag = useDockDrag((side) => {
    if (side) dockChat(chat.channelId, side, chat.thread)
  })
  const Icon = info.kind === 'thread' ? MessagesSquare : info.kind === 'dm' ? AtSign : Hash
  const items = (close: () => void) => (
    <>
      <MenuItem icon={<ExternalLink size={16} />} label="Als Hauptansicht öffnen" onClick={() => (close(), open())} />
      <MenuSeparator />
      <DockSideItems current={chat.side} onPick={(s) => dockChat(chat.channelId, s, chat.thread)} close={close} />
      {(!first || !last) && <MenuSeparator />}
      {!first && <MenuItem icon={vertical ? <ArrowUp size={16} /> : <ArrowLeft size={16} />} label={vertical ? 'Nach oben' : 'Nach links'} onClick={() => (close(), shiftDocked(chat.channelId, -1))} />}
      {!last && <MenuItem icon={vertical ? <ArrowDown size={16} /> : <ArrowRight size={16} />} label={vertical ? 'Nach unten' : 'Nach rechts'} onClick={() => (close(), shiftDocked(chat.channelId, 1))} />}
      <MenuSeparator />
      <MenuItem icon={<X size={16} />} label="Abdocken (schließen)" onClick={() => (close(), undockChat(chat.channelId))} danger />
    </>
  )
  return (
    <section className="lm-dockpanel flex min-h-0 min-w-0 flex-1 flex-col" aria-label={`Angedockt: ${info.name}`} onContextMenu={(e) => (e.target as Element).closest('.lm-dockpanel-head') && menu.open(e)}>
      <div className="lm-dockpanel-head" {...drag} title="Ziehen zum Umdocken · Rechtsklick für mehr">
        <span className="lm-dockpanel-grip" data-dock-grip aria-hidden="true">
          <GripVertical size={14} />
        </span>
        <Icon size={14} className="shrink-0 text-faint" />
        <button type="button" className="min-w-0 truncate text-left text-[13px] font-semibold hover:underline" onClick={open} title="Als Hauptansicht öffnen">
          {info.name}
        </button>
        <span className="min-w-2 flex-1 self-stretch" aria-hidden="true" />
        <button type="button" className="lm-win-btn" title="Andock-Menü" aria-label="Andock-Menü" onClick={(e: ReactMouseEvent) => menu.open(e)}>
          {(() => {
            const S = SIDE_ICONS[chat.side]
            return <S size={15} />
          })()}
        </button>
        <button type="button" className="lm-win-btn" title="Abdocken" aria-label="Abdocken" onClick={() => undockChat(chat.channelId)}>
          <X size={15} />
        </button>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1">
        <ChatView key={chat.channelId} channelId={chat.channelId} thread={chat.thread} docked />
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
  const drag = useDockDrag((to) => {
    if (to) dockCall(to)
    else float()
  })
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
