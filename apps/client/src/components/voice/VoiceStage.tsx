import {
  PanelTop,
  PictureInPicture2,
  ArrowLeftRight,
  EllipsisVertical,
  Headphones,
  HeadphoneOff,
  LoaderCircle,
  Maximize,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  PhoneCall,
  PencilLine,
  PhoneOff,
  RotateCcw,
  Users,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { HTMLAttributes, MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react'
import type { Track } from 'livekit-client'
import { createPortal } from 'react-dom'
import { useShallow } from 'zustand/react/shallow'
import { Avatar } from '../Avatar'
import { decorationOf } from '../../lib/cosmetics'
import './stage.css'
import { displayName } from '../../lib/protocol'
import { useVoiceMemberName } from '../../lib/nicknames'
import type { VoiceState } from '../../lib/protocol'
import { useStore, voiceIn } from '../../lib/store'
import {
  attachTrack,
  bridgeLabel,
  bridgedOfState,
  dismissVoiceNotice,
  getUserLevel,
  setUserLocalMute,
  setUserVolume,
  useAllMedia,
  useBridged,
  useSpeaking,
  useUserAudioPref,
  useVoice,
  useVoiceNotice,
  useVoiceReconnecting,
  useVoiceSettings,
} from '../../lib/voice'
import type { BridgedParticipant } from '../../lib/voice'
import { SoundboardButton } from './Soundboard'
import { VoiceStatusEditor, VoiceStatusLine, useVoiceStatus } from './VoiceStatus'
import { RoundButton, clamp, useChannelLabel } from './shared'
import { useTileFlight } from './tileFlight'
import { SpeakHalo, VoiceWave } from './Wave'
import { MobileBack } from '../MobileBack'
import { canShareScreen, useIsMobile } from '../../lib/mobile'
import { useCallWindow } from '../../lib/callWindow'
import { SIDE_NAMES, dockCall, undockCall, useDock } from '../../lib/dock'
import { Grip } from './CallWindow'
import { hasOpenLayer } from '../Overlay'
import { Upscaler, upscaleLayout } from '../../lib/upscale'
import { moveInScope, sortByOrder, useOrder } from '../../lib/order'
import { sorting, useReorder } from '../../lib/reorder'

/* ------------------------------------------------------------- video */

function TrackVideo({
  track,
  mirror = false,
  fit = 'cover',
  upscale = false,
  onUpscale,
}: {
  track: Track
  mirror?: boolean
  fit?: 'cover' | 'contain'
  /** Shared screens: sharpen up to the shown size (max 4K) on the GPU; reports the output height (0 = off). */
  upscale?: boolean
  onUpscale?: (height: number) => void
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [active, setActive] = useState(false)
  const report = useRef(onUpscale)
  useEffect(() => {
    report.current = onUpscale
  })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    return attachTrack(track, el)
  }, [track])
  useEffect(() => {
    const video = ref.current
    const canvas = canvasRef.current
    if (!upscale || !video || !canvas) return
    let up: Upscaler
    try {
      up = new Upscaler(canvas)
    } catch {
      return
    }
    let stopped = false
    let shownH = -1
    let frameCb = 0
    let raf = 0
    const render = () => {
      if (stopped) return
      const box = video.getBoundingClientRect()
      const l = video.readyState >= 2 ? upscaleLayout(video.videoWidth, video.videoHeight, box.width, box.height, devicePixelRatio || 1) : null
      if (l) up.draw(video, l)
      const h = l ? l.h : 0
      if (h !== shownH) {
        shownH = h
        setActive(h > 0)
        report.current?.(h)
      }
    }
    // Draw every decoded frame (fallback: every animation frame).
    const loop = () => {
      render()
      if (stopped) return
      if ('requestVideoFrameCallback' in video) frameCb = video.requestVideoFrameCallback(loop)
      else raf = requestAnimationFrame(loop)
    }
    loop()
    const ro = new ResizeObserver(render)
    ro.observe(video)
    const lost = (e: Event) => {
      e.preventDefault()
      stopped = true
      setActive(false)
      report.current?.(0)
    }
    canvas.addEventListener('webglcontextlost', lost)
    return () => {
      stopped = true
      if (frameCb) video.cancelVideoFrameCallback(frameCb)
      cancelAnimationFrame(raf)
      ro.disconnect()
      canvas.removeEventListener('webglcontextlost', lost)
      up.destroy()
      setActive(false)
      report.current?.(0)
    }
  }, [upscale, track])
  return (
    <>
      {/* Stays laid out while the canvas shows the picture, so LiveKit's adaptive stream keeps the right layer. */}
      <video
        ref={ref}
        autoPlay
        playsInline
        muted
        className={`absolute inset-0 h-full w-full ${fit === 'contain' ? 'object-contain' : 'object-cover'} ${active ? 'opacity-0' : ''}`}
        style={mirror ? { transform: 'scaleX(-1)' } : undefined}
      />
      {upscale && <canvas ref={canvasRef} className={`pointer-events-none absolute inset-0 h-full w-full ${active ? '' : 'hidden'}`} />}
    </>
  )
}

/* ------------------------------------------------------------- grid fit */

/** Picks the column count that makes 16:9 tiles as large as possible inside the container. */
function useFitGrid(ref: RefObject<HTMLDivElement | null>, count: number, gap = 12, ratio = 16 / 9) {
  const [fit, setFit] = useState({ cols: 1, w: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const calc = () => {
      const W = el.clientWidth
      const H = el.clientHeight
      if (!W || !H || count === 0) return
      let best = { cols: 1, w: 0 }
      for (let cols = 1; cols <= count; cols++) {
        const rows = Math.ceil(count / cols)
        const wByWidth = (W - gap * (cols - 1)) / cols
        const wByHeight = ((H - gap * (rows - 1)) / rows) * ratio
        const w = Math.min(wByWidth, wByHeight)
        if (w > best.w) best = { cols, w }
      }
      setFit((f) => (f.cols === best.cols && Math.abs(f.w - best.w) < 1 ? f : { cols: best.cols, w: Math.floor(best.w) }))
    }
    calc()
    const ro = new ResizeObserver(calc)
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref, count, gap, ratio])
  return fit
}

/* ------------------------------------------------------------- per-user menu */

interface MenuState {
  userId: string
  x: number
  y: number
  /** set for a Discord/Minecraft person from the voice bridge (no Lumen user behind the id) */
  bridged?: BridgedParticipant
}

function UserMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const user = useStore((s) => s.users[menu.userId])
  const pref = useUserAudioPref(menu.userId)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: menu.x, top: menu.y })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({
      left: clamp(menu.x, 8, window.innerWidth - r.width - 8),
      top: clamp(menu.y, 8, window.innerHeight - r.height - 8),
    })
  }, [menu.x, menu.y])

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('mousedown', down)
    window.addEventListener('keydown', key)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('mousedown', down)
      window.removeEventListener('keydown', key)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  const memberName = useVoiceMemberName(menu.userId, user)
  const b = menu.bridged
  const name = b?.name ?? memberName ?? 'Benutzer'
  return createPortal(
    <div
      ref={ref}
      role="menu"
      className="glass fixed z-50 w-64 rounded-card border border-line bg-elevated p-3 shadow-2xl animate-in"
      style={pos}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="mb-3 flex items-center gap-2">
        <Avatar name={name} src={b ? b.avatarUrl : user?.avatar_url} size={28} />
        <div className="min-w-0 truncate text-sm font-semibold">{name}</div>
        {b && <span className="shrink-0 rounded bg-surface-2 px-1 text-[10px] font-semibold text-faint">{bridgeLabel(b.kind)}</span>}
      </div>
      <div className="mb-1.5 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-faint">
        <span>Benutzerlautstärke</span>
        <span className={`tabular-nums ${pref.volume > 100 ? 'text-warning' : 'text-muted'}`}>{pref.volume}%</span>
      </div>
      <input
        type="range"
        min={0}
        max={200}
        step={1}
        value={pref.volume}
        onChange={(e) => setUserVolume(menu.userId, Number(e.target.value))}
        onDoubleClick={() => setUserVolume(menu.userId, 100)}
        className="w-full accent-[var(--lm-accent)]"
        aria-label={`Lautstärke von ${name}`}
      />
      <div className="mt-0.5 flex justify-between text-[10px] text-faint">
        <span>0%</span>
        <button type="button" className="hover:text-fg" onClick={() => setUserVolume(menu.userId, 100)}>
          100%
        </button>
        <span>200%</span>
      </div>
      <div className="my-2.5 h-px bg-line" />
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={pref.muted}
        onClick={() => setUserLocalMute(menu.userId, !pref.muted)}
        className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-sm hover:bg-surface-2"
      >
        <span className="flex items-center gap-2">
          {pref.muted ? <VolumeX size={16} className="text-danger" /> : <Volume2 size={16} className="text-muted" />}
          Für mich stummschalten
        </span>
        <span
          className={`grid h-4 w-4 place-items-center rounded border ${
            pref.muted ? 'border-danger bg-danger text-white' : 'border-line'
          }`}
        >
          {pref.muted && <X size={11} strokeWidth={3} />}
        </span>
      </button>
    </div>,
    document.body,
  )
}

