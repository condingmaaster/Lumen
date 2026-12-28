// Nebula Float: the call as a non-modal window over the chat. One host shows the active DM call as a
// free window, fitted to the chat column, docked above its DM, or as a small bar. Media stays in
// lib/voice.ts; switching only changes which surface renders the stage.

import { GripVertical, Maximize2, Mic, MicOff, Minimize2, Minus, PanelTop, PhoneOff } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { HTMLAttributes, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Avatar } from '../Avatar'
import { hasOpenLayer } from '../Overlay'
import {
  type CallView,
  type Rect,
  clampBox,
  detach,
  endCallSession,
  fittedRect,
  freeRect,
  minSize,
  startCallSession,
  useCallWindow,
  viewport,
} from '../../lib/callWindow'
import { useIsMobile } from '../../lib/mobile'
import { displayName } from '../../lib/protocol'
import { useStore, voiceIn } from '../../lib/store'
import { useUi } from '../../lib/ui'
import { useVoice } from '../../lib/voice'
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
export function FloatFrame({
  view,
  className = '',
  label,
  onEscape,
  children,
}: {
  view: CallView
  className?: string
  label: string
  /** Escape when the window isn't fitted (fitted windows go back to their free size first). */
  onEscape?: () => void
  children: (h: WindowHandle) => ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const { fit, anchor, size } = useCallWindow(useShallow((s) => ({ fit: s.fit, anchor: s.anchor, size: s.sizes[view] })))
  const [, setTick] = useState(0)
  const rerender = () => setTick((t) => t + 1)
  const [motion, setMotion] = useState(false)

  // Layout is read after render: the fitted rect follows the chat column while fitted.
  const fitted = fit ? fittedRect() : null
  const rect: Rect = fitted ?? freeRect(view)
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
    const col = document.querySelector('[data-lm-center]')
    if (!col || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(rerender)
    ro.observe(col)
    return () => ro.disconnect()
  }, [fit])

  const toggleFit = () => {
    setMotion(true)
    useCallWindow.setState((s) => ({ fit: !s.fit }))
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isTyping(e.target) || hasOpenLayer()) return
      if (useCallWindow.getState().fit) {
        e.preventDefault()
        toggleFit()
      } else if (onEscape) {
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
      document.body.classList.add('lm-moving')
      if (useCallWindow.getState().fit && !d.resize) {
        // Pull loose: free size, same grip point under the pointer.
        const s = useCallWindow.getState()
        const free = detach(view, viewport(), { ...s.sizes[view], ...s.anchor }, { left: d.left, top: d.top, width: d.w, height: d.h }, d.x)
        Object.assign(d, { left: free.left, top: free.top, w: free.width, h: free.height })
        useCallWindow.setState({ fit: false, anchor: { left: free.left, top: free.top } })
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
    }
  }

  function finish(e?: ReactPointerEvent<HTMLElement>) {
    const d = drag.current
    if (!d || (e && e.pointerId !== d.id)) return
    drag.current = null
    document.body.classList.remove('lm-moving')
    const el = ref.current
    if (!d.moved || !el) return
    const r = el.getBoundingClientRect()
    useCallWindow.setState((s) =>
      d.resize
        ? { sizes: { ...s.sizes, [view]: { width: r.width, height: r.height } }, anchor: { left: r.left, top: r.top } }
        : { anchor: { left: r.left, top: r.top } },
    )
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
    const free = useCallWindow.getState().fit ? freeRect(view) : { left: r.left, top: r.top, width: r.width, height: r.height }
    useCallWindow.setState({ fit: false, anchor: clampBox(free.left + dx, free.top + dy, free.width, free.height, viewport()) })
  }

  const handle: HTMLAttributes<HTMLDivElement> = {
    ...pointer(false),
    onDoubleClick: (e) => {
      if (!(e.target as Element).closest('button')) toggleFit()
    },
    onKeyDown,
    tabIndex: 0,
    role: 'toolbar',
    'aria-label': 'Anruffenster verschieben, Pfeiltasten zum Bewegen, Eingabe für Größenwechsel',
    title: `Ziehen zum Verschieben · Doppelklick für ${fit ? 'Fenstergröße' : 'Chatgröße'}`,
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
      {!fitted && <span className="lm-win-sizer" title="Größe ändern" aria-hidden="true" {...pointer(true)} />}
    </div>
  )
}

