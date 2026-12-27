// Synthesized UI sounds (WebAudio, no audio files): FM bells, kalimba plucks, soft key thocks, in a small room.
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
/** Shared reverb send: a little room makes every sound less "beep". */
let room: GainNode | null = null

function impulse(c: AudioContext, seconds: number, decay: number): AudioBuffer {
  const len = Math.floor(c.sampleRate * seconds)
  const buf = c.createBuffer(2, len, c.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch)
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay)
  }
  return buf
}

function audio(): { ctx: AudioContext; out: GainNode; room: GainNode } | null {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' })
    master = ctx.createGain()
    master.gain.value = volume
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 9000
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -16
    comp.ratio.value = 3
    comp.attack.value = 0.002
    master.connect(lp).connect(comp).connect(ctx.destination)
    room = ctx.createGain()
    room.gain.value = 0.32
    const verb = ctx.createConvolver()
    verb.buffer = impulse(ctx, 1.7, 3.2)
    const tone = ctx.createBiquadFilter()
    tone.type = 'lowpass'
    tone.frequency.value = 4200
    room.connect(verb).connect(tone).connect(master)
    applySink()
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  return { ctx, out: master!, room: room! }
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

type Voice = 'glass' | 'pluck' | 'thock' | 'pad'

interface Note {
  f: number
  /** start offset in seconds */
  t: number
  /** length of the tail in seconds */
  d?: number
  g?: number
  v?: Voice
  /** thock only: pitch it glides to */
  to?: number
}

type Track = Set<AudioScheduledSourceNode>

function osc(c: AudioContext, type: OscillatorType, f: number, start: number, stop: number, track?: Track) {
  const o = c.createOscillator()
  o.type = type
  o.frequency.value = f
  o.start(start)
  o.stop(stop)
  if (track) {
    track.add(o)
    o.onended = () => track.delete(o)
  }
  return o
}

/** Percussive envelope: fast attack, exponential tail. */
function env(c: AudioContext, start: number, peak: number, dur: number, attack = 0.004) {
  const g = c.createGain()
  g.gain.setValueAtTime(0.0001, start)
  g.gain.linearRampToValueAtTime(peak, start + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur)
  return g
}

/**
 * One note. Each voice goes to the dry bus and, at its own amount, the room.
 * glass: FM bell, bright strike that melts into a pure tone (two detuned copies, left/right).
 * pluck: kalimba, short metallic partial over a round body.
 * thock: soft, low "tock" that slides in pitch (mute/deafen) with a tiny noise click.
 * pad: warm filtered chord tone for the ringback.
 */
function play(c: AudioContext, dry: AudioNode, wet: AudioNode, n: Note, at: number, track?: Track) {
  const start = at + n.t
  const peak = n.g ?? 0.3
  const v = n.v ?? 'glass'
  const send = (node: AudioNode, amount: number) => {
    node.connect(dry)
    const s = c.createGain()
    s.gain.value = amount
    node.connect(s).connect(wet)
  }
  if (v === 'glass') {
    const dur = n.d ?? 0.9
    for (const [cents, pan] of [[-4, -0.35], [4, 0.35]] as const) {
      const f = n.f * Math.pow(2, cents / 1200)
      const car = osc(c, 'sine', f, start, start + dur + 0.05, track)
      const mod = osc(c, 'sine', f * 2, start, start + dur + 0.05, track)
      const index = c.createGain()
      index.gain.setValueAtTime(f * 1.6, start)
      index.gain.exponentialRampToValueAtTime(f * 0.02, start + 0.22)
      mod.connect(index).connect(car.frequency)
      const e = env(c, start, peak * 0.55, dur)
      const p = c.createStereoPanner()
      p.pan.value = pan
      car.connect(e).connect(p)
      send(p, 0.6)
    }
    // airy octave shimmer
    const sh = osc(c, 'sine', n.f * 2, start, start + dur * 0.6, track)
    const se = env(c, start, peak * 0.12, dur * 0.55, 0.01)
    sh.connect(se)
    send(se, 0.9)
  } else if (v === 'pluck') {
    const dur = n.d ?? 0.6
    const body = osc(c, 'triangle', n.f, start, start + dur + 0.05, track)
    const lp = c.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.setValueAtTime(n.f * 6, start)
    lp.frequency.exponentialRampToValueAtTime(n.f * 1.5, start + dur * 0.6)
    const be = env(c, start, peak, dur, 0.003)
    body.connect(lp).connect(be)
    send(be, 0.45)
    const tine = osc(c, 'sine', n.f * 5.43, start, start + 0.12, track)
    const te = env(c, start, peak * 0.22, 0.09, 0.001)
    tine.connect(te)
    send(te, 0.3)
  } else if (v === 'thock') {
    const dur = n.d ?? 0.16
    const o = osc(c, 'sine', n.f, start, start + dur + 0.05, track)
    o.frequency.setValueAtTime(n.f, start)
    o.frequency.exponentialRampToValueAtTime(n.to ?? n.f * 0.7, start + dur * 0.7)
    const e = env(c, start, peak, dur, 0.002)
    o.connect(e)
    send(e, 0.18)
    // short filtered noise = the "contact" of a soft key
    const noise = c.createBufferSource()
    const buf = c.createBuffer(1, Math.floor(c.sampleRate * 0.02), c.sampleRate)
    const d = buf.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length)
    noise.buffer = buf
    const bp = c.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = 2400
    bp.Q.value = 0.8
    const ne = c.createGain()
    ne.gain.value = peak * 0.35
    noise.connect(bp).connect(ne)
    send(ne, 0.1)
    noise.start(start)
    if (track) {
      track.add(noise)
      noise.onended = () => track.delete(noise)
    }
  } else {
    const dur = n.d ?? 0.5
    const lp = c.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 1400
    lp.Q.value = 0.4
    const e = c.createGain()
    e.gain.setValueAtTime(0.0001, start)
    e.gain.linearRampToValueAtTime(peak, start + 0.06)
    e.gain.setValueAtTime(peak, start + dur - 0.15)
    e.gain.exponentialRampToValueAtTime(0.0001, start + dur)
    for (const cents of [-7, 7]) osc(c, 'sawtooth', n.f * Math.pow(2, cents / 1200), start, start + dur + 0.05, track).connect(lp)
    lp.connect(e)
    send(e, 0.5)
  }
}

