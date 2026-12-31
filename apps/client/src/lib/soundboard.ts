// Soundboard: custom sounds per space plus built-in sounds synthesized with WebAudio (no audio files).
// A `soundboard_play` frame is played locally on every client of the voice channel, through its own
// AudioContext: it is never mixed into the microphone track and does not touch voice.ts.
// Local prefs (volume, mute) live in localStorage `lumen.soundboard`.

import { rethrowUpload } from './uploadError'
import { useEffect } from 'react'
import { create } from 'zustand'
import { isDemoMode, mediaUrl, onFrame, rest, send } from './connection'
import { MAX_SOUND_BYTES, MAX_SOUND_MS } from './protocol'
import type { ServerFrame, Sound } from './protocol'
import { load, save } from './storage'
import { useStore } from './store'
import { getVoiceState } from './voice'

const PREFS_KEY = 'lumen.soundboard'
/** The gateway drops plays faster than this, so the client does not even send them. */
export const PLAY_COOLDOWN_MS = 1500

interface SoundboardState {
  /** Custom sounds by space id. */
  sounds: Record<string, Sound[]>
  /** Own join sound: a Sound id or `default:<key>`. */
  joinSound: string | null
  /** Local playback volume 0–100. */
  volume: number
  /** Local switch: never play soundboard or join sounds on this device. */
  muted: boolean
  set: (p: Partial<Omit<SoundboardState, 'set'>>) => void
}

// A stored null or a non-number volume (hand-edited) must not break the start.
const savedPrefs = load<{ volume?: number; muted?: boolean } | null>(PREFS_KEY, {}) ?? {}

export const useSoundboard = create<SoundboardState>((set) => ({
  sounds: {},
  joinSound: null,
  volume: typeof savedPrefs.volume === 'number' && Number.isFinite(savedPrefs.volume) ? Math.max(0, Math.min(100, savedPrefs.volume)) : 70,
  muted: savedPrefs.muted === true,
  set: (p) => set(p),
}))

useSoundboard.subscribe((s) => save(PREFS_KEY, { volume: s.volume, muted: s.muted }))

// ---- built-in sounds ------------------------------------------------------------------------

export interface DefaultSound {
  id: string
  name: string
  emoji: string
}

export const DEFAULT_SOUNDS: DefaultSound[] = [
  { id: 'default:ding', name: 'Ding', emoji: '🔔' },
  { id: 'default:trommelwirbel', name: 'Trommelwirbel', emoji: '🥁' },
  { id: 'default:creeper', name: 'Creeper-Zischen', emoji: '💥' },
  { id: 'default:levelup', name: 'Levelup', emoji: '⭐' },
  { id: 'default:applaus', name: 'Applaus', emoji: '👏' },
  { id: 'default:huch', name: 'Huch', emoji: '😮' },
  { id: 'default:tada', name: 'Tada', emoji: '🎉' },
]

type Synth = (c: AudioContext, out: AudioNode, t: number) => void

let noiseBuf: AudioBuffer | null = null
function noiseSource(c: AudioContext): AudioBufferSourceNode {
  if (!noiseBuf || noiseBuf.sampleRate !== c.sampleRate) {
    noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)
    const d = noiseBuf.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  }
  const src = c.createBufferSource()
  src.buffer = noiseBuf
  return src
}

interface ToneOpts {
  freq: number
  /** glide target frequency, reached at the end of the tone */
  to?: number
  type?: OscillatorType
  peak?: number
  attack?: number
  decay: number
  lowpass?: number
}

function tone(c: AudioContext, out: AudioNode, t: number, o: ToneOpts) {
  const osc = c.createOscillator()
  osc.type = o.type ?? 'sine'
  osc.frequency.setValueAtTime(o.freq, t)
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + (o.attack ?? 0.005) + o.decay)
  const g = c.createGain()
  const attack = o.attack ?? 0.005
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(o.peak ?? 0.3, t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + o.decay)
  let node: AudioNode = osc
  if (o.lowpass) {
    const f = c.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = o.lowpass
    osc.connect(f)
    node = f
  }
  node.connect(g).connect(out)
  osc.start(t)
  osc.stop(t + attack + o.decay + 0.05)
}

interface NoiseOpts {
  type: BiquadFilterType
  f0: number
  /** sweep target frequency, reached at the end */
  f1?: number
  q?: number
  peak: number
  attack?: number
  dur: number
}

