// Synthesized UI sounds (WebAudio, no audio files). Soft bell/marimba-like tones, Discord-ish.
// Master switch: localStorage `lumen.sounds` (JSON boolean, default true).
// Volume + output device come from `lumen.voice` (soundVolume, outputDeviceId); voice.ts keeps them in sync.

import { load, save } from './storage'

export type SoundName =
  | 'join'
  | 'leave'
  | 'userJoin'
  | 'userLeave'
  | 'mute'
  | 'unmute'
  | 'deafen'
  | 'undeafen'
  | 'ringIncoming'
  | 'ringOutgoing'
  | 'callEnd'
  | 'message'
  | 'mention'

const SOUNDS_KEY = 'lumen.sounds'

// Read on every play: the settings UI (prefs.ts) may change it at any time.
export function soundsEnabled(): boolean {
  return load<boolean>(SOUNDS_KEY, true) !== false
}
export function setSoundsEnabled(on: boolean) {
  save(SOUNDS_KEY, on)
}

const initial = load<{ soundVolume?: number; outputDeviceId?: string }>('lumen.voice', {})
let volume = (initial.soundVolume ?? 60) / 100
let sinkId = initial.outputDeviceId ?? 'default'

let ctx: AudioContext | null = null
let master: GainNode | null = null

function audio(): { ctx: AudioContext; out: GainNode } | null {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' })
    master = ctx.createGain()
    master.gain.value = volume
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 7000
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -14
    comp.ratio.value = 4
    master.connect(lp).connect(comp).connect(ctx.destination)
    applySink()
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  return { ctx, out: master! }
}

function applySink() {
  const c = ctx as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null
  if (!c?.setSinkId) return
  void c.setSinkId(sinkId === 'default' ? '' : sinkId).catch(() => {})
}

/** Called by voice.ts whenever settings change. volume 0–100. */
export function configureSounds(opts: { volume?: number; outputDeviceId?: string }) {
  if (opts.volume !== undefined) {
    volume = Math.max(0, Math.min(1, opts.volume / 100))
    if (master && ctx) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.02)
  }
  if (opts.outputDeviceId !== undefined && opts.outputDeviceId !== sinkId) {
    sinkId = opts.outputDeviceId
    applySink()
  }
}

// Autoplay policies: unlock the context on the first user gesture so an incoming ring can play.
if (typeof window !== 'undefined') {
  const unlock = () => {
    if (ctx?.state === 'suspended') void ctx.resume().catch(() => {})
  }
  window.addEventListener('pointerdown', unlock, { capture: true })
  window.addEventListener('keydown', unlock, { capture: true })
}

interface Note {
  f: number
  /** start offset in seconds */
  t: number
  /** duration (decay length) */
  d?: number
  g?: number
  type?: OscillatorType
  /** add a soft upper partial for a bell-like timbre */
  bell?: boolean
  /** sustained tone with flat body instead of a percussive decay */
  hold?: boolean
}

function schedule(c: AudioContext, dest: AudioNode, notes: Note[], at: number, track?: Set<OscillatorNode>) {
  for (const n of notes) {
    const start = at + n.t
    const dur = n.d ?? 0.3
    const peak = n.g ?? 0.4
    const partials: [number, number][] = n.bell ? [[1, 1], [2, 0.22], [3.01, 0.06]] : [[1, 1]]
    for (const [mul, amp] of partials) {
      const osc = c.createOscillator()
      const env = c.createGain()
      osc.type = mul === 1 ? (n.type ?? 'sine') : 'sine'
      osc.frequency.value = n.f * mul
      const g = peak * amp
      env.gain.setValueAtTime(0.0001, start)
      if (n.hold) {
        env.gain.linearRampToValueAtTime(g, start + 0.04)
        env.gain.setValueAtTime(g, start + dur - 0.12)
        env.gain.exponentialRampToValueAtTime(0.0001, start + dur)
      } else {
        env.gain.linearRampToValueAtTime(g, start + 0.008)
        // higher partials die faster, like a struck bar
        env.gain.exponentialRampToValueAtTime(0.0001, start + dur / mul)
      }
      osc.connect(env).connect(dest)
      osc.start(start)
      osc.stop(start + dur + 0.05)
      if (track) {
        track.add(osc)
        osc.onended = () => track.delete(osc)
      }
    }
  }
}

// Note frequencies
const D5 = 587.33, E5 = 659.25, Fs5 = 739.99, Gs5 = 830.61, A5 = 880, B5 = 987.77
const Cs5 = 554.37, C6 = 1046.5, E6 = 1318.5, G5 = 783.99, C5 = 523.25, A4 = 440
const Ds5 = 622.25, As4 = 466.16, F4 = 349.23

