// Desktop-app screen sharing: own source picker (components/voice/ScreenPicker.tsx) backed by
// Electron's desktopCapturer (apps/desktop/main.cjs), plus the "Alle Bildschirme" canvas composite.
// livekit-client stays `import type` only — voice.ts passes the loaded module in.

import { create } from 'zustand'
import type { LocalTrackPublication, Room } from 'livekit-client'
import { load, save } from './storage'

type LiveKit = typeof import('livekit-client')

/* ------------------------------------------------------------------ bridge */

export interface ScreenSource {
  id: string
  name: string
  /** desktopCapturer display id (screens only; may not match screen.getAllDisplays() on X11) */
  display_id: string
  kind: 'screen' | 'window'
  /** JPEG data URL */
  thumbnail: string | null
  /** PNG data URL (windows only) */
  appIcon: string | null
}

export interface DisplayInfo {
  id: string
  bounds: { x: number; y: number; width: number; height: number }
  scaleFactor: number
}

interface ScreenBridge {
  platform: string
  getScreenSources: (opts?: { width?: number; height?: number }) => Promise<ScreenSource[]>
  getDisplays?: () => Promise<DisplayInfo[]>
  selectScreenSource: (id: string | null, opts?: { audio?: boolean }) => Promise<void>
}

/** The desktop bridge, if this is the desktop app and the custom picker is supported (not Wayland). */
export function screenBridge(): ScreenBridge | null {
  const b = (window as unknown as { lumenDesktop?: Partial<ScreenBridge> }).lumenDesktop
  return b?.getScreenSources && b.selectScreenSource ? (b as ScreenBridge) : null
}

/** System-audio loopback is only available on Windows. */
export const canShareAudio = () => screenBridge()?.platform === 'win32'

/* ----------------------------------------------------------------- quality */

export type ScreenQuality = '720p30' | '1080p60' | '1440p60' | '4k-up' | 'source'

export interface QualityPreset {
  label: string
  hint: string
  /** 0 = native */
  width: number
  height: number
  fps: number
  bitrate: number
}

export const QUALITIES: Record<ScreenQuality, QualityPreset> = {
  '720p30': { label: '720p', hint: '30 FPS', width: 1280, height: 720, fps: 30, bitrate: 2_500_000 },
  '1080p60': { label: '1080p', hint: '60 FPS', width: 1920, height: 1080, fps: 60, bitrate: 6_000_000 },
  '1440p60': { label: '1440p', hint: '60 FPS', width: 2560, height: 1440, fps: 60, bitrate: 10_000_000 },
  // Sent as sharp 1440p; viewers upscale it on their GPU to 4K (lib/upscale.ts) — no 4K bandwidth needed.
  '4k-up': { label: '4K ↑', hint: 'hochgerechnet', width: 2560, height: 1440, fps: 60, bitrate: 12_000_000 },
  source: { label: 'Quelle', hint: 'nativ', width: 0, height: 0, fps: 60, bitrate: 14_000_000 },
}

export const ALL_SCREENS = 'all'

export interface ScreenSelection {
  /** desktopCapturer source id, or ALL_SCREENS */
  sourceId: string
  quality: ScreenQuality
  audio: boolean
}

const PREFS_KEY = 'lumen.screen.prefs'
export const loadScreenPrefs = () => load<{ quality?: ScreenQuality; audio?: boolean } | null>(PREFS_KEY, {}) ?? {}
export const saveScreenPrefs = (p: { quality: ScreenQuality; audio: boolean }) => save(PREFS_KEY, p)

/* ------------------------------------------------------------------ picker */

const usePicker = create<{ open: boolean; changing: boolean }>(() => ({ open: false, changing: false }))
export const useScreenPickerOpen = () => usePicker((s) => s.open)
/** True while the picker switches a running share instead of starting one. */
export const useScreenPickerChanging = () => usePicker((s) => s.changing)

let pending: ((sel: ScreenSelection | null) => void) | null = null

/** Opens the picker; resolves with the selection, or null when cancelled. */
export function pickScreenSource(changing = false): Promise<ScreenSelection | null> {
  pending?.(null)
  usePicker.setState({ open: true, changing })
  return new Promise((resolve) => {
    pending = resolve
  })
}

export function resolveScreenPicker(sel: ScreenSelection | null) {
  const p = pending
  pending = null
  usePicker.setState({ open: false })
  p?.(sel)
}