function noise(c: AudioContext, out: AudioNode, t: number, o: NoiseOpts) {
  const src = noiseSource(c)
  const f = c.createBiquadFilter()
  f.type = o.type
  f.Q.value = o.q ?? 1
  f.frequency.setValueAtTime(o.f0, t)
  if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, t + o.dur)
  const g = c.createGain()
  const attack = o.attack ?? 0.004
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(o.peak, t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur)
  src.connect(f).connect(g).connect(out)
  src.start(t, Math.random())
  src.stop(t + o.dur + 0.05)
}

const SYNTH: Record<string, Synth> = {
  'default:ding': (c, out, t) => {
    tone(c, out, t, { freq: 1318.5, peak: 0.35, decay: 1.1 })
    tone(c, out, t, { freq: 2637, peak: 0.1, decay: 0.6 })
  },
  'default:trommelwirbel': (c, out, t) => {
    let at = t
    for (let i = 0; i < 18; i++) {
      const peak = 0.2 + (i / 18) * 0.3
      noise(c, out, at, { type: 'lowpass', f0: 1100, peak, dur: 0.07 })
      tone(c, out, at, { freq: 200, to: 110, type: 'triangle', peak: peak * 0.8, decay: 0.08 })
      at += 0.12 - (i / 18) * 0.07
    }
    noise(c, out, at + 0.05, { type: 'highpass', f0: 5000, peak: 0.35, dur: 0.9 })
    tone(c, out, at + 0.05, { freq: 140, to: 60, type: 'triangle', peak: 0.6, decay: 0.3 })
  },
  'default:creeper': (c, out, t) => {
    // The hiss: a noise band sweeping down while it swells ...
    const src = noiseSource(c)
    const f = c.createBiquadFilter()
    f.type = 'bandpass'
    f.Q.value = 1.2
    f.frequency.setValueAtTime(5200, t)
    f.frequency.exponentialRampToValueAtTime(1500, t + 1.4)
    const g = c.createGain()
    g.gain.setValueAtTime(0.03, t)
    g.gain.linearRampToValueAtTime(0.55, t + 1.4)
    g.gain.linearRampToValueAtTime(0, t + 1.45)
    src.connect(f).connect(g).connect(out)
    src.start(t, Math.random())
    src.stop(t + 1.5)
    // ... then the bang.
    tone(c, out, t + 1.45, { freq: 110, to: 32, peak: 0.9, decay: 0.7 })
    noise(c, out, t + 1.45, { type: 'lowpass', f0: 900, f1: 120, peak: 0.8, dur: 0.8 })
  },
  'default:levelup': (c, out, t) => {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5]
    notes.forEach((freq, i) => {
      const last = i === notes.length - 1
      tone(c, out, t + i * 0.085, { freq, type: 'triangle', peak: 0.28, decay: last ? 0.7 : 0.22 })
      tone(c, out, t + i * 0.085, { freq: freq * 2, peak: 0.06, decay: last ? 0.5 : 0.15 })
    })
  },
  'default:applaus': (c, out, t) => {
    for (let i = 0; i < 80; i++) {
      const at = t + Math.random() * 2
      const swell = Math.sin((Math.PI * (at - t)) / 2.2)
      noise(c, out, at, { type: 'bandpass', f0: 1800 + Math.random() * 2400, q: 0.7, peak: 0.05 + swell * 0.3 * Math.random(), dur: 0.03 + Math.random() * 0.04, attack: 0.002 })
    }
  },
  'default:huch': (c, out, t) => {
    tone(c, out, t, { freq: 640, to: 340, peak: 0.3, attack: 0.02, decay: 0.2, lowpass: 2200 })
    tone(c, out, t + 0.27, { freq: 520, to: 250, peak: 0.3, attack: 0.02, decay: 0.3, lowpass: 2000 })
  },
  'default:tada': (c, out, t) => {
    tone(c, out, t, { freq: 523.25, type: 'sawtooth', peak: 0.22, decay: 0.16, lowpass: 3200 })
    for (const freq of [523.25, 659.25, 783.99, 1046.5])
      tone(c, out, t + 0.17, { freq, type: 'sawtooth', peak: 0.16, attack: 0.01, decay: 1, lowpass: 3200 })
  },
}