/** The grip dots at the start of a window's title bar. */
export const Grip = () => (
  <span className="lm-win-grip" aria-hidden="true">
    <GripVertical size={15} />
  </span>
)

/** Global host for the active DM call (desktop and tablet; phones keep the inline stage). */
export function CallHost() {
  const mobile = useIsMobile()
  const v = useVoice()
  const dm = useStore((s) => (v.channelId ? s.dms[v.channelId] : undefined))
  const viewing = useUi((s) => !!dm && s.view.kind === 'home' && s.view.dmId === dm.id)
  const { mini, docked } = useCallWindow(useShallow((s) => ({ mini: s.mini, docked: s.docked })))
  const active = !!dm && (v.state === 'connected' || v.state === 'connecting')

  useEffect(() => {
    if (active && dm) startCallSession(dm.id)
    else if (!active) endCallSession()
  }, [active, dm])

  if (!active || !dm || mobile) return null
  if (mini || (docked && !viewing)) return <MiniBar channelId={dm.id} />
  if (docked) return null
  return <StageWindow channelId={dm.id} group={dm.kind === 'group_dm'} />
}

function StageWindow({ channelId, group }: { channelId: string; group: boolean }) {
  const sharing = useStore((s) => voiceIn(s, channelId).some((x) => x.streaming))
  const view: CallView = sharing ? 'share' : group ? 'group' : 'direct'
  const minimize = () => useCallWindow.setState({ mini: true, fit: false })
  const dock = () => {
    useCallWindow.setState({ docked: true, fit: false, mini: false })
    useUi.getState().openHome(channelId)
  }
  return (
    <FloatFrame view={view} className="lm-call lm-callwin" label="Anruf" onEscape={minimize}>
      {({ handle, sizeButton }) => (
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
              <button type="button" className="lm-win-btn" onClick={dock} title="Über dem Chat andocken" aria-label="Über dem Chat andocken">
                <PanelTop size={16} />
              </button>
            </div>
          }
        />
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
  const name = dm?.kind === 'group_dm' ? (dm.name ?? dm.recipients.map(displayName).join(', ')) : other ? displayName(other) : 'Anruf'
  const open = () => useCallWindow.setState({ mini: false, docked: false })

  // Without a saved spot the bar sits bottom right (CSS); a saved spot is kept on screen.
  const [box, setBox] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !pos) return setBox(null)
    setBox(clampBox(pos.left, pos.top, el.offsetWidth, el.offsetHeight, viewport()))
  }, [pos, tick])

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
    if (!d.moved) document.body.classList.add('lm-moving')
    d.moved = true
    const p = clampBox(d.left + dx, d.top + dy, d.w, d.h, viewport())
    Object.assign(el.style, { left: `${p.left}px`, top: `${p.top}px`, right: 'auto', bottom: 'auto' })
  }
  const finish = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    document.body.classList.remove('lm-moving')
    const r = ref.current?.getBoundingClientRect()
    if (d.moved && r) useCallWindow.setState({ miniPos: { left: r.left, top: r.top } })
  }

  return (
    <div
      ref={ref}
      className="lm-callmini"
      role="region"
      aria-label="Laufender Anruf"
      style={box ? { left: box.left, top: box.top, right: 'auto', bottom: 'auto' } : undefined}
    >
      <span
        className="lm-win-grip lm-callmini-grip"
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
          {v.state === 'connecting' ? <small className="lm-callmini-sub">Verbinde …</small> : <CallTimer since={joined} plain />}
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
    </div>
  )
}