function schedule(c: AudioContext, dry: AudioNode, wet: AudioNode, notes: Note[], at: number, track?: Track) {
  for (const n of notes) play(c, dry, wet, n, at, track)
}

// Note frequencies (everything sits in D major so sounds never clash with each other)
const D4 = 293.66, A4 = 440, Cs5 = 554.37, D5 = 587.33, E5 = 659.25, Fs5 = 739.99, A5 = 880
const B5 = 987.77, Cs6 = 1108.73, D6 = 1174.66, E6 = 1318.51, Fs6 = 1479.98, A6 = 1760

const PATTERNS: Record<SoundName, { notes: Note[]; loop?: number }> = {
  // rising D-major triad – "you're in"
  join: {
    notes: [
      { f: D5, t: 0, d: 0.7, g: 0.3 },
      { f: Fs5, t: 0.075, d: 0.7, g: 0.3 },
      { f: A5, t: 0.15, d: 1.1, g: 0.32 },
    ],
  },
  leave: {
    notes: [
      { f: A5, t: 0, d: 0.6, g: 0.28 },
      { f: Fs5, t: 0.075, d: 0.6, g: 0.28 },
      { f: D5, t: 0.15, d: 0.9, g: 0.3 },
    ],
  },
  // lighter kalimba variants for other people
  userJoin: { notes: [{ f: A5, t: 0, v: 'pluck', g: 0.24 }, { f: D6, t: 0.07, v: 'pluck', g: 0.24, d: 0.8 }] },
  userLeave: { notes: [{ f: D6, t: 0, v: 'pluck', g: 0.22 }, { f: A5, t: 0.07, v: 'pluck', g: 0.22, d: 0.8 }] },
  mute: { notes: [{ f: 520, to: 300, t: 0, v: 'thock', g: 0.5 }] },
  unmute: { notes: [{ f: 360, to: 640, t: 0, v: 'thock', g: 0.46 }] },
  deafen: { notes: [{ f: 520, to: 360, t: 0, v: 'thock', g: 0.46 }, { f: 380, to: 220, t: 0.085, v: 'thock', g: 0.5, d: 0.2 }] },
  undeafen: { notes: [{ f: 260, to: 420, t: 0, v: 'thock', g: 0.46 }, { f: 420, to: 700, t: 0.085, v: 'thock', g: 0.44 }] },
  // kalimba phrase with a glass answer, repeats
  ringIncoming: {
    loop: 2.4,
    notes: [
      { f: D5, t: 0, v: 'pluck', g: 0.3 },
      { f: Fs5, t: 0.13, v: 'pluck', g: 0.3 },
      { f: A5, t: 0.26, v: 'pluck', g: 0.3 },
      { f: D6, t: 0.39, d: 1.0, g: 0.24 },
      { f: Cs6, t: 0.85, v: 'pluck', g: 0.26 },
      { f: A5, t: 0.98, v: 'pluck', g: 0.26 },
      { f: E6, t: 1.11, d: 1.0, g: 0.2 },
    ],
  },
  // soft warm ringback, two pulses
  ringOutgoing: {
    loop: 3,
    notes: [
      { f: A4, t: 0, v: 'pad', d: 0.55, g: 0.07 },
      { f: Cs5, t: 0, v: 'pad', d: 0.55, g: 0.05 },
      { f: E5, t: 0, v: 'pad', d: 0.55, g: 0.05 },
      { f: A4, t: 0.7, v: 'pad', d: 0.55, g: 0.07 },
      { f: Cs5, t: 0.7, v: 'pad', d: 0.55, g: 0.05 },
      { f: E5, t: 0.7, v: 'pad', d: 0.55, g: 0.05 },
    ],
  },
  callEnd: {
    notes: [
      { f: Fs5, t: 0, d: 0.5, g: 0.26 },
      { f: D5, t: 0.1, d: 0.6, g: 0.26 },
      { f: A4, t: 0.2, d: 0.9, g: 0.28 },
      { f: D4, t: 0.2, v: 'pad', d: 0.6, g: 0.05 },
    ],
  },
  // soft two-note "pling"
  message: { notes: [{ f: B5, t: 0, d: 0.55, g: 0.2 }, { f: E6, t: 0.06, d: 0.8, g: 0.18 }] },
  // brighter three-step sparkle
  mention: {
    notes: [
      { f: Cs6, t: 0, d: 0.5, g: 0.2 },
      { f: E6, t: 0.06, d: 0.55, g: 0.2 },
      { f: A6, t: 0.12, d: 0.9, g: 0.18 },
      { f: Fs6, t: 0.12, v: 'pluck', g: 0.08 },
    ],
  },
}