/* ------------------------------------------------------------------ capture */

const AUDIO_CONSTRAINTS: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
/** Encoders choke beyond this; the composite is scaled down to fit. */
const MAX_W = 3840
const MAX_H = 2160

function videoConstraints(q: QualityPreset): MediaTrackConstraints {
  const frameRate = { ideal: q.fps, max: q.fps }
  return q.width ? { width: { max: q.width }, height: { max: q.height }, frameRate } : { frameRate }
}

export interface ScreenShareHandle {
  stop: () => void
}

/**
 * Captures the selection and publishes it as the ScreenShare (+ ScreenShareAudio) track.
 * The handle stops itself when the room changes, the publication disappears or a source ends.
 */
export async function startDesktopShare(
  room: Room,
  L: LiveKit,
  sel: ScreenSelection,
  isActive: () => boolean,
): Promise<ScreenShareHandle> {
  const bridge = screenBridge()
  if (!bridge) throw new Error('no desktop bridge')
  const q = QUALITIES[sel.quality]
  const wantAudio = sel.audio && bridge.platform === 'win32'

  const owned: MediaStreamTrack[] = []
  const pubs: LocalTrackPublication[] = []
  let composite: Composite | null = null
  let watch: ReturnType<typeof setInterval> | undefined
  let stopped = false
  let live = false

  const stop = () => {
    if (stopped) return
    stopped = true
    clearInterval(watch)
    composite?.dispose()
    for (const pub of pubs) {
      if (pub.track) void room.localParticipant.unpublishTrack(pub.track, true).catch(() => {})
    }
    owned.forEach((t) => t.stop())
  }

  const check = () => {
    if (stopped || !live) return
    const cur = room.localParticipant.getTrackPublication(L.Track.Source.ScreenShare)
    if (!isActive() || !pubs[0] || cur?.track !== pubs[0].track || owned.some((t) => t.kind === 'video' && t.readyState === 'ended'))
      stop()
  }

  try {
    let video: MediaStreamTrack
    let audio: MediaStreamTrack | undefined
    if (sel.sourceId === ALL_SCREENS) {
      composite = await startComposite(bridge, q, owned, check)
      video = composite.track
      if (wantAudio) audio = await captureLoopback(bridge, composite.firstScreenId, owned)
    } else {
      await bridge.selectScreenSource(sel.sourceId, { audio: wantAudio })
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: videoConstraints(q),
        audio: wantAudio ? AUDIO_CONSTRAINTS : false,
      })
      owned.push(...stream.getTracks())
      video = stream.getVideoTracks()[0]
      audio = stream.getAudioTracks()[0]
    }
    if (!video) throw new Error('no video track')
    video.contentHint = 'motion'

    pubs.push(
      await room.localParticipant.publishTrack(video, {
        source: L.Track.Source.ScreenShare,
        name: 'screen',
        simulcast: false,
        videoEncoding: { maxBitrate: q.bitrate, maxFramerate: q.fps },
      }),
    )
    if (audio)
      pubs.push(await room.localParticipant.publishTrack(audio, { source: L.Track.Source.ScreenShareAudio, name: 'screen-audio', dtx: false }))
  } catch (e) {
    stop()
    throw e
  } finally {
    // don't let a stale pick leak into a later getDisplayMedia() call
    void bridge.selectScreenSource(null).catch(() => {})
  }

  live = true
  // The composite checks on every frame; a plain capture once a second.
  if (!composite) watch = setInterval(check, 1000)
  return { stop }
}

/** Windows: system audio via a throwaway getDisplayMedia() call (the handler adds 'loopback'). */
async function captureLoopback(bridge: ScreenBridge, screenId: string, owned: MediaStreamTrack[]) {
  try {
    await bridge.selectScreenSource(screenId, { audio: true })
    const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: AUDIO_CONSTRAINTS })
    s.getVideoTracks().forEach((t) => t.stop())
    const a = s.getAudioTracks()[0]
    if (a) owned.push(a)
    return a
  } catch (e) {
    console.warn('[screenshare] system audio unavailable', e)
    return undefined
  }
}

interface Composite {
  track: MediaStreamTrack
  firstScreenId: string
  dispose: () => void
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Captures one screen directly (Electron's desktop source constraint), falling back to the handler. */
async function captureScreen(bridge: ScreenBridge, id: string, fps: number): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxFrameRate: fps } },
    } as unknown as MediaStreamConstraints)
  } catch (e) {
    console.warn('[screenshare] desktop getUserMedia failed, using getDisplayMedia', e)
    await bridge.selectScreenSource(id)
    return navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: fps, max: fps } }, audio: false })
  }
}

