// Ploppen: chats, channels, DMs and threads popped out into floating windows over the app (lib/dock).
// Each window drags by its title bar, resizes at its corner, comes to the front on a click and docks
// into a zone when let go at an edge of the middle. Desktop and tablet only; positions stay on this device.

import { ChevronDown, ChevronUp, Droplet, ExternalLink, GripVertical, PanelRight, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { chatRect } from '../lib/callWindow'
import { POP_MIN, closePop, dockChat, placePop, raisePop, setDockHover, setPopFlag, snapZone, useDock, parsePanel } from '../lib/dock'
import type { PoppedChat } from '../lib/dock'
import { DockBody, UnreadBadge } from './DockBody'
import { chatIcon, openInMain, useChatName } from './dockParts'
import { DockLayoutItems, DockSideItems } from './DockMenu'
import { MenuItem, MenuSeparator, useContextMenu } from './Overlay'

/** All floating chat windows; the ones showing the main view's chat or open thread wait hidden. */
export function PopLayer({ hide }: { hide: (string | null)[] }) {
  const pops = useDock((s) => s.pops)
  return (
    <>
      {pops.map((p, i) => (hide.includes(p.channelId) ? null : <PopWindow key={p.channelId} pop={p} z={i} top={i === pops.length - 1} />))}
    </>
  )
}

interface Drag {
  id: number
  x: number
  y: number
  box: { left: number; top: number; width: number; height: number }
  resize: boolean
  moved: boolean
}

function PopWindow({ pop, z, top }: { pop: PoppedChat; z: number; top: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const info = useChatName(pop)
  const menu = useContextMenu()
  const Icon = chatIcon(info.kind)

  useEffect(
    () => () => {
      if (drag.current?.moved) {
        document.body.classList.remove('lm-moving')
        setDockHover(null)
      }
    },
    [],
  )
  // A smaller screen keeps the window reachable.
  const id = pop.channelId
  useEffect(() => {
    const onResize = () => {
      const me = useDock.getState().pops.find((p) => p.channelId === id)
      if (me) placePop(id, me)
    }
    addEventListener('resize', onResize)
    return () => removeEventListener('resize', onResize)
  }, [id])

  const open = () => {
    closePop(pop.channelId)
    openInMain(pop)
  }

  const start = (e: ReactPointerEvent<HTMLElement>, resize: boolean) => {
    if (e.button !== 0 || !e.isPrimary || !ref.current) return
    if (!resize && (e.target as Element).closest('button,a,input,textarea,select')) return
    const r = ref.current.getBoundingClientRect()
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, box: { left: r.left, top: r.top, width: r.width, height: r.height }, resize, moved: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    e.preventDefault()
  }
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    const el = ref.current
    if (!d || d.id !== e.pointerId || !el) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 4) return
      d.moved = true
      el.dataset.drag = 'yes'
      document.body.classList.add('lm-moving')
    }
    if (d.resize) {
      const w = Math.min(innerWidth - d.box.left - 8, Math.max(POP_MIN.width, d.box.width + dx))
      const h = Math.min(innerHeight - d.box.top - 8, Math.max(POP_MIN.height, d.box.height + dy))
      Object.assign(el.style, { width: `${w}px`, height: `${h}px` })
      return
    }
    el.style.left = `${d.box.left + dx}px`
    el.style.top = `${Math.max(8, d.box.top + dy)}px`
    const zone = snapZone(e.clientX, e.clientY, chatRect())
    setDockHover(zone)
    el.dataset.docking = zone ? 'yes' : 'no'
  }
  const finish = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    const el = ref.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    if (!d.moved || !el) return
    document.body.classList.remove('lm-moving')
    delete el.dataset.drag
    delete el.dataset.docking
    // A cancelled pointer (system gesture, pen lifted away) never docks; the window stays where it is.
    const zone = d.resize || e.type !== 'pointerup' ? null : useDock.getState().hover
    setDockHover(null)
    if (zone) {
      dockChat(pop.channelId, zone, pop.thread)
      return
    }
    const r = el.getBoundingClientRect()
    // Folded up, the window keeps the height it unfolds to.
    placePop(pop.channelId, { left: r.left, top: r.top, width: r.width, height: pop.collapsed ? pop.height : r.height })
  }
  const pointer = (resize: boolean) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => start(e, resize),
    onPointerMove: move,
    onPointerUp: finish,
    onPointerCancel: finish,
  })

  const items = (close: () => void) => (
    <>
      <MenuItem icon={<ExternalLink size={16} />} label="Als Hauptansicht öffnen" onClick={() => (close(), open())} />
      <MenuSeparator />
      <DockSideItems current={null} onPick={(s) => dockChat(pop.channelId, s, pop.thread)} close={close} />
      <MenuSeparator />
      <MenuItem icon={pop.collapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />} label={pop.collapsed ? 'Ausklappen' : 'Einklappen'} onClick={() => (close(), setPopFlag(pop.channelId, 'collapsed', !pop.collapsed))} />
      <MenuItem icon={<Droplet size={16} />} label={pop.faded ? 'Nicht mehr durchsichtig' : 'Durchsichtig ohne Maus'} onClick={() => (close(), setPopFlag(pop.channelId, 'faded', !pop.faded))} />
      <MenuSeparator />
      <DockLayoutItems close={close} />
      <MenuSeparator />
      <MenuItem icon={<X size={16} />} label="Fenster schließen" onClick={() => (close(), closePop(pop.channelId))} danger />
    </>
  )

  return (
    <div
      ref={ref}
      role="dialog"
      data-chat-id={parsePanel(pop.channelId) ? undefined : pop.channelId}
      data-dock-key={pop.channelId}
      data-chat-thread={pop.thread ? 'yes' : undefined}
      aria-label={`Fenster: ${info.name}`}
      className="lm-pop"
      data-top={top ? 'yes' : undefined}
      data-collapsed={pop.collapsed ? 'yes' : undefined}
      data-faded={pop.faded ? 'yes' : undefined}
      style={{ left: pop.left, top: pop.top, width: pop.width, height: pop.collapsed ? 'auto' : pop.height, zIndex: 40 + z }}
      onPointerDownCapture={() => raisePop(pop.channelId)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && e.target === e.currentTarget) closePop(pop.channelId)
      }}
    >
      <div className="lm-dockpanel-head lm-pop-head" {...pointer(false)} onContextMenu={(e: ReactMouseEvent) => menu.open(e)} onDoubleClick={(e) => !(e.target as Element).closest('button') && open()} title="Ziehen zum Verschieben, an einen Rand zum Andocken · Doppelklick öffnet groß">
        <span className="lm-dockpanel-grip" aria-hidden="true">
          <GripVertical size={14} />
        </span>
        <Icon size={14} className="shrink-0 text-faint" />
        <button type="button" className="min-w-0 truncate text-left text-[13px] font-semibold hover:underline" onClick={open} title="Als Hauptansicht öffnen">
          {info.name}
        </button>
        <UnreadBadge channelId={pop.channelId} />
        <span className="min-w-2 flex-1 self-stretch" aria-hidden="true" />
        <button
          type="button"
          className="lm-win-btn"
          title={pop.collapsed ? 'Ausklappen' : 'Einklappen'}
          aria-label={pop.collapsed ? 'Ausklappen' : 'Einklappen'}
          aria-expanded={!pop.collapsed}
          onClick={() => setPopFlag(pop.channelId, 'collapsed', !pop.collapsed)}
        >
          {pop.collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
        <button type="button" className="lm-win-btn" title="Andocken" aria-label="Andocken" onClick={() => dockChat(pop.channelId, 'right', pop.thread)} onContextMenu={(e) => (e.preventDefault(), e.stopPropagation(), menu.open(e))}>
          <PanelRight size={15} />
        </button>
        <button type="button" className="lm-win-btn" title="Fenster schließen" aria-label="Fenster schließen" onClick={() => closePop(pop.channelId)}>
          <X size={15} />
        </button>
      </div>
      {/* Folded: hidden, not gone, so a search or a draft in it stays. */}
      <div className="lm-dockpanel flex min-h-0 min-w-0 flex-1" hidden={pop.collapsed}>
        <DockBody chat={pop} folded={pop.collapsed} />
      </div>
      {!pop.collapsed && <span className="lm-win-sizer" aria-hidden="true" {...pointer(true)} />}
      {menu.render(items)}
    </div>
  )
}