/* ------------------------------------------------------------- tiles */

/** Tile glow colour for the Nebula stage (the design's --tone). */
const toneOf = (accent: string | null | undefined) => `color-mix(in srgb, ${accent || 'var(--lm-accent-2)'} 30%, transparent)`

function tileBg(accent: string | null | undefined) {
  const c = accent || 'var(--lm-accent)'
  return `radial-gradient(120% 120% at 50% 0%, color-mix(in srgb, ${c} 38%, transparent), color-mix(in srgb, ${c} 12%, var(--lm-elevated)))`
}

interface TileProps {
  state: VoiceState
  isMe: boolean
  live: boolean
  compact?: boolean
  focused?: boolean
  onClick?: () => void
  onMenu: (e: ReactMouseEvent, userId: string) => void
}

function UserTile({ state, isMe, live, compact, focused, onClick, onMenu }: TileProps) {
  const v = useVoice()
  const user = useStore((s) => s.users[state.user_id])
  const media = useAllMedia()[state.user_id]
  const speakingRaw = useSpeaking(state.user_id)
  const pref = useUserAudioPref(state.user_id)
  const name = useVoiceMemberName(state.user_id, user) ?? 'Unbekannt'
  const muted = isMe && live ? v.muted : state.self_mute || state.self_deaf
  const deaf = isMe && live ? v.deafened : state.self_deaf
  const speaking = live && speakingRaw && !muted
  const camera = live ? media?.camera : undefined
  const avatarSize = compact ? 44 : focused ? 112 : 80

  return (
    <div
      onClick={onClick}
      onContextMenu={(e) => !isMe && onMenu(e, state.user_id)}
      data-speak={speaking || undefined}
      className={`lm-tile group relative h-full w-full overflow-hidden rounded-card border transition-[box-shadow,border-color] duration-150 ${
        speaking ? 'border-success shadow-[0_0_0_2px_var(--lm-success),0_0_24px_-4px_var(--lm-success)]' : 'border-line'
      } ${onClick ? 'cursor-pointer' : ''}`}
      // A profile theme colours the tile like the profile card; otherwise the accent colour does.
      style={{ background: tileBg(user?.theme_primary ?? user?.accent_color), ['--lm-tone' as string]: toneOf(user?.theme_primary ?? user?.accent_color) }}
    >
      {camera ? (
        <TrackVideo track={camera} mirror={isMe} fit={focused ? 'contain' : 'cover'} />
      ) : (
        // Bottom padding keeps avatar + wave clear of the name label.
        <div className={`absolute inset-0 grid place-items-center ${compact ? '' : 'pb-8 pt-2'}`}>
          <div className="flex flex-col items-center">
            <div className={`lm-tile-av relative rounded-full transition-transform duration-300 ${speaking ? 'lm-speaking scale-105' : ''}`}>
              {live && !muted && <SpeakHalo read={() => getUserLevel(state.user_id)} />}
              <Avatar name={name} src={user?.avatar_url} size={avatarSize} decoration={user && decorationOf(user)} />
            </div>
            {live && !compact && !muted && <VoiceWave read={() => getUserLevel(state.user_id)} bars={34} className="lm-tile-wave" />}
          </div>
        </div>
      )}

      {!isMe && pref.muted && (
        <span
          title="Von dir stummgeschaltet"
          className="absolute left-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-black/55 text-danger"
        >
          <VolumeX size={15} />
        </span>
      )}

      {!isMe && (
        <button
          type="button"
          title="Optionen"
          aria-label={`Optionen für ${name}`}
          onClick={(e) => {
            e.stopPropagation()
            onMenu(e, state.user_id)
          }}
          className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-black/55 text-white opacity-0 transition-opacity hover:bg-black/75 focus:opacity-100 group-hover:opacity-100"
        >
          <EllipsisVertical size={15} />
        </button>
      )}

      <div className="lm-tile-label absolute bottom-2 left-2 flex max-w-[calc(100%-16px)] items-center gap-1.5 rounded-lg bg-black/55 px-2 py-1 text-white backdrop-blur-sm">
        {deaf ? (
          <HeadphoneOff size={13} className="shrink-0 text-danger" />
        ) : muted ? (
          <MicOff size={13} className="shrink-0 text-danger" />
        ) : null}
        <span className={`truncate font-medium ${compact ? 'text-[11px]' : 'text-xs'}`}>
          {name}
          {isMe && <span className="text-white/60"> (du)</span>}
        </span>
        {state.streaming && !compact && (
          <span className="ml-0.5 rounded bg-danger px-1 text-[9px] font-bold uppercase leading-4 tracking-wide">Live</span>
        )}
      </div>
    </div>
  )
}

