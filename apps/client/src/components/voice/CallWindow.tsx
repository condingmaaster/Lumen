// Nebula Float: the call as a non-modal window over the chat. One host shows the active DM call as a
// free window, fitted to the chat column, docked above its DM, or as a small bar. Media stays in
// lib/voice.ts; switching only changes which surface renders the stage.

import { GripVertical, Maximize2, Mic, MicOff, Minimize2, Minus, PhoneOff, PictureInPicture2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { HTMLAttributes, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Avatar } from '../Avatar'
import { MenuItem, MenuSeparator, hasOpenLayer, useContextMenu } from '../Overlay'
import { DockSideItems, SIDE_ICONS } from '../DockMenu'
import { SIDE_NAMES, dockCall, setDockHover, snapZone, useDock } from '../../lib/dock'
import type { DockSide } from '../../lib/dock'
import { useChannelLabel } from './shared'
import {
  type CallView,
  type Rect,
  type Slot,
  chatRect,
  clampBox,
  closeRing,
  detach,
  endCallSession,
  fittedRect,
  freeRect,
  geoOf,
  minSize,
  place,
  setGeo,
  startCallSession,
  useCallWindow,
  viewport,
} from '../../lib/callWindow'
import { useIsMobile } from '../../lib/mobile'
import { reducedMotion } from '../../lib/motion'
import { saverOn } from '../../lib/saver'
import { displayName } from '../../lib/protocol'
import { useStore, voiceIn } from '../../lib/store'
import { useVoice } from '../../lib/voice'
import { useLayout } from '../../lib/layout'
import { CallTimer, VoiceStage } from './VoiceStage'
import './call.css'

export interface WindowHandle {
  /** Spread onto the element that drags the window (title bar). */
  handle: HTMLAttributes<HTMLDivElement>
  /** "Auf Chatgröße" / "Fenstergröße" toggle. */
  sizeButton: ReactNode
}

interface Drag {
  id: number
  x: number
  y: number
  left: number
  top: number
  w: number
  h: number
  moved: boolean
  resize: boolean
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

/**
 * A fixed, draggable, resizable frame. Pointer events only on the frame itself: the chat behind stays
 * usable. Position and size live in useCallWindow; while dragging the DOM is written directly.
 */
// Minimizing and reopening travel between the window and the mini bar: a glass outline flies to where
// the bar really lands, and the window opens out of the bar's (possibly moved) spot.
type Box = { left: number; top: number; width: number; height: number }
let flight: { to: 'mini' | 'window'; from: Box; at: number } | null = null
/** The window's opening move; grabbing the window mid-way interrupts it. */
let opening: Animation | null = null

function launch(to: 'mini' | 'window', el: Element | null) {
  const r = el?.getBoundingClientRect()
  flight = r && !reducedMotion() && !saverOn() ? { to, from: { left: r.left, top: r.top, width: r.width, height: r.height }, at: performance.now() } : null
}
function land(to: 'mini' | 'window'): Box | null {
  // Only right after the click that launched it (a bar that shows for another reason just appears).
  const f = flight?.to === to && performance.now() - flight.at < 1000 ? flight.from : null
  // Cleared after this commit, so the dev double effect run still finds it.
  if (f) queueMicrotask(() => (flight = null))
  return f
}

/**
 * Ring cards mounted right now: while one is open, Escape belongs to it (it leaves its chat size; a free
 * card ignores it) and never reaches the call window below.
 */
let ringFrames = 0

export function FloatFrame({
  view,
  slot = 'call',
  className = '',
  label,
  onEscape,
  onDock,
  onMenu,
  children,
}: {
  view: CallView
  /** "ring": a ring card for another call while one runs; it moves and fits on its own. */
  slot?: Slot
  className?: string
  label: string
  /** Escape when the window isn't fitted (fitted windows go back to their free size first). */
  onEscape?: () => void
  /** Let go over an edge of the middle: dock there (the zone lights up while dragging). */
  onDock?: (side: DockSide) => void
  /** Right-click on the title bar. */
  onMenu?: (e: ReactMouseEvent) => void
  children: (h: WindowHandle) => ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const { fit, anchor, size } = useCallWindow(
    useShallow((s) => ({ fit: geoOf(s, slot).fit, anchor: geoOf(s, slot).anchor, size: s.sizes[view] })),
  )
  const geo = () => geoOf(useCallWindow.getState(), slot)
  const [, setTick] = useState(0)
  const rerender = () => setTick((t) => t + 1)
  const [motion, setMotion] = useState(false)

  // Layout is read after render: the fitted rect follows the chat column while fitted.
  const fitted = fit ? fittedRect() : null
  const rect: Rect = fitted ?? freeRect(view, slot)
  // (anchor/size are read through freeRect; listed so the linter sees the dependency)
  void anchor
  void size

  // Window listeners call the latest finish() (the view can change while mounted, e.g. a share starts).
  const finishRef = useRef<() => void>(() => {})
  useEffect(() => {
    finishRef.current = () => finish()
  })
  useEffect(() => {
    const onResize = () => {
      finishRef.current()
      rerender()
    }
    const onBlur = () => finishRef.current()
    addEventListener('resize', onResize)
    addEventListener('blur', onBlur)
    return () => {
      removeEventListener('resize', onResize)
      removeEventListener('blur', onBlur)
      // Unmounted mid-drag (call ended, switched to the bar): don't leave the grab cursor behind.
      if (drag.current?.moved) document.body.classList.remove('lm-moving')
    }
  }, [])

  useLayoutEffect(() => {
    if (!fit) return
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(rerender)
    let col: Element | null = null
    // The chat column is a new element when the dock layout switches (DockArea): follow the current one.
    const watch = () => {
      const now = document.querySelector('[data-lm-center]')
      if (now === col) return
      if (col) ro.unobserve(col)
      col = now
      if (col) ro.observe(col)
    }
    watch()
    let frame = 0
    // A moved or hidden column shifts the chat without resizing it (lib/layout): measure again after the commit.
    const off = useLayout.subscribe(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        watch()
        rerender()
      })
    })
    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
      off()
    }
  }, [fit])

  const toggleFit = () => {
    setMotion(true)
    setGeo(slot, (g) => ({ fit: !g.fit }))
  }

  useLayoutEffect(() => {
    const el = ref.current
    const from = view === 'ring' ? null : land('window')
    if (!el || !from || !el.animate) return
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) return
    const a = el.animate(
      [
        {
          transformOrigin: 'top left',
          transform: `translate(${from.left - r.left}px, ${from.top - r.top}px) scale(${from.width / r.width}, ${from.height / r.height})`,
          opacity: 0.55,
        },
        { transformOrigin: 'top left', transform: 'none', opacity: 1 },
      ],
      { duration: 380, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    )
    opening = a
    a.onfinish = a.oncancel = () => {
      if (opening === a) opening = null
    }
    return () => a.cancel()
    // Mount only: the flight belongs to this window's arrival.
  }, [])

  useEffect(() => {
    if (view !== 'ring') return
    ringFrames++
    return () => {
      ringFrames--
    }
  }, [view])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A held Escape must not leave chat size and then, on the repeat, minimize too.
      if (e.key !== 'Escape' || e.repeat || e.defaultPrevented || isTyping(e.target) || hasOpenLayer()) return
      if (view !== 'ring' && ringFrames > 0) return
      if (geo().fit) {
        e.preventDefault()
        toggleFit()
      } else if (onEscape && view !== 'ring') {
        // A free ring card never reacts to Escape: declining stays a deliberate click.
        e.preventDefault()
        onEscape()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  })

  function start(e: ReactPointerEvent<HTMLElement>, resize: boolean) {
    if (e.button !== 0 || !e.isPrimary || drag.current || !ref.current) return
    if (!resize && (e.target as Element).closest('button,a,input,textarea,select')) return
    if (opening && (opening.effect as KeyframeEffect | null)?.target === ref.current) {
      // Grabbed while still opening: stop right where it is and drag from there.
      const v = ref.current.getBoundingClientRect()
      opening.cancel()
      const end = ref.current.getBoundingClientRect()
      const p = clampBox(v.left, v.top, end.width, end.height, viewport())
      Object.assign(ref.current.style, { left: `${p.left}px`, top: `${p.top}px` })
      setGeo(slot, { fit: false, anchor: p })
    }
    const r = ref.current.getBoundingClientRect()
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, left: r.left, top: r.top, w: r.width, h: r.height, moved: false, resize }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    e.preventDefault()
  }

  function move(e: ReactPointerEvent<HTMLElement>) {
    const d = drag.current
    const el = ref.current
    if (!d || e.pointerId !== d.id || !el) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 3) return
      d.moved = true
      setMotion(false)
      el.dataset.motion = 'no'
      el.dataset.drag = 'yes'
      document.body.classList.add('lm-moving')
      if (geo().fit && !d.resize) {
        // Pull loose: free size, same grip point under the pointer.
        const saved = { ...useCallWindow.getState().sizes[view], ...geo().anchor }
        const free = detach(view, viewport(), saved, { left: d.left, top: d.top, width: d.w, height: d.h }, d.x)
        Object.assign(d, { left: free.left, top: free.top, w: free.width, h: free.height })
        setGeo(slot, { fit: false, anchor: { left: free.left, top: free.top } })
        Object.assign(el.style, { width: `${free.width}px`, height: `${free.height}px` })
      }
    }
    if (d.resize) {
      const min = minSize(view)
      const w = Math.min(innerWidth - d.left - 7, Math.max(min.width, d.w + dx))
      const h = Math.min(innerHeight - d.top - 7, Math.max(min.height, d.h + dy))
      Object.assign(el.style, { width: `${w}px`, height: `${h}px` })
    } else {
      const p = clampBox(d.left + dx, d.top + dy, d.w, d.h, viewport())
      Object.assign(el.style, { left: `${p.left}px`, top: `${p.top}px` })
      if (onDock) {
        const zone = snapZone(e.clientX, e.clientY, chatRect())
        setDockHover(zone)
        el.dataset.docking = zone ? 'yes' : 'no'
      }
    }
  }

  function finish(e?: ReactPointerEvent<HTMLElement>) {
    const d = drag.current
    if (!d || (e && e.pointerId !== d.id)) return
    drag.current = null
    document.body.classList.remove('lm-moving')
    const el = ref.current
    if (el) delete el.dataset.drag
    if (!d.moved || !el) return
    // Only a real let-go docks; a cancelled pointer leaves the window where it was dragged to.
    const zone = onDock && !d.resize && e?.type === 'pointerup' ? useDock.getState().hover : null
    setDockHover(null)
    delete el.dataset.docking
    if (zone && onDock) {
      // Docked: the window's spot stays what it was before this drag.
      setGeo(slot, { anchor: { left: d.left, top: d.top } })
      onDock(zone)
      return
    }
    const r = el.getBoundingClientRect()
    if (d.resize) setSize(r.width, r.height)
    setGeo(slot, { anchor: { left: r.left, top: r.top } })
  }

  function setSize(width: number, height: number) {
    useCallWindow.setState((s) => ({ sizes: { ...s.sizes, [view]: { width, height } } }))
  }

  const pointer = (resize: boolean) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => start(e, resize),
    onPointerMove: move,
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture: finish,
  })

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter') {
      e.preventDefault()
      toggleFit()
      return
    }
    if (!e.key.startsWith('Arrow')) return
    e.preventDefault()
    const step = e.shiftKey ? 40 : 10
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    const dx = step * (Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft'))
    const dy = step * (Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp'))
    const free = geo().fit ? freeRect(view, slot) : { left: r.left, top: r.top, width: r.width, height: r.height }
    setGeo(slot, { fit: false, anchor: clampBox(free.left + dx, free.top + dy, free.width, free.height, viewport()) })
  }

  // Corner grip by keyboard: arrows resize by 10 px (Shift 40), Home or Enter back to the default size.
  const onSizerKey = (e: ReactKeyboardEvent<HTMLSpanElement>) => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    if (e.key === 'Home' || e.key === 'Enter') {
      e.preventDefault()
      resetSize()
      return
    }
    if (!e.key.startsWith('Arrow')) return
    e.preventDefault()
    const step = e.shiftKey ? 40 : 10
    const min = minSize(view)
    const w = r.width + step * (Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft'))
    const h = r.height + step * (Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp'))
    setSize(Math.min(innerWidth - r.left - 7, Math.max(min.width, w)), Math.min(innerHeight - r.top - 7, Math.max(min.height, h)))
  }
  const resetSize = () => {
    setMotion(true)
    useCallWindow.setState((s) => {
      const sizes = { ...s.sizes }
      delete sizes[view]
      return { sizes }
    })
    // Keep the top-left corner where it is; place() clamps the default size onto the screen.
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    const p = place(view, viewport(), { left: r.left, top: r.top })
    setGeo(slot, { anchor: { left: p.left, top: p.top } })
  }

  const handle: HTMLAttributes<HTMLDivElement> = {
    ...pointer(false),
    onDoubleClick: (e) => {
      if (!(e.target as Element).closest('button')) toggleFit()
    },
    onKeyDown,
    onContextMenu: onMenu,
    tabIndex: 0,
    role: 'toolbar',
    'aria-label': 'Anruffenster verschieben, Pfeiltasten zum Bewegen, Eingabe für Größenwechsel',
    title: `Ziehen zum Verschieben${onDock ? ', an einen Rand zum Andocken' : ''} · Doppelklick für ${fit ? 'Fenstergröße' : 'Chatgröße'}`,
  }
  const sizeButton = (
    <button
      type="button"
      className="lm-win-btn"
      onClick={toggleFit}
      title={fit ? 'Fenstergröße wiederherstellen' : 'Auf Chatgröße vergrößern'}
      aria-label={fit ? 'Fenstergröße wiederherstellen' : 'Auf Chatgröße vergrößern'}
    >
      {fit ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
    </button>
  )

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      data-fit={fitted ? 'yes' : 'no'}
      data-motion={motion ? 'yes' : 'no'}
      className={`lm-win ${className}`}
      style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
    >
      {children({ handle, sizeButton })}
      {!fitted && (
        <span
          className="lm-win-sizer"
          role="button"
          tabIndex={0}
          title="Größe ändern · Pfeiltasten, Pos1 oder Eingabe für Standardgröße, Doppelklick setzt zurück"
          aria-label="Fenstergröße ändern, Pfeiltasten zum Anpassen, Pos1 für Standardgröße"
          onKeyDown={onSizerKey}
          onDoubleClick={resetSize}
          {...pointer(true)}
        />
      )}
    </div>
  )
}

/** The grip dots at the start of a window's title bar. */
export const Grip = () => (
  <span className="lm-win-grip" aria-hidden="true">
    <GripVertical size={15} />
  </span>
)

/**
 * Global host for my running call (desktop and tablet; phones keep the inline stage). A DM call floats
 * by default; a server voice call lives on its channel page until it is popped out as a window. Either
 * can be docked (components/DockArea) or shrunk to the bar.
 */
export function CallHost() {
  const mobile = useIsMobile()
  const v = useVoice()
  const dm = useStore((s) => (v.channelId ? s.dms[v.channelId] : undefined))
  const label = useChannelLabel(v.channelId)
  const server = !dm && label?.kind === 'voice'
  const { mini, popped } = useCallWindow(useShallow((s) => ({ mini: s.mini, popped: s.popped })))
  const docked = useDock((s) => s.call != null)
  const active = (!!dm || server) && (v.state === 'connected' || v.state === 'connecting')
  const channelId = active ? v.channelId : null

  useEffect(() => {
    if (channelId) startCallSession(channelId)
    else endCallSession()
  }, [channelId])
  // A ring accepted from its own card whose join then failed: its kept spot must not reappear later.
  useEffect(() => {
    const ring = useCallWindow.getState().ring
    if (v.state === 'error' && ring && ring.channel === v.channelId) closeRing(ring.token)
  }, [v.state, v.channelId])

  if (!channelId || mobile) return null
  if (mini) return <MiniBar channelId={channelId} />
  if (docked) return null
  // A server call stays on its page unless it was popped out (the page then shows where it went).
  if (server && !popped) return null
  return <StageWindow channelId={channelId} view={dm ? (dm.kind === 'group_dm' ? 'group' : 'direct') : 'group'} />
}

function StageWindow({ channelId, view: base }: { channelId: string; view: 'direct' | 'group' }) {
  const sharing = useStore((s) => voiceIn(s, channelId).some((x) => x.streaming))
  const view: CallView = sharing ? 'share' : base
  const lastSide = useDock((s) => s.lastCall)
  const menu = useContextMenu()
  const minimize = () => {
    launch('mini', document.querySelector('.lm-callwin'))
    useCallWindow.setState({ mini: true, fit: false })
  }
  const dock = (side: DockSide = lastSide) => {
    useCallWindow.setState({ fit: false, mini: false })
    dockCall(side)
  }
  const LastIcon = SIDE_ICONS[lastSide]
  return (
    <FloatFrame view={view} className="lm-call lm-callwin" label="Anruf" onEscape={minimize} onDock={dock} onMenu={menu.open}>
      {({ handle, sizeButton }) => (
        <>
          <VoiceStage
            channelId={channelId}
            variant="window"
            handle={handle}
            tools={
              <div className="lm-win-tools">
                <button type="button" className="lm-win-btn" onClick={minimize} title="Minimieren" aria-label="Minimieren">
                  <Minus size={16} />
                </button>
                {sizeButton}
                <button
                  type="button"
                  className="lm-win-btn"
                  onClick={() => dock()}
                  onContextMenu={menu.open}
                  title={`${SIDE_NAMES[lastSide]} andocken · Rechtsklick für alle Seiten · oder an einen Rand ziehen`}
                  aria-label={`${SIDE_NAMES[lastSide]} andocken`}
                >
                  <LastIcon size={16} />
                </button>
              </div>
            }
          />
          {menu.render((close) => (
            <>
              <DockSideItems current={null} onPick={dock} close={close} />
              <MenuSeparator />
              <MenuItem icon={<Minus size={16} />} label="Minimieren" onClick={() => (close(), minimize())} />
            </>
          ))}
        </>
      )}
    </FloatFrame>
  )
}

/** The small call bar; drag it anywhere by its grip. */
function MiniBar({ channelId }: { channelId: string }) {
  const v = useVoice()
  const me = useStore((s) => s.me?.id)
  const dm = useStore((s) => s.dms[channelId])
  const joined = useStore((s) => voiceIn(s, channelId).find((x) => x.user_id === me)?.joined_at)
  // Still ringing the other side with nobody else in: the bar says so (the top pill stays hidden).
  const ringing = useStore((s) => (s.calls[channelId]?.ringing.length ?? 0) > 0 && voiceIn(s, channelId).length <= 1)
  const pos = useCallWindow((s) => s.miniPos)
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const onResize = () => setTick((t) => t + 1)
    addEventListener('resize', onResize)
    return () => {
      removeEventListener('resize', onResize)
      if (drag.current?.moved) document.body.classList.remove('lm-moving')
    }
  }, [])

  const other = dm?.recipients[0]
  const label = useChannelLabel(channelId)
  const name = dm?.kind === 'group_dm' ? (dm.name ?? dm.recipients.map(displayName).join(', ')) : other ? displayName(other) : (label?.name ?? 'Anruf')
  const open = () => {
    launch('window', ref.current)
    useCallWindow.setState({ mini: false, popped: true })
  }
  const barMenu = useContextMenu()

  // Without a saved spot the bar sits bottom right (CSS); a saved spot is kept on screen.
  const [box, setBox] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !pos) return setBox(null)
    setBox(clampBox(pos.left, pos.top, el.offsetWidth, el.offsetHeight, viewport()))
  }, [pos, tick])

  // Arriving from the window: a glass outline flies onto the bar's real spot while the bar brightens.
  useLayoutEffect(() => {
    const el = ref.current
    const from = land('mini')
    if (!el || !from || !el.animate) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const to = pos ? { ...clampBox(pos.left, pos.top, w, h, viewport()), width: w, height: h } : el.getBoundingClientRect()
    const ghost = document.createElement('div')
    ghost.className = 'lm-win-flight'
    ghost.setAttribute('aria-hidden', 'true')
    document.body.append(ghost)
    const box = (b: Box, radius: number) => ({
      left: `${b.left}px`,
      top: `${b.top}px`,
      width: `${b.width}px`,
      height: `${b.height}px`,
      borderRadius: `${radius}px`,
    })
    const fly = ghost.animate([{ ...box(from, 30), opacity: 0.9 }, { ...box(to, 40), opacity: 0.25 }], {
      duration: 420,
      easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      fill: 'forwards',
    })
    fly.onfinish = fly.oncancel = () => ghost.remove()
    el.style.animation = 'none'
    const glow = el.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 420, easing: 'ease-out' })
    return () => {
      fly.cancel()
      glow.cancel()
    }
    // Mount only: the flight belongs to this bar's arrival.
  }, [])

  const start = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !e.isPrimary || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, left: r.left, top: r.top, w: r.width, h: r.height, moved: false, resize: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    e.preventDefault()
  }
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    const el = ref.current
    if (!d || d.id !== e.pointerId || !el) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 3) return
    if (!d.moved) {
      document.body.classList.add('lm-moving')
      el.dataset.drag = 'yes'
    }
    d.moved = true
    const p = clampBox(d.left + dx, d.top + dy, d.w, d.h, viewport())
    Object.assign(el.style, { left: `${p.left}px`, top: `${p.top}px`, right: 'auto', bottom: 'auto' })
  }
  const finish = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    document.body.classList.remove('lm-moving')
    if (ref.current) delete ref.current.dataset.drag
    const r = ref.current?.getBoundingClientRect()
    if (d.moved && r) useCallWindow.setState({ miniPos: { left: r.left, top: r.top } })
  }

  // Grip by keyboard: arrows move (Shift: further), Home back to the corner, Enter opens the call.
  const onGripKey = (e: ReactKeyboardEvent<HTMLSpanElement>) => {
    const el = ref.current
    if (!el) return
    if (e.key === 'Enter') {
      e.preventDefault()
      open()
    } else if (e.key === 'Home') {
      e.preventDefault()
      useCallWindow.setState({ miniPos: null })
    } else if (e.key.startsWith('Arrow')) {
      e.preventDefault()
      const step = e.shiftKey ? 40 : 10
      const r = el.getBoundingClientRect()
      const dx = step * (Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft'))
      const dy = step * (Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp'))
      useCallWindow.setState({ miniPos: clampBox(r.left + dx, r.top + dy, r.width, r.height, viewport()) })
    }
  }

  return (
    <div
      ref={ref}
      className="lm-callmini"
      role="region"
      aria-label="Laufender Anruf"
      onContextMenu={barMenu.open}
      style={box ? { left: box.left, top: box.top, right: 'auto', bottom: 'auto' } : undefined}
    >
      <span
        className="lm-win-grip lm-callmini-grip"
        role="button"
        tabIndex={0}
        aria-label="Leiste verschieben, Pfeiltasten bewegen, Pos1 zurück in die Ecke, Eingabe öffnet den Anruf"
        onKeyDown={onGripKey}
        title="Leiste verschieben"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
      >
        <GripVertical size={15} />
      </span>
      <button type="button" className="lm-callmini-open" onClick={open} title="Anruf öffnen">
        <Avatar name={name} src={dm?.kind === 'dm' ? other?.avatar_url : null} size={34} />
        <span className="min-w-0">
          <span className="block max-w-[160px] truncate text-[13px] font-semibold">{name}</span>
          {v.state === 'connecting' ? (
            <small className="lm-callmini-sub">Verbinde …</small>
          ) : ringing ? (
            <small className="lm-callmini-sub">Klingelt …</small>
          ) : (
            <CallTimer since={joined} plain />
          )}
        </span>
      </button>
      <button
        type="button"
        className="lm-win-btn"
        data-on={v.muted ? 'muted' : undefined}
        onClick={v.toggleMute}
        title={v.muted ? 'Stummschaltung aufheben' : 'Stummschalten'}
        aria-label={v.muted ? 'Stummschaltung aufheben' : 'Stummschalten'}
      >
        {v.muted ? <MicOff size={16} /> : <Mic size={16} />}
      </button>
      <button type="button" className="lm-callmini-hang" onClick={v.leave} title="Auflegen" aria-label="Auflegen">
        <PhoneOff size={16} />
      </button>
      {barMenu.render((close) => (
        <>
          <MenuItem icon={<PictureInPicture2 size={16} />} label="Als Fenster öffnen" onClick={() => (close(), open())} />
          <DockSideItems current={null} onPick={(side) => (useCallWindow.setState({ mini: false }), dockCall(side))} close={close} />
          <MenuSeparator />
          <MenuItem icon={<PhoneOff size={16} />} label="Auflegen" danger onClick={() => (close(), v.leave())} />
        </>
      ))}
    </div>
  )
}
