// UI sounds: short recorded samples from SFXMint's "Soft UI" set (CC0 1.0, https://sfxmint.com/sets/ui-soft),
// played through WebAudio so volume and output device follow the voice settings.
// Master switch: localStorage `lumen.sounds` (JSON boolean, default true).
// Volume + output device come from `lumen.voice` (soundVolume, outputDeviceId); voice.ts keeps them in sync.

import { load, save } from './storage'
import { streamerHides } from './streamer'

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

// Hand-edited or old values (null, a string volume) fall back instead of breaking every sound.
const initial = load<{ soundVolume?: unknown; outputDeviceId?: unknown } | null>('lumen.voice', {}) ?? {}
let volume = (typeof initial.soundVolume === 'number' && Number.isFinite(initial.soundVolume) ? Math.max(0, Math.min(100, initial.soundVolume)) : 60) / 100
let sinkId = typeof initial.outputDeviceId === 'string' ? initial.outputDeviceId : 'default'

let ctx: AudioContext | null = null
let master: GainNode | null = null

function audio(): { ctx: AudioContext; out: GainNode } | null {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' })
    master = ctx.createGain()
    master.gain.value = volume
    master.connect(ctx.destination)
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

// Inlined as data: URLs so they also load in the desktop app (file://, where fetch of files is blocked).
const FILES = import.meta.glob<string>('../assets/sounds/*.mp3', { eager: true, query: '?inline', import: 'default' })
const file = (name: string) => FILES[`../assets/sounds/${name}.mp3`]

const buffers = new Map<string, Promise<AudioBuffer | null>>()
function sample(c: AudioContext, name: string): Promise<AudioBuffer | null> {
  let p = buffers.get(name)
  if (!p) {
    p = fetch(file(name))
      .then((r) => r.arrayBuffer())
      .then((b) => c.decodeAudioData(b))
      .catch(() => null)
    buffers.set(name, p)
  }
  return p
}

interface Cue {
  file: string
  /** playback rate: below 1 is lower and slower (used for the "off"/"leave" twins) */
  rate?: number
  gain?: number
  /** repeat period in seconds for rings */
  loop?: number
}

const CUES: Record<SoundName, Cue> = {
  join: { file: 'feedback-success-68' },
  leave: { file: 'ui-modal-33', rate: 0.8, gain: 0.9 },
  userJoin: { file: 'feedback-confirm-67', gain: 0.85 },
  userLeave: { file: 'feedback-confirm-67', rate: 0.8, gain: 0.8 },
  mute: { file: 'ui-toggle-54', rate: 0.9 },
  unmute: { file: 'ui-toggle-54', rate: 1.1 },
  deafen: { file: 'ui-click-56', rate: 0.85 },
  undeafen: { file: 'ui-click-56', rate: 1.1 },
  ringIncoming: { file: 'ui-alert-02', loop: 2 },
  ringOutgoing: { file: 'ui-chime-52', rate: 0.75, gain: 0.45, loop: 3 },
  callEnd: { file: 'ui-swipe-50', gain: 0.7 },
  message: { file: 'ui-pop-57' },
  mention: { file: 'ui-chime-52', gain: 0.9 },
}

function start(c: AudioContext, out: AudioNode, buf: AudioBuffer, cue: Cue, at: number) {
  const src = c.createBufferSource()
  src.buffer = buf
  src.playbackRate.value = cue.rate ?? 1
  const g = c.createGain()
  g.gain.value = cue.gain ?? 1
  src.connect(g).connect(out)
  src.start(at)
  return src
}

/** Play a one-shot sound (no-op when sounds are disabled). */
export function playSound(name: SoundName, opts: { force?: boolean } = {}) {
  if (!opts.force && (!soundsEnabled() || streamerHides('sounds'))) return
  const a = audio()
  if (!a) return
  const cue = CUES[name]
  void sample(a.ctx, cue.file).then((buf) => buf && start(a.ctx, a.out, buf, cue, a.ctx.currentTime))
}

/** Start a looping sound (rings). Returns a stop function; safe to call repeatedly. */
export function startLoop(name: SoundName): () => void {
  if (!soundsEnabled() || streamerHides('sounds')) return () => {}
  const a = audio()
  if (!a) return () => {}
  const { ctx: c, out } = a
  const cue = CUES[name]
  const bus = c.createGain()
  bus.connect(out)
  const playing = new Set<AudioBufferSourceNode>()
  let next = 0
  let timer: ReturnType<typeof setInterval> | undefined
  let stopped = false
  void sample(c, cue.file).then((buf) => {
    if (!buf || stopped) return
    next = c.currentTime + 0.02
    // Schedule slightly ahead so timer jitter never causes gaps.
    const pump = () => {
      // Streamer-Modus switched on while it rings (a screen share started): quiet until it is off again.
      if (streamerHides('sounds')) {
        next = c.currentTime + 0.02
        playing.forEach((s) => {
          try {
            s.stop()
          } catch {
            // never started
          }
        })
        playing.clear()
        return
      }
      while (next < c.currentTime + 1.2) {
        const src = start(c, bus, buf, cue, next)
        playing.add(src)
        src.onended = () => playing.delete(src)
        next += cue.loop ?? 2.5
      }
    }
    pump()
    timer = setInterval(pump, 400)
  })
  return () => {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    bus.gain.setTargetAtTime(0, c.currentTime, 0.03)
    setTimeout(() => {
      playing.forEach((s) => {
        try {
          s.stop()
        } catch {
          /* already stopped */
        }
      })
      bus.disconnect()
    }, 250)
  }
}

/** Notification ping for new messages (mention = brighter chime). */
/** Sounds to pick for new messages and mentions (Einstellungen → Benachrichtigungen), all from the set above. */
export const MESSAGE_TONES = [
  { id: 'ui-pop-57', label: 'Plopp' },
  { id: 'ui-chime-52', label: 'Glöckchen' },
  { id: 'ui-click-56', label: 'Klick' },
  { id: 'feedback-confirm-67', label: 'Ding' },
  { id: 'feedback-success-68', label: 'Fanfare' },
  { id: 'ui-swipe-50', label: 'Wisch' },
  { id: 'ui-toggle-54', label: 'Schalter' },
] as const

const TONE_KEYS = { message: 'lumen.sounds.message', mention: 'lumen.sounds.mention' } as const

/** The chosen tone for messages or mentions (the original cue when nothing valid is chosen). */
export function messageTone(kind: 'message' | 'mention'): string {
  const id = load<unknown>(TONE_KEYS[kind], null)
  return MESSAGE_TONES.some((t) => t.id === id) ? (id as string) : CUES[kind].file
}

export function setMessageTone(kind: 'message' | 'mention', id: string) {
  save(TONE_KEYS[kind], id)
  previewTone(id)
}

/** Plays a tone once, even with sounds switched off (the settings' preview). */
export function previewTone(id: string) {
  const a = audio()
  if (!a) return
  void sample(a.ctx, id).then((buf) => buf && start(a.ctx, a.out, buf, { file: id }, a.ctx.currentTime))
}

export function playMessageSound(mention = false) {
  if (!soundsEnabled() || streamerHides('sounds')) return
  const kind = mention ? 'mention' : 'message'
  const a = audio()
  if (!a) return
  const cue = { ...CUES[kind], file: messageTone(kind) }
  void sample(a.ctx, cue.file).then((buf) => buf && start(a.ctx, a.out, buf, cue, a.ctx.currentTime))
}
