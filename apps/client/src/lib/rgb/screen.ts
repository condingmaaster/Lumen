// "Spiel-Licht": captures a screen or window (getDisplayMedia; on Wayland the system picker),
// shrinks each frame to a tiny 64×36 picture and turns it into one colour per lamp.
// Frames are pulled with MediaStreamTrackProcessor, which keeps running while Lumen is minimised
// (requestAnimationFrame/requestVideoFrameCallback stop there); a <video> is the fallback.

import { create } from 'zustand'
import { screenBridge } from '../screenshare'
import type { EffectSettings } from './effects'
import type { Layout } from './layout'

const GW = 64
const GH = 36
const GRAB_MS = 30 // ≈ 30 fps at most

export type CaptureState = { state: 'idle' | 'starting' | 'live' | 'error'; message?: string; source?: string; /** pictures per second */ fps?: number }
export const useCapture = create<CaptureState>(() => ({ state: 'idle' }))

type Processor = { readable: ReadableStream<VideoFrame> }
const Processor = (globalThis as unknown as { MediaStreamTrackProcessor?: new (o: { track: MediaStreamTrack }) => Processor }).MediaStreamTrackProcessor

let stream: MediaStream | null = null
let stopPump: (() => void) | null = null
const canvas = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(GW, GH)
const ctx = canvas?.getContext('2d', { willReadFrequently: true }) ?? null
let pixels: Uint8ClampedArray | null = null
let grabs = 0
let counted = 0
let countFrom = 0
/** Picture area without black bars, in grid cells. */
let crop = { x0: 0, x1: GW, y0: 0, y1: GH }

function grab(source: CanvasImageSource) {
  if (!ctx) return
  ctx.drawImage(source, 0, 0, GW, GH)
  pixels = ctx.getImageData(0, 0, GW, GH).data
  if (grabs++ % 30 === 0) findBars()
  counted++
  const now = performance.now()
  if (now - countFrom >= 1000) {
    if (countFrom) useCapture.setState({ fps: Math.round((counted * 1000) / (now - countFrom)) })
    countFrom = now
    counted = 0
  }
}

/** Letterbox/pillarbox detection: dark rows/columns at the edges (at most a quarter each side). */
function findBars() {
  const p = pixels
  if (!p) return
  const lum = (x: number, y: number) => {
    const o = (y * GW + x) * 4
    return p[o] * 0.3 + p[o + 1] * 0.59 + p[o + 2] * 0.11
  }
  const rowDark = (y: number) => {
    let s = 0
    for (let x = 0; x < GW; x++) s += lum(x, y)
    return s / GW < 10
  }
  const colDark = (x: number) => {
    let s = 0
    for (let y = crop.y0; y < crop.y1; y++) s += lum(x, y)
    return s / Math.max(1, crop.y1 - crop.y0) < 10
  }
  // A (nearly) black picture – loading screen, fade – has no bars: keep the full frame.
  let total = 0
  for (let y = 0; y < GH; y += 2) for (let x = 0; x < GW; x += 2) total += lum(x, y)
  if (total / ((GW / 2) * (GH / 2)) < 10) {
    crop = { x0: 0, x1: GW, y0: 0, y1: GH }
    return
  }
  let y0 = 0
  let y1 = GH
  while (y0 < GH / 4 && rowDark(y0)) y0++
  while (y1 > (GH * 3) / 4 && rowDark(y1 - 1)) y1--
  crop = { x0: 0, x1: GW, y0, y1 }
  let x0 = 0
  let x1 = GW
  while (x0 < GW / 4 && colDark(x0)) x0++
  while (x1 > (GW * 3) / 4 && colDark(x1 - 1)) x1--
  // A completely black picture keeps the full frame (otherwise everything would be "bars").
  crop = y1 - y0 < 4 || x1 - x0 < 4 ? { x0: 0, x1: GW, y0: 0, y1: GH } : { x0, x1, y0, y1 }
}

async function pumpProcessor(track: MediaStreamTrack) {
  const reader = new Processor!({ track }).readable.getReader()
  let stopped = false
  stopPump = () => {
    stopped = true
    void reader.cancel().catch(() => {})
  }
  let last = 0
  try {
    while (!stopped) {
      const { value, done } = await reader.read()
      if (done || !value) break
      const now = performance.now()
      if (now - last >= GRAB_MS) {
        last = now
        grab(value)
      }
      value.close()
    }
  } catch {
    /* track ended */
  }
}

function pumpVideo(s: MediaStream) {
  const video = document.createElement('video')
  video.muted = true
  video.srcObject = s
  void video.play().catch(() => {})
  const timer = setInterval(() => {
    if (video.readyState >= 2) grab(video)
  }, GRAB_MS)
  stopPump = () => {
    clearInterval(timer)
    video.srcObject = null
  }
}