// ---- playback -------------------------------------------------------------------------------

let ctx: AudioContext | null = null
let master: GainNode | null = null
let sinkId = 'default'
const buffers = new Map<string, Promise<AudioBuffer | null>>()

function audio(): { ctx: AudioContext; out: GainNode } | null {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' })
    master = ctx.createGain()
    master.connect(ctx.destination)
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  // Same output device as the voice settings.
  const wanted = load<{ outputDeviceId?: string } | null>('lumen.voice', {})?.outputDeviceId ?? 'default'
  const c = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> }
  if (wanted !== sinkId && c.setSinkId) {
    sinkId = wanted
    void c.setSinkId(wanted === 'default' ? '' : wanted).catch(() => {})
  }
  master!.gain.value = useSoundboard.getState().volume / 100
  return { ctx, out: master! }
}

function findSound(id: string): Sound | undefined {
  for (const list of Object.values(useSoundboard.getState().sounds)) {
    const hit = list.find((s) => s.id === id)
    if (hit) return hit
  }
}

function buffer(c: AudioContext, sound: Sound): Promise<AudioBuffer | null> {
  let p = buffers.get(sound.id)
  if (!p) {
    p = fetch(mediaUrl(sound.url)!)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((b) => c.decodeAudioData(b))
      .catch(() => {
        buffers.delete(sound.id)
        return null
      })
    buffers.set(sound.id, p)
  }
  return p
}

/** Plays a sound on this device now, ignoring the mute switch (previews). */
export function previewSound(id: string) {
  const a = audio()
  if (!a) return
  const synth = SYNTH[id]
  if (synth) return synth(a.ctx, a.out, a.ctx.currentTime + 0.02)
  const sound = findSound(id)
  if (!sound) return
  void buffer(a.ctx, sound).then((buf) => {
    if (!buf) return
    const src = a.ctx.createBufferSource()
    src.buffer = buf
    const g = a.ctx.createGain()
    g.gain.value = sound.volume / 100
    src.connect(g).connect(a.out)
    src.start()
  })
}

/** Name and emoji for a sound id (custom or built-in), if known. */
export function soundInfo(id: string | null): { name: string; emoji: string | null } | null {
  if (!id) return null
  const d = DEFAULT_SOUNDS.find((s) => s.id === id)
  if (d) return d
  const s = findSound(id)
  return s ? { name: s.name, emoji: s.emoji } : null
}

let lastSent = 0

/** Plays a sound for everyone in the voice channel the user is in. Returns false if not possible. */
export function playInVoice(channelId: string, soundId: string): boolean {
  const now = Date.now()
  if (now - lastSent < PLAY_COOLDOWN_MS) return false
  if (!send({ op: 'soundboard_play', channel_id: channelId, sound_id: soundId })) return false
  lastSent = now
  return true
}

function onPlay(f: Extract<ServerFrame, { op: 'soundboard_play' }>) {
  if (useSoundboard.getState().muted) return
  // The server sends the frame to every device of each member. Only the device that is actually
  // connected to that channel plays it: a second device (browser next to the desktop app) stays quiet.
  const v = getVoiceState()
  if (v.channelId !== f.channel_id || (v.state !== 'connected' && v.state !== 'connecting') || v.deafened) return
  previewSound(f.sound_id)
}

// Browsers keep an AudioContext created without a click silent ("autoplay"), and the first sound
// usually arrives from the socket, not from a click. So the context is created and unlocked on the
// first interaction (joining a voice channel is one), and others hear the very first sound too.
if (typeof window !== 'undefined') {
  const unlock = () => {
    const a = audio()
    if (a && a.ctx.state === 'running') {
      window.removeEventListener('pointerdown', unlock, true)
      window.removeEventListener('keydown', unlock, true)
    }
  }
  window.addEventListener('pointerdown', unlock, true)
  window.addEventListener('keydown', unlock, true)
}

// ---- server sync ----------------------------------------------------------------------------

let loading: Promise<void> | null = null

/** One load at a time: a `ready` that arrives while one runs (e.g. two sockets at start-up) shares it. */
function loadAll(): Promise<void> {
  loading ??= fetchAll().finally(() => (loading = null))
  return loading
}

