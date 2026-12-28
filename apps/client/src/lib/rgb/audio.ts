// Audio for "Audio-Spektrum" / "Lautstärke-Pegel". The desktop helper records a separate,
// read-only analysis stream with parec (PipeWire/PulseAudio) – "PC-Ton" (everything that plays),
// one "Musik-App" (that app's stream only) or the "Mikrofon" – and sends raw samples here; this
// file turns them into 16 frequency bands and a level. Voice chat processing is never touched,
// nothing is recorded or sent anywhere, and no audio routing is changed.

import { create } from 'zustand'
import { rgbBridge } from './bridge'

export type AudioSource = 'pc' | 'app' | 'mic'
export const AUDIO_SOURCES: [AudioSource, string][] = [
  ['pc', 'PC-Ton'],
  ['app', 'Musik-App'],
  ['mic', 'Mikrofon'],
]
/** Default sensitivity per source in percent: microphones are close and loud, so lower. */
export const DEFAULT_GAIN: Record<AudioSource, number> = { pc: 100, app: 100, mic: 40 }

const RATE = 22050
const N = 1024 // FFT size: ≈ 46 ms, 21.5 Hz per bin
const BANDS = 16
const GATE_DB = -50 // quieter than this counts as silence (room noise, fan hum)

export type AudioState = { state: 'idle' | 'starting' | 'live' | 'error'; message?: string }
export const useAudioInput = create<AudioState>(() => ({ state: 'idle' }))

export interface AudioApp {
  index: number
  app: string
  title: string
  binary: string
}

const ring = new Float32Array(N)
let ringPos = 0
let fresh = false
let lastData = 0
const bands = new Float32Array(BANDS)
let level = 0
let current: string | null = null

const re = new Float32Array(N)
const im = new Float32Array(N)
const hann = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)))

function fft() {
  // In-place radix-2 FFT on re/im.
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < N; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const tr = re[b] * cr - im[b] * ci
        const ti = re[b] * ci + im[b] * cr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
        const nr = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = nr
      }
    }
  }
}

/** Samples from the helper (base64 s16le mono). */
export function feedAudio(pcm: string) {
  if (current === null) return // a stream that is being stopped
  const bin = atob(pcm)
  for (let i = 0; i + 1 < bin.length; i += 2) {
    const v = (bin.charCodeAt(i) | (bin.charCodeAt(i + 1) << 8)) << 16 >> 16
    ring[ringPos] = v / 32768
    ringPos = (ringPos + 1) % N
  }
  fresh = true
  lastData = performance.now()
  if (useAudioInput.getState().state !== 'live') useAudioInput.setState({ state: 'live', message: undefined })
}

export function audioError(message: string) {
  current = null
  bands.fill(0)
  level = 0
  useAudioInput.setState({ state: 'error', message })
}

/** Apps playing sound right now. */
export async function audioApps(): Promise<AudioApp[]> {
  const r = (await rgbBridge()?.audioApps()) as { apps?: AudioApp[] } | undefined
  return r?.apps ?? []
}

/** Starts (or switches) the analysis stream. `app` = binary/app name for 'app'. */
export async function startAudio(source: AudioSource, app: string) {
  const key = `${source}|${app}`
  if (current === key) return
  current = key
  bands.fill(0)
  level = 0
  useAudioInput.setState({ state: 'starting', message: undefined })
  try {
    if (source === 'app' && !app) {
      await rgbBridge()?.audio(null, null)
      throw new Error('Wähle unten die App, deren Musik die Tastatur zeigen soll.')
    }
    await rgbBridge()?.audio(source, app || null)
  } catch (e) {
    if (current === key) audioError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'Audio konnte nicht gestartet werden.')
  }
}

export function stopAudio() {
  if (current === null && useAudioInput.getState().state === 'idle') return
  current = null
  void rgbBridge()
    ?.audio(null, null)
    .catch(() => {})
  bands.fill(0)
  level = 0
  useAudioInput.setState({ state: 'idle', message: undefined })
}

/** Current bands (0..1, logarithmic 40 Hz … 10 kHz) and level; null without audio. */
export function readAudio(gainPct: number): { bands: Float32Array; level: number } | null {
  if (current === null) return null
  // No samples for a moment (paused): let everything fall.
  if (fresh && performance.now() - lastData < 300) {
    fresh = false
    let sum = 0
    for (let i = 0; i < N; i++) {
      const v = ring[(ringPos + i) % N]
      re[i] = v * hann[i]
      im[i] = 0
      sum += v * v
    }
    const gainDb = 20 * Math.log10(Math.max(0.05, gainPct / 100))
    const rmsDb = 10 * Math.log10(sum / N + 1e-12) + gainDb
    const gate = rmsDb < GATE_DB
    fft()
    const hz = RATE / N
    for (let b = 0; b < BANDS; b++) {
      const f0 = 40 * (10000 / 40) ** (b / BANDS)
      const f1 = 40 * (10000 / 40) ** ((b + 1) / BANDS)
      const i0 = Math.max(1, Math.floor(f0 / hz))
      const i1 = Math.max(i0 + 1, Math.ceil(f1 / hz))
      let m = 0
      for (let i = i0; i < i1 && i < N / 2; i++) m = Math.max(m, re[i] * re[i] + im[i] * im[i])
      // dB relative to a full-scale sine; highs get a lift (music has less energy up there).
      const db = 10 * Math.log10((m * 4) / (N * N * 0.25) + 1e-12) + gainDb + b * 0.8
      const target = gate ? 0 : Math.min(1, Math.max(0, (db + 60) / 50))
      // Fast attack, slow release: bars jump with the beat and sink smoothly.
      bands[b] = target > bands[b] ? bands[b] + (target - bands[b]) * 0.7 : bands[b] * 0.88 + target * 0.12
    }
    const lv = gate ? 0 : Math.min(1, Math.max(0, (rmsDb - GATE_DB) / 44))
    level = lv > level ? level + (lv - level) * 0.6 : level * 0.9 + lv * 0.1
  } else if (performance.now() - lastData >= 300) {
    for (let b = 0; b < BANDS; b++) bands[b] *= 0.9
    level *= 0.9
  }
  return { bands, level }
}