/** Starts capturing. On X11 `sourceId` picks the screen/window; Wayland always asks the system. */
export async function startCapture(sourceId?: string | null) {
  stopCapture()
  useCapture.setState({ state: 'starting' })
  try {
    const bridge = screenBridge()
    if (bridge && sourceId) await bridge.selectScreenSource(sourceId)
    // Never hang on "starting": a request nobody answers fails after a minute (Wayland waits for
    // the system dialog, so not shorter).
    const s = await Promise.race([
      navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { max: 30 }, width: { max: 960 }, height: { max: 540 } },
        audio: false,
      }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 60_000)),
    ])
    stream = s
    const track = s.getVideoTracks()[0]
    if (!track) throw new Error('Kein Bild')
    track.addEventListener('ended', () => {
      if (stream !== s) return
      stopCapture()
      useCapture.setState({ state: 'error', message: 'Die Bildschirmaufnahme wurde beendet.' })
    })
    if (Processor) void pumpProcessor(track)
    else pumpVideo(s)
    useCapture.setState({ state: 'live', source: track.label || undefined, fps: 0 })
  } catch (e) {
    stopCapture()
    const denied = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError')
    useCapture.setState({ state: 'error', message: denied ? 'Keine Bildschirmauswahl – Spiel-Licht ist aus.' : 'Der Bildschirm konnte nicht aufgenommen werden.' })
    throw e
  }
}

export function stopCapture() {
  stopPump?.()
  stopPump = null
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
  pixels = null
  grabs = 0
  counted = 0
  countFrom = 0
  crop = { x0: 0, x1: GW, y0: 0, y1: GH }
  if (useCapture.getState().state !== 'idle') useCapture.setState({ state: 'idle', message: undefined, source: undefined, fps: undefined })
}

export const capturing = () => stream !== null

/** Average colour of a grid box (cells, clamped to the cropped picture). Weighted towards vivid pixels. */
function box(p: Uint8ClampedArray, cx: number, cy: number, rx: number, ry: number, out: Float32Array, o: number) {
  const x0 = Math.max(crop.x0, Math.floor(cx - rx))
  const x1 = Math.min(crop.x1 - 1, Math.ceil(cx + rx))
  const y0 = Math.max(crop.y0, Math.floor(cy - ry))
  const y1 = Math.min(crop.y1 - 1, Math.ceil(cy + ry))
  let r = 0
  let g = 0
  let b = 0
  let w = 0
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = (y * GW + x) * 4
      const mx = Math.max(p[i], p[i + 1], p[i + 2])
      const k = 1 + ((mx - Math.min(p[i], p[i + 1], p[i + 2])) / 255) * 3
      r += p[i] * k
      g += p[i + 1] * k
      b += p[i + 2] * k
      w += k
    }
  out[o] = w ? r / w : 0
  out[o + 1] = w ? g / w : 0
  out[o + 2] = w ? b / w : 0
}

/** Per-lamp colours from the current picture into `out`; false when there is no picture yet. */
export function sampleScreen(s: EffectSettings, layout: Layout, out: Float32Array, prev: Float32Array | null): boolean {
  const p = pixels
  if (!p) return false
  const cw = crop.x1 - crop.x0
  const ch = crop.y1 - crop.y0
  const lamps = layout.lamps
  if (s.screenMode === 'average') {
    box(p, crop.x0 + cw / 2, crop.y0 + ch / 2, cw / 2, ch / 2, out, 0)
    for (let i = 1; i < lamps.length; i++) out.copyWithin(i * 3, 0, 3)
  } else {
    for (const l of lamps) {
      let u = l.u
      let v = l.v
      let rx = Math.max(1, cw * 0.035)
      let ry = Math.max(1, ch * 0.1)
      if (s.screenMode === 'edges') {
        // Push each lamp outwards onto the nearest screen edge (ambilight).
        const dx = u - 0.5
        const dy = v - 0.5
        const k = Math.max(Math.abs(dx), Math.abs(dy))
        if (k > 0.02) {
          u = 0.5 + (dx / k) * 0.45
          v = 0.5 + (dy / k) * 0.45
        }
        rx = Math.max(1, cw * 0.06)
        ry = Math.max(1, ch * 0.08)
      }
      box(p, crop.x0 + u * cw, crop.y0 + v * ch, rx, ry, out, l.index * 3)
    }
  }
  // Saturation boost, brightening (scaled per lamp so the hue stays), then smoothing against the previous frame.
  const sat = s.saturation / 100
  const boost = s.screenBoost / 100
  const keep = prev ? Math.min(0.9, s.smoothing / 100) : 0
  for (let i = 0; i < lamps.length * 3; i += 3) {
    const gray = (out[i] + out[i + 1] + out[i + 2]) / 3
    const top = Math.max(out[i], out[i + 1], out[i + 2])
    const lift = top > 0 ? Math.min(boost, 255 / top) : 1
    for (let j = 0; j < 3; j++) {
      let c = (gray + (out[i + j] - gray) * sat) * lift
      c = c < 0 ? 0 : c > 255 ? 255 : c
      out[i + j] = prev ? prev[i + j] * keep + c * (1 - keep) : c
    }
  }
  return true
}