/** Play a one-shot sound (no-op when sounds are disabled). */
export function playSound(name: SoundName, opts: { force?: boolean } = {}) {
  if (!opts.force && !soundsEnabled()) return
  const a = audio()
  if (!a) return
  schedule(a.ctx, a.out, a.room, PATTERNS[name].notes, a.ctx.currentTime + 0.01)
}

/** Start a looping sound (rings). Returns a stop function; safe to call repeatedly. */
export function startLoop(name: SoundName): () => void {
  if (!soundsEnabled()) return () => {}
  const a = audio()
  if (!a) return () => {}
  const { ctx: c, out, room: wet } = a
  const bus = c.createGain()
  bus.connect(out)
  const wetBus = c.createGain()
  wetBus.connect(wet)
  const oscs: Track = new Set()
  const period = PATTERNS[name].loop ?? 2.5
  let next = c.currentTime + 0.02
  // Schedule slightly ahead so timer jitter never causes gaps.
  const pump = () => {
    while (next < c.currentTime + 1.2) {
      schedule(c, bus, wetBus, PATTERNS[name].notes, next, oscs)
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
    wetBus.gain.setTargetAtTime(0, now, 0.03)
    setTimeout(() => {
      oscs.forEach((o) => {
        try {
          o.stop()
        } catch {
          /* already stopped */
        }
      })
      bus.disconnect()
      wetBus.disconnect()
    }, 250)
  }
}

/** Notification ping for new messages (mention = brighter double ping). */
export function playMessageSound(mention = false) {
  playSound(mention ? 'mention' : 'message')
}