/** "Alle Bildschirme": every monitor drawn onto one canvas at its real position. */
async function startComposite(bridge: ScreenBridge, q: QualityPreset, owned: MediaStreamTrack[], onTick: () => void): Promise<Composite> {
  const [sources, displays] = await Promise.all([
    bridge.getScreenSources({ width: 64, height: 36 }),
    bridge.getDisplays?.().catch(() => [] as DisplayInfo[]) ?? Promise.resolve([] as DisplayInfo[]),
  ])
  const screens = sources.filter((s) => s.kind === 'screen')
  if (!screens.length) throw new Error('no screens')

  // Sequential so the getDisplayMedia fallback can't race on the selected source.
  const tracks: MediaStreamTrack[] = []
  for (const s of screens) {
    const stream = await captureScreen(bridge, s.id, q.fps)
    owned.push(...stream.getTracks())
    tracks.push(stream.getVideoTracks()[0])
  }

  // Real layout when every screen maps to exactly one display (Windows/macOS). On X11, Electron's
  // display ids don't match desktopCapturer's → monitors side by side in source order.
  const byId = screens.map((s) => displays.filter((d) => d.id === s.display_id))
  const unique = byId.every((m) => m.length === 1) && new Set(byId.map((m) => m[0].id)).size === screens.length
  let rects: Rect[]
  if (unique) {
    const sf = Math.max(...byId.map((m) => m[0].scaleFactor || 1))
    rects = byId.map(([d]) => ({ x: d.bounds.x * sf, y: d.bounds.y * sf, width: d.bounds.width * sf, height: d.bounds.height * sf }))
  } else {
    let x = 0
    rects = tracks.map((t) => {
      const st = t.getSettings()
      const r = { x, y: 0, width: st.width || 1920, height: st.height || 1080 }
      x += r.width
      return r
    })
  }
  const minX = Math.min(...rects.map((r) => r.x))
  const minY = Math.min(...rects.map((r) => r.y))
  const W = Math.max(...rects.map((r) => r.x + r.width)) - minX
  const H = Math.max(...rects.map((r) => r.y + r.height)) - minY

  // The quality preset is a pixel budget (e.g. 1080p ≈ 2 MP) for the whole canvas.
  const budget = q.width ? q.width * q.height : Infinity
  const scale = Math.min(1, Math.sqrt(budget / (W * H)), MAX_W / W, MAX_H / H)
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  const canvas = document.createElement('canvas')
  canvas.width = even(W * scale)
  canvas.height = even(H * scale)
  const sx = canvas.width / W
  const sy = canvas.height / H
  const dest = rects.map((r) => ({ x: (r.x - minX) * sx, y: (r.y - minY) * sy, width: r.width * sx, height: r.height * sy }))

  const videos = await Promise.all(
    tracks.map(async (t) => {
      const v = document.createElement('video')
      v.muted = true
      v.playsInline = true
      v.srcObject = new MediaStream([t])
      await v.play().catch(() => {})
      return v
    }),
  )

  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('no 2d context')
  ctx.imageSmoothingQuality = 'medium'
  const draw = () => {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    videos.forEach((v, i) => {
      if (v.readyState < 2 || !v.videoWidth) return
      // contain-fit in case the capture's aspect differs from the display bounds
      const r = dest[i]
      const k = Math.min(r.width / v.videoWidth, r.height / v.videoHeight)
      const w = v.videoWidth * k
      const h = v.videoHeight * k
      ctx.drawImage(v, r.x + (r.width - w) / 2, r.y + (r.height - h) / 2, w, h)
    })
  }
  draw()
  const out = canvas.captureStream(q.fps).getVideoTracks()[0]
  owned.push(out)
  // setInterval, not requestAnimationFrame: rAF pauses while the window is minimised (e.g. gaming).
  const timer = setInterval(() => {
    draw()
    onTick()
  }, 1000 / q.fps)

  return {
    track: out,
    firstScreenId: screens[0].id,
    dispose: () => {
      clearInterval(timer)
      videos.forEach((v) => {
        v.pause()
        v.srcObject = null
      })
    },
  }
}