async function loadJoinSound() {
  const me = await rest<{ join_sound: string | null }>('GET', '/me/join-sound').catch(() => null)
  if (me) useSoundboard.getState().set({ joinSound: me.join_sound })
}

async function fetchAll() {
  if (isDemoMode()) return
  const spaces = useStore.getState().spaces
  const lists = await Promise.all(spaces.map((sp) => rest<Sound[]>('GET', `/spaces/${sp.id}/sounds`).catch(() => null)))
  const sounds: Record<string, Sound[]> = {}
  spaces.forEach((sp, i) => {
    if (lists[i]) sounds[sp.id] = lists[i]
  })
  useSoundboard.getState().set({ sounds: { ...useSoundboard.getState().sounds, ...sounds } })
  await loadJoinSound()
}

/** Keeps the soundboard in sync and plays incoming sounds. Mount once (in the signed-in client). */
export function useSoundboardSync() {
  useEffect(() => {
    return onFrame((f) => {
      if (f.op === 'ready') void loadAll()
      else if (f.op === 'soundboard_update') {
        const st = useSoundboard.getState()
        st.set({ sounds: { ...st.sounds, [f.space_id]: f.sounds } })
        // The join sound may live in a space that is not loaded here, so only the server can say it is gone
        // (it clears it when its sound is deleted).
        const join = st.joinSound
        if (join && !join.startsWith('default:') && !findSound(join) && !isDemoMode()) void loadJoinSound()
      } else if (f.op === 'soundboard_play') onPlay(f)
    })
  }, [])
}

// ---- management (space owner) and join sound ------------------------------------------------

export const ACCEPTED_AUDIO = '.mp3,.ogg,.wav,audio/mpeg,audio/ogg,audio/wav,audio/x-wav'

const audioType = (file: File) => {
  const ext = file.name.toLowerCase().split('.').pop()
  return ext === 'mp3' || ext === 'ogg' || ext === 'wav'
}

/** Checks size and format and decodes the file to measure its length (ms). Throws a German message. */
export async function checkSoundFile(file: File): Promise<number> {
  if (!audioType(file)) throw new Error('Nur MP3, OGG und WAV werden unterstützt.')
  if (file.size > MAX_SOUND_BYTES) throw new Error('Ein Sound darf höchstens 512 KB groß sein.')
  let buf: AudioBuffer
  try {
    buf = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await file.arrayBuffer())
  } catch {
    throw new Error('Die Datei konnte nicht gelesen werden.')
  }
  const ms = Math.ceil(buf.duration * 1000)
  if (ms > MAX_SOUND_MS) throw new Error('Ein Sound darf höchstens 5,2 Sekunden lang sein.')
  return Math.max(1, ms)
}

export async function createSound(spaceId: string, file: File, name: string, emoji: string, volume: number) {
  const ms = await checkSoundFile(file)
  const q = new URLSearchParams({ name, volume: String(volume), duration_ms: String(ms) })
  if (emoji.trim()) q.set('emoji', emoji.trim())
  const type = file.name.toLowerCase().endsWith('.ogg') ? 'audio/ogg' : file.name.toLowerCase().endsWith('.wav') ? 'audio/wav' : 'audio/mpeg'
  const sounds = await rest<Sound[]>('POST', `/spaces/${spaceId}/sounds?${q}`, file, type).catch(rethrowUpload)
  useSoundboard.getState().set({ sounds: { ...useSoundboard.getState().sounds, [spaceId]: sounds } })
}

export async function editSound(spaceId: string, id: string, patch: { name?: string; emoji?: string | null; volume?: number }) {
  const sounds = await rest<Sound[]>('PATCH', `/spaces/${spaceId}/sounds/${id}`, patch)
  useSoundboard.getState().set({ sounds: { ...useSoundboard.getState().sounds, [spaceId]: sounds } })
}

export async function deleteSound(spaceId: string, id: string) {
  const sounds = await rest<Sound[]>('DELETE', `/spaces/${spaceId}/sounds/${id}`)
  buffers.delete(id)
  useSoundboard.getState().set({ sounds: { ...useSoundboard.getState().sounds, [spaceId]: sounds } })
}

export async function setJoinSound(id: string | null) {
  const res = await rest<{ join_sound: string | null }>('PUT', '/me/join-sound', { join_sound: id })
  useSoundboard.getState().set({ joinSound: res.join_sound })
}