const PATTERNS: Record<SoundName, { notes: Note[]; loop?: number }> = {
  // rising fifth – "you're in"
  join: { notes: [{ f: D5, t: 0, d: 0.42, g: 0.42, bell: true }, { f: A5, t: 0.1, d: 0.5, g: 0.42, bell: true }] },
  leave: { notes: [{ f: A5, t: 0, d: 0.42, g: 0.4, bell: true }, { f: D5, t: 0.1, d: 0.5, g: 0.4, bell: true }] },
  // lighter, quicker variants for other people
  userJoin: { notes: [{ f: E5, t: 0, d: 0.28, g: 0.28, bell: true }, { f: B5, t: 0.075, d: 0.34, g: 0.28, bell: true }] },
  userLeave: { notes: [{ f: B5, t: 0, d: 0.28, g: 0.26, bell: true }, { f: E5, t: 0.075, d: 0.34, g: 0.26, bell: true }] },
  mute: { notes: [{ f: Fs5, t: 0, d: 0.12, g: 0.3, type: 'triangle' }, { f: Cs5, t: 0.06, d: 0.16, g: 0.3, type: 'triangle' }] },
  unmute: { notes: [{ f: Cs5, t: 0, d: 0.12, g: 0.3, type: 'triangle' }, { f: Fs5, t: 0.06, d: 0.16, g: 0.3, type: 'triangle' }] },
  deafen: {
    notes: [
      { f: Ds5, t: 0, d: 0.12, g: 0.28, type: 'triangle' },
      { f: As4, t: 0.065, d: 0.12, g: 0.28, type: 'triangle' },
      { f: F4, t: 0.13, d: 0.2, g: 0.3, type: 'triangle' },
    ],
  },
  undeafen: {
    notes: [
      { f: F4, t: 0, d: 0.12, g: 0.28, type: 'triangle' },
      { f: As4, t: 0.065, d: 0.12, g: 0.28, type: 'triangle' },
      { f: Ds5, t: 0.13, d: 0.2, g: 0.3, type: 'triangle' },
    ],
  },
  // marimba arpeggio + answer, repeats
  ringIncoming: {
    loop: 2.6,
    notes: [
      { f: E5, t: 0, d: 0.45, g: 0.36, bell: true },
      { f: Gs5, t: 0.13, d: 0.45, g: 0.36, bell: true },
      { f: B5, t: 0.26, d: 0.45, g: 0.36, bell: true },
      { f: E6, t: 0.39, d: 0.7, g: 0.34, bell: true },
      { f: B5, t: 0.95, d: 0.4, g: 0.3, bell: true },
      { f: E6, t: 1.08, d: 0.8, g: 0.3, bell: true },
    ],
  },
  // soft two-pulse ringback chord
  ringOutgoing: {
    loop: 3,
    notes: [
      { f: A4, t: 0, d: 0.5, g: 0.16, hold: true },
      { f: Cs5, t: 0, d: 0.5, g: 0.12, hold: true },
      { f: A4, t: 0.62, d: 0.5, g: 0.16, hold: true },
      { f: Cs5, t: 0.62, d: 0.5, g: 0.12, hold: true },
    ],
  },
  callEnd: {
    notes: [
      { f: G5, t: 0, d: 0.3, g: 0.34, bell: true },
      { f: E5, t: 0.12, d: 0.3, g: 0.34, bell: true },
      { f: C5, t: 0.24, d: 0.55, g: 0.34, bell: true },
    ],
  },
  message: { notes: [{ f: C6, t: 0, d: 0.32, g: 0.26, bell: true }] },
  mention: { notes: [{ f: C6, t: 0, d: 0.26, g: 0.28, bell: true }, { f: E6, t: 0.1, d: 0.42, g: 0.28, bell: true }] },
}

/** Play a one-shot sound (no-op when sounds are disabled). */
export function playSound(name: SoundName, opts: { force?: boolean } = {}) {
  if (!opts.force && !soundsEnabled()) return
  const a = audio()
  if (!a) return
  schedule(a.ctx, a.out, PATTERNS[name].notes, a.ctx.currentTime + 0.01)
}

/** Start a looping sound (rings). Returns a stop function; safe to call repeatedly. */
export function startLoop(name: SoundName): () => void {
  if (!soundsEnabled()) return () => {}
  const a = audio()
  if (!a) return () => {}
  const { ctx: c, out } = a
  const bus = c.createGain()
  bus.connect(out)
  const oscs = new Set<OscillatorNode>()
  const period = PATTERNS[name].loop ?? 2.5
  let next = c.currentTime + 0.02
  // Schedule slightly ahead so timer jitter never causes gaps.
  const pump = () => {
    while (next < c.currentTime + 1.2) {
      schedule(c, bus, PATTERNS[name].notes, next, oscs)
      next += period
    }
  }
  pump()
  const timer = setInterval(pump, 400)
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    const now = c.currentTime
    bus.gain.setTargetAtTime(0, now, 0.03)
    setTimeout(() => {
      oscs.forEach((o) => {
        try {
          o.stop()
        } catch {
          /* already stopped */
        }
      })
      bus.disconnect()
    }, 250)
  }
}

/** Notification ping for new messages (mention = brighter double ping). */
export function playMessageSound(mention = false) {
  playSound(mention ? 'mention' : 'message')
}