function ScreenTile({
  userId,
  track,
  isMe,
  focused,
  compact,
  onClick,
}: {
  userId: string
  track: Track
  isMe: boolean
  focused?: boolean
  compact?: boolean
  onClick: () => void
}) {
  const user = useStore((s) => s.users[userId])
  const ref = useRef<HTMLDivElement>(null)
  const [nativeFs, setNativeFs] = useState(false)
  // Fills the window instead where real fullscreen is refused (iPhone Safari, embedded browsers).
  const [windowFs, setWindowFs] = useState(false)
  const fs = nativeFs || windowFs
  const upscale = useVoiceSettings((s) => s.upscaleScreens)
  const [upscaled, setUpscaled] = useState(0)
  useEffect(() => {
    const on = () => setNativeFs(document.fullscreenElement === ref.current)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  useEffect(() => {
    if (!windowFs) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setWindowFs(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [windowFs])
  const toggleFs = () => {
    if (windowFs) return setWindowFs(false)
    // Another tile in full screen: this one takes over instead of just closing that one.
    if (document.fullscreenElement && document.fullscreenElement === ref.current) return void document.exitFullscreen()
    const el = ref.current
    if (!el?.requestFullscreen) return setWindowFs(true)
    el.requestFullscreen().catch(() => setWindowFs(true))
  }
  const name = useVoiceMemberName(userId, user) ?? 'Unbekannt'
  const tile = (
    <div
      ref={ref}
      onClick={onClick}
      onDoubleClick={toggleFs}
      role="button"
      tabIndex={windowFs ? -1 : 0}
      aria-pressed={!!focused}
      aria-label={`${isMe ? 'Dein Bildschirm' : `Bildschirm von ${name}`}, ${focused ? 'zurück zu den Kacheln' : 'groß anzeigen'}`}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
        e.preventDefault()
        onClick()
      }}
      className={`lm-tile lm-scene group cursor-pointer overflow-hidden bg-black ${
        windowFs ? 'lm-winfs fixed inset-0 z-[100]' : 'relative h-full w-full rounded-card border border-line'
      }`}
    >
      <TrackVideo track={track} fit="contain" upscale={upscale && !isMe} onUpscale={setUpscaled} />
      <div className="lm-tile-label absolute bottom-2 left-2 flex max-w-[calc(100%-16px)] items-center gap-1.5 rounded-lg bg-black/60 px-2 py-1 text-white backdrop-blur-sm">
        <span className="rounded bg-danger px-1 text-[9px] font-bold uppercase leading-4 tracking-wide">Live</span>
        {upscaled > 0 && (
          <span
            title={`Auf deinem Gerät scharf hochgerechnet auf ${upscaled}p`}
            className="rounded bg-accent px-1 text-[9px] font-bold uppercase leading-4 tracking-wide text-on-accent"
          >
            {upscaled >= 2000 ? '4K' : `${upscaled}p`} ↑
          </span>
        )}
        <span className={`truncate font-medium ${compact ? 'text-[11px]' : 'text-xs'}`}>
          {isMe ? 'Dein Bildschirm' : `Bildschirm von ${name}`}
        </span>
      </div>
      {!compact && (
        <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          {focused && (
            <button
              type="button"
              title="Fokus beenden"
              onClick={(e) => {
                e.stopPropagation()
                onClick()
              }}
              className="grid h-8 w-8 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80"
            >
              <Minimize2 size={15} />
            </button>
          )}
          <button
            type="button"
            title={fs ? 'Vollbild verlassen' : 'Vollbild'}
            onClick={(e) => {
              e.stopPropagation()
              toggleFs()
            }}
            className="grid h-8 w-8 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80"
          >
            {fs ? <Minimize2 size={15} /> : <Maximize size={15} />}
          </button>
        </div>
      )}
    </div>
  )
  // Ancestors carry transforms, which would trap position: fixed — so the window-filling view goes to <body>.
  return windowFs ? createPortal(tile, document.body) : tile
}

/* ------------------------------------------------------------- stage */

const NO_BRIDGED: BridgedParticipant[] = []

type Tile =
  | { key: string; kind: 'user'; state: VoiceState }
  | { key: string; kind: 'screen'; userId: string; track: Track }
  | { key: string; kind: 'ring'; userId: string }
  | { key: string; kind: 'bridge'; p: BridgedParticipant }

/** A Discord/Minecraft person carried in by the voice bridge: name + origin tag; the menu sets their volume
 * or mutes them for me (they talk on an own LiveKit track with this identity, so only while I'm in the room). */
function BridgeTile({ p, live, compact, onMenu }: { p: BridgedParticipant; live: boolean; compact?: boolean; onMenu: (e: ReactMouseEvent, p: BridgedParticipant) => void }) {
  const muted = useUserAudioPref(p.identity).muted
  const speaking = useSpeaking(p.identity) && live && !muted
  const avatarSize = compact ? 44 : 80
  return (
    <div
      onContextMenu={(e) => onMenu(e, p)}
      data-speak={speaking || undefined}
      className={`lm-tile group relative h-full w-full overflow-hidden rounded-card border transition-[box-shadow,border-color] duration-150 ${
        speaking ? 'border-success shadow-[0_0_0_2px_var(--lm-success),0_0_24px_-4px_var(--lm-success)]' : 'border-line'
      } bg-elevated`}
    >
      <div className={`absolute inset-0 grid place-items-center ${compact ? '' : 'pb-8 pt-2'}`}>
        <div className="flex flex-col items-center">
          <div className={`lm-tile-av relative rounded-full transition-transform duration-300 ${speaking ? 'lm-speaking scale-105' : ''}`}>
            {live && !muted && <SpeakHalo read={() => getUserLevel(p.identity)} />}
            <Avatar name={p.name} src={p.avatarUrl} size={avatarSize} />
          </div>
          {live && !compact && <VoiceWave read={() => getUserLevel(p.identity)} bars={34} className="lm-tile-wave" />}
        </div>
      </div>
      {muted && (
        <span title="Von dir stummgeschaltet" className="absolute left-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-black/55 text-danger">
          <VolumeX size={15} />
        </span>
      )}
      <button
        type="button"
        title="Optionen"
        aria-label={`Optionen für ${p.name}`}
        onClick={(e) => {
          e.stopPropagation()
          onMenu(e, p)
        }}
        className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-black/55 text-white opacity-0 transition-opacity hover:bg-black/75 focus:opacity-100 group-hover:opacity-100"
      >
        <EllipsisVertical size={15} />
      </button>
      <div className="lm-tile-label absolute bottom-2 left-2 flex max-w-[calc(100%-16px)] items-center gap-1.5 rounded-lg bg-black/55 px-2 py-1 text-white backdrop-blur-sm">
        <span className={`truncate font-medium ${compact ? 'text-[11px]' : 'text-xs'}`}>{p.name}</span>
        <span className="shrink-0 rounded bg-white/15 px-1 text-[9px] font-semibold uppercase leading-4 tracking-wide">{bridgeLabel(p.kind)}</span>
      </div>
    </div>
  )
}

/** Someone who is being called but hasn't picked up yet: their avatar, breathing. */
function RingTile({ userId }: { userId: string }) {
  const user = useStore((s) => s.users[userId])
  const name = user ? displayName(user) : 'Unbekannt'
  return (
    <div
      className="lm-tile lm-ringtile relative h-full w-full overflow-hidden rounded-card border border-line"
      style={{ background: tileBg(user?.accent_color), ['--lm-tone' as string]: toneOf(user?.accent_color) }}
    >
      <div className="absolute inset-0 grid place-items-center">
        <div className="lm-tile-av rounded-full opacity-60">
          <Avatar name={name} src={user?.avatar_url} size={72} />
        </div>
      </div>
      <div className="lm-tile-label absolute bottom-2 left-2 flex max-w-[calc(100%-16px)] items-center gap-1.5 rounded-lg bg-black/55 px-2 py-1 text-xs text-white backdrop-blur-sm">
        <PhoneCall size={12} className="shrink-0 animate-pulse text-accent" />
        <span className="truncate font-medium">{name}</span>
        <span className="text-white/60">klingelt…</span>
      </div>
    </div>
  )
}

/** The call area on top of a DM while a call runs there (Discord-style). */
export function DmCall({ channelId }: { channelId: string }) {
  const active = useStore((s) => !!s.calls[channelId] || voiceIn(s, channelId).length > 0)
  const mobile = useIsMobile()
  const v = useVoice()
  const mine = v.channelId === channelId && (v.state === 'connected' || v.state === 'connecting')
  if (!active) return null
  // One stage only: on desktop my running call lives in the window, the bar or a dock zone (DockArea).
  if (mine && !mobile) return null
  return <VoiceStage channelId={channelId} embedded />
}

/** A voice channel's page while my call there is docked or popped out: says where it went. */
function ElsewhereStage({ channelId, where }: { channelId: string; where: 'dock' | 'window' }) {
  const label = useChannelLabel(channelId)
  const back = () => {
    undockCall()
    useCallWindow.setState({ popped: false, mini: false })
  }
  return (
    <div className="lm-stage relative grid min-h-0 min-w-0 flex-1 place-items-center bg-black/20 p-6 text-center">
      <div className="max-w-sm">
        <Volume2 size={28} className="mx-auto mb-3 text-muted" />
        <div className="font-display text-xl font-bold">{label?.name ?? 'Sprachkanal'}</div>
        <p className="mt-2 text-sm text-muted">{where === 'dock' ? 'Der Sprachkanal ist gerade angedockt.' : 'Der Sprachkanal ist gerade als Fenster offen.'}</p>
        <button type="button" onClick={back} className="mt-4 rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:brightness-110">
          Hierher zurückholen
        </button>
      </div>
    </div>
  )
}

type StageProps = Parameters<typeof StageBody>[0]

/** Main view of a voice channel or DM call. */
export function VoiceStage(props: StageProps) {
  const v = useVoice()
  const mobile = useIsMobile()
  const page = !props.embedded && !props.variant && !props.docked
  const mine = v.channelId === props.channelId && (v.state === 'connected' || v.state === 'connecting')
  const docked = useDock((s) => s.call != null)
  const popped = useCallWindow((s) => s.popped && !s.mini)
  const lastSide = useDock((s) => s.lastCall)
  if (page && mine && !mobile && (docked || popped)) return <ElsewhereStage channelId={props.channelId} where={docked ? 'dock' : 'window'} />
  if (page && mine && !mobile) {
    // My server call on its own page: take it along as a window or dock it, then go anywhere.
    const tools = (
      <>
        {props.tools}
        <button type="button" className="lm-win-btn" onClick={() => dockCall(lastSide)} title={`${SIDE_NAMES[lastSide]} andocken (bleibt sichtbar, egal wo du bist)`} aria-label={`${SIDE_NAMES[lastSide]} andocken`}>
          <PanelTop size={16} />
        </button>
        <button type="button" className="lm-win-btn" onClick={() => useCallWindow.setState({ popped: true, mini: false })} title="Als Fenster lösen" aria-label="Als Fenster lösen">
          <PictureInPicture2 size={16} />
        </button>
      </>
    )
    return <StageBody {...props} tools={tools} />
  }
  return <StageBody {...props} />
}

function StageBody({
  channelId,
  embedded = false,
  variant,
  handle,
  tools,
  docked = false,
}: {
  channelId: string
  embedded?: boolean
  /** "window": fills the floating call window (CallWindow.tsx). */
  variant?: 'window'
  /** Drag props for the header when the stage sits in a window. */
  handle?: HTMLAttributes<HTMLDivElement>
  /** Extra buttons at the right of the header. */
  tools?: ReactNode
  /** Fills a dock zone (components/DockArea). */
  docked?: boolean
}) {
  const win = variant === 'window'
  const compact = embedded || win || docked
  const v = useVoice()
  const reconnecting = useVoiceReconnecting()
  const notice = useVoiceNotice()
  const states = useStore(useShallow((s) => voiceIn(s, channelId)))
  const me = useStore((s) => s.me?.id)
  const media = useAllMedia()
  const label = useChannelLabel(channelId)
  const here = v.channelId === channelId
  const live = here && v.state === 'connected'
  const bridgedAll = useBridged()
  const bridged = live ? bridgedAll : NO_BRIDGED
  const [focus, setFocus] = useState<string | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const ringing = useStore(useShallow((s) => s.calls[channelId]?.ringing ?? []))
  const voiceStatus = useVoiceStatus(channelId)
  const [editingStatus, setEditingStatus] = useState(false)
  const statusHere = !compact && label?.kind === 'voice'

  const tiles: Tile[] = []
  for (const s of states) {
    const screen = live ? media[s.user_id]?.screen : undefined
    if (screen) tiles.push({ key: `${s.user_id}:screen`, kind: 'screen', userId: s.user_id, track: screen })
  }
  for (const s of states) {
    const b = bridgedOfState(s)
    tiles.push(b ? { key: s.user_id, kind: 'bridge', p: b } : { key: s.user_id, kind: 'user', state: s })
  }
  for (const id of ringing) if (!states.some((s) => s.user_id === id)) tiles.push({ key: `${id}:ring`, kind: 'ring', userId: id })
  // Talking bridged people the gateway doesn't list (hub without membership reports): once, from LiveKit.
  const extraBridged = bridged.filter((p) => !states.some((s) => s.user_id === p.identity))
  for (const p of extraBridged) tiles.push({ key: p.identity, kind: 'bridge', p })

  const focused = focus ? tiles.find((t) => t.key === focus) : undefined
  // A focused share that ended stays forgotten: when it comes back later the grid stays a grid.
  const focusGone = !!focus && !focused
  useEffect(() => {
    if (focusGone) setFocus(null)
  }, [focusGone])
  const rest = focused ? tiles.filter((t) => t !== focused) : tiles
  // Own tile order (this device), drag or Alt+Shift+arrows. Applied as CSS order, so a moved tile's video
  // never re-attaches; new people join where they would anyway.
  const tileScope = `tiles:${channelId}`
  const tileOrder = useOrder((s) => s.lists[tileScope])
  const tileIds = sortByOrder(tiles, (t) => t.key, tileOrder).map((t) => t.key)
  const rank = (key: string) => tileIds.indexOf(key)
  const tileSort = useReorder({
    group: `${tileScope}:${win ? 'window' : embedded ? 'dm' : 'stage'}`,
    axis: 'grid',
    ids: focused ? tileIds.filter((k) => k !== focused.key) : tileIds,
    onMove: (id, target) => moveInScope(tileScope, tileIds, id, target),
  })

  // Escape first returns from the single view to the tiles (before the window minimizes or the stage
  // closes); a window-filling screen handles its own Escape first.
  useEffect(() => {
    if (!focused) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || hasOpenLayer() || sorting() || document.querySelector('.lm-winfs')) return
      const t = e.target as HTMLElement | null
      if (t?.closest('input, textarea, [contenteditable="true"]')) return
      e.preventDefault()
      setFocus(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [focused])
  // DM calls sit in a short strip: taller tiles leave room for avatar, voice wave and name.
  const ratio = compact ? 4 / 3 : 16 / 9
  const fit = useFitGrid(gridRef, focused ? 0 : tiles.length, 12, ratio)
  const stageRef = useRef<HTMLDivElement>(null)
  useTileFlight(stageRef, `${focused?.key ?? ''}|${tileIds.join(',')}|${fit.cols}x${Math.round(fit.w)}`)

  const openMenu = (e: ReactMouseEvent, userId: string) => {
    e.preventDefault()
    setMenu({ userId, x: e.clientX, y: e.clientY })
  }
  const openBridgeMenu = (e: ReactMouseEvent, p: BridgedParticipant) => {
    e.preventDefault()
    setMenu({ userId: p.identity, x: e.clientX, y: e.clientY, bridged: p })
  }

  const renderTile = (t: Tile, opts: { compact?: boolean; focused?: boolean }) =>
    t.kind === 'ring' ? (
      <RingTile userId={t.userId} />
    ) : t.kind === 'bridge' ? (
      <BridgeTile p={t.p} live={live} compact={opts.compact} onMenu={openBridgeMenu} />
    ) : t.kind === 'screen' ? (
      <ScreenTile
        userId={t.userId}
        track={t.track}
        isMe={t.userId === me}
        focused={opts.focused}
        compact={opts.compact}
        onClick={() => setFocus((f) => (f === t.key ? null : t.key))}
      />
    ) : (
      <UserTile
        state={t.state}
        isMe={t.state.user_id === me}
        live={live}
        compact={opts.compact}
        focused={opts.focused}
        onMenu={openMenu}
        onClick={live && media[t.state.user_id]?.camera ? () => setFocus((f) => (f === t.key ? null : t.key)) : undefined}
      />
    )

  return (
    <div
      className={`lm-stage relative flex min-w-0 flex-col bg-black/20 ${
        win
          ? 'lm-stage-win h-full min-h-0'
          : docked
            ? 'lm-stage-docked min-h-0 flex-1'
            : embedded
            ? 'lm-dmcall h-[clamp(250px,42vh,460px)] shrink-0 border-b border-line'
            : 'min-h-0 flex-1'
      }`}
    >
      {/* header */}
      <div {...handle} className={`lm-stage-top flex h-12 shrink-0 items-center gap-2 ${win ? 'lm-win-handle px-2' : docked ? 'lm-dock-handle px-2' : 'px-4'}`}>
        {(win || docked) && <Grip />}
        {!compact && <MobileBack />}
        {compact ? (
          <PhoneCall size={17} className="text-success" />
        ) : (
          <Volume2 size={18} className="text-muted" />
        )}
        <span className="lm-stage-title truncate font-semibold">{compact && label?.kind !== 'voice' ? 'Anruf' : (label?.name ?? 'Sprachkanal')}</span>
        {statusHere &&
          (editingStatus && here ? (
            <VoiceStatusEditor channelId={channelId} current={voiceStatus} onDone={() => setEditingStatus(false)} className="w-64 max-w-[45%]" />
          ) : (
            <>
              <VoiceStatusLine status={voiceStatus} className="min-w-0 max-w-[40%] text-sm" />
              {here && (
                <button
                  type="button"
                  title="Status setzen"
                  aria-label="Status setzen"
                  onClick={() => setEditingStatus(true)}
                  className="shrink-0 rounded p-1 text-faint transition-colors hover:bg-surface-2 hover:text-fg"
                >
                  <PencilLine size={14} />
                </button>
              )}
            </>
          ))}
        {states.length + extraBridged.length > 0 && (
          <span className="flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted">
            <Users size={12} /> {states.length + extraBridged.length}
          </span>
        )}
        {live && <CallTimer since={states.find((s) => s.user_id === me)?.joined_at} />}
        {here && reconnecting && (
          <span className="ml-auto flex items-center gap-1.5 text-xs text-warning">
            <LoaderCircle size={13} className="animate-spin" /> Verbindung wird wiederhergestellt…
          </span>
        )}
        {tools && <div className={`flex shrink-0 items-center gap-1 ${here && reconnecting ? '' : 'ml-auto'}`}>{tools}</div>}
      </div>

      {notice && here && (
        <div className="absolute left-1/2 top-14 z-10 flex max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-full border border-warning/30 bg-elevated px-4 py-2 text-sm shadow-xl glass animate-in">
          <span>{notice}</span>
          <button type="button" onClick={dismissVoiceNotice} className="text-muted hover:text-fg" aria-label="Schließen">
            <X size={14} />
          </button>
        </div>
      )}

      {/* stage */}
      <div ref={stageRef} className="flex min-h-0 flex-1 flex-col px-4 pb-2">
        {tiles.length === 0 ? (
          <div className="grid flex-1 place-items-center">
            <div className="flex flex-col items-center text-center animate-in">
              <div className="relative mb-5 animate-float">
                <div className="absolute inset-0 rounded-[28px] bg-accent opacity-30 blur-2xl" />
                <div className="relative grid h-24 w-24 place-items-center rounded-[28px] border border-accent/30 bg-accent-soft text-accent shadow-glow">
                  <Volume2 size={42} />
                </div>
              </div>
              <div className="font-display text-2xl font-bold">{label?.name ?? 'Sprachkanal'}</div>
              <div className="mt-1.5 max-w-xs text-sm text-muted">
                {v.state === 'connecting' && here ? 'Verbinde…' : 'Hier ist gerade niemand. Komm rein – die anderen sehen sofort, dass du da bist.'}
              </div>
              <span className="lm-wave mt-5 text-accent/60" aria-hidden>
                <span />
                <span />
                <span />
                <span />
                <span />
              </span>
            </div>
          </div>
        ) : focused ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div key={focused.key} data-tile={focused.key} className="lm-focus-in relative min-h-0 flex-1">
              {renderTile(focused, { focused: true })}
            </div>
            {rest.length > 0 && (
              <div className="flex h-28 shrink-0 justify-center gap-3 overflow-x-auto pb-1">
                {rest.map((t) => (
                  <div key={t.key} data-tile={t.key} {...tileSort.item(t.key)} tabIndex={0} className="aspect-video h-full shrink-0 rounded-card outline-none focus-visible:ring-2 focus-visible:ring-accent" style={{ order: rank(t.key) }}>
                    {renderTile(t, { compact: true })}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div ref={gridRef} className="lm-stagegrid flex min-h-0 flex-1 items-center justify-center">
            <div
              className="grid gap-3"
              style={{ gridTemplateColumns: `repeat(${fit.cols}, ${fit.w || 320}px)`, justifyContent: 'center' }}
            >
              {tiles.map((t) => (
                <div key={t.key} data-tile={t.key} {...tileSort.item(t.key)} tabIndex={0} className="animate-in rounded-card outline-none focus-visible:ring-2 focus-visible:ring-accent" style={{ aspectRatio: ratio, order: rank(t.key) }}>
                  {renderTile(t, {})}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* error for this channel */}
      {here && v.state === 'error' && (
        <div className="mx-auto mb-2 flex items-center gap-2 rounded-full border border-danger/30 bg-danger/10 px-4 py-1.5 text-sm text-danger animate-in">
          {v.error}
        </div>
      )}

      {/* control bar */}
      <div className={`flex shrink-0 justify-center px-4 pt-2 ${win ? 'pb-3' : 'pb-5'}`}>
      <div className="lm-callbar glass flex items-center gap-3 rounded-full border border-line bg-elevated/80 p-2 shadow-card">
        <RoundButton onClick={v.toggleMute} danger={v.muted} title={v.muted ? 'Stummschaltung aufheben' : 'Stummschalten'}>
          {v.muted ? <MicOff size={20} /> : <Mic size={20} />}
        </RoundButton>
        {live && (
          <>
            <RoundButton onClick={v.toggleVideo} active={v.video} title={v.video ? 'Kamera ausschalten' : 'Kamera einschalten'}>
              {v.video ? <Video size={20} /> : <VideoOff size={20} />}
            </RoundButton>
            {canShareScreen() && (
              <RoundButton
                onClick={v.toggleScreen}
                active={v.streaming}
                title={v.streaming ? 'Übertragung beenden' : 'Bildschirm teilen'}
              >
                {v.streaming ? <MonitorOff size={20} /> : <MonitorUp size={20} />}
              </RoundButton>
            )}
            {v.streaming && (
              <RoundButton onClick={v.changeScreen} title="Stream ändern (Quelle oder Qualität)">
                <ArrowLeftRight size={20} />
              </RoundButton>
            )}
          </>
        )}
        {here && <SoundboardButton variant="round" />}
        <RoundButton
          onClick={v.toggleDeafen}
          danger={v.deafened}
          title={v.deafened ? 'Ton wieder einschalten' : 'Ton ausschalten'}
        >
          {v.deafened ? <HeadphoneOff size={20} /> : <Headphones size={20} />}
        </RoundButton>
        {here && (v.state === 'connected' || v.state === 'connecting') ? (
          <span className="lm-hang contents">
            <RoundButton onClick={v.leave} danger title="Verbindung trennen">
              <PhoneOff size={20} />
            </RoundButton>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => void v.join(channelId)}
            disabled={here && v.state === 'connecting'}
            className="lm-join flex h-12 items-center gap-2 rounded-full bg-success px-6 font-semibold text-white shadow-[0_0_24px_-6px_var(--lm-success)] transition-all hover:brightness-110 active:scale-95 disabled:opacity-60"
          >
            {here && v.state === 'error' ? <RotateCcw size={18} /> : <PhoneCall size={18} />}
            {here && v.state === 'error' ? 'Erneut versuchen' : v.channelId && v.state === 'connected' ? 'Hierher wechseln' : 'Beitreten'}
          </button>
        )}
      </div>
      </div>

      {menu && <UserMenu menu={menu} onClose={() => setMenu(null)} />}
    </div>
  )
}

/** "12:34" since joining, ticking every second. */
export function CallTimer({ since, plain = false }: { since?: number; plain?: boolean }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  if (!since) return null
  const sec = Math.max(0, Math.floor((now - since) / 1000))
  const h = Math.floor(sec / 3600)
  const mm = String(Math.floor((sec % 3600) / 60)).padStart(h ? 2 : 1, '0')
  const ss = String(sec % 60).padStart(2, '0')
  if (plain) return <small className="lm-callmini-sub tabular-nums">{h ? `${h}:` : ''}{mm}:{ss}</small>
  return (
    <span className="flex items-center gap-1.5 rounded-full bg-success/15 px-2 py-0.5 text-xs font-semibold text-success tabular-nums" title="Seit du im Kanal bist">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-success" />
      {h ? `${h}:` : ''}
      {mm}:{ss}
    </span>
  )
}
