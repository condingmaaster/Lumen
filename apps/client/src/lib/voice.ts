// Voice / video / calls. One LiveKit Room for the whole app (module-level singleton).
// livekit-client is only ever imported dynamically (see loadLiveKit) so it stays in a lazy chunk —
// keep every livekit import in this file `import type`.

import { useMemo } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import type {
  AudioCaptureOptions,
  AudioProcessorOptions,
  LocalAudioTrack,
  LocalTrackPublication,
  Participant,
  RemoteTrack,
  Room,
  Track,
  TrackProcessor,
  TrackPublication,
} from 'livekit-client'
import { ApiError } from './api'
import { dispatchLocal, isDemoMode, rest, send } from './connection'
import { configureSounds, playSound } from './sounds'
import { pickScreenSource, screenBridge, startDesktopShare } from './screenshare'
import { setStreamerSharing } from './streamer'
import type { ScreenShareHandle } from './screenshare'
import { load, save } from './storage'
import type { ClientFrame, VoiceState } from './protocol'
import { useStore } from './store'

type LiveKit = typeof import('livekit-client')

let lkPromise: Promise<LiveKit> | null = null
function loadLiveKit(): Promise<LiveKit> {
  lkPromise ??= import('livekit-client').catch((e) => {
    lkPromise = null
    throw e
  })
  return lkPromise
}

/** Fetches the voice engine's code ahead of a join (lib/intent); nothing else happens. */
export const preloadLiveKit = () => void loadLiveKit().catch(() => {})

/* ------------------------------------------------------------------ settings */

export interface PttKey {
  /** KeyboardEvent.code, or 'Mouse3' / 'Mouse4' for side mouse buttons */
  code: string
  label: string
}

export type AiNoiseModel = 'dfn' | 'rnnoise'

export interface VoiceSettingsData {
  inputDeviceId: string
  outputDeviceId: string
  videoDeviceId: string
  /** 0–200 (%) */
  inputVolume: number
  /** 0–200 (%) */
  outputVolume: number
  mode: 'vad' | 'ptt'
  pttKey: PttKey | null
  /** delay before the mic closes after releasing the PTT key */
  pttReleaseMs: number
  /** automatic voice-activity sensitivity */
  vadAuto: boolean
  /** manual voice-activity threshold in dBFS (-100…0) */
  vadThreshold: number
  noiseSuppression: boolean
  /** AI noise suppression (runs locally) – like Discord's Krisp. Replaces the browser's filter. */
  aiNoiseSuppression: boolean
  /** rnnoise: what OBS uses (clean, natural), dfn: DeepFilterNet 3 (stronger, colours the voice a bit) */
  aiNoiseModel: AiNoiseModel
  echoCancellation: boolean
  autoGainControl: boolean
  /** UI sound volume 0–100 */
  soundVolume: number
  /** Sharpen other people's shared screens up to the shown size (max 4K) on this device */
  upscaleScreens: boolean
}

const SETTINGS_KEY = 'lumen.voice'
export const DEFAULT_VOICE_SETTINGS: VoiceSettingsData = {
  inputDeviceId: 'default',
  outputDeviceId: 'default',
  videoDeviceId: '',
  inputVolume: 100,
  outputVolume: 100,
  mode: 'vad',
  pttKey: null,
  pttReleaseMs: 200,
  vadAuto: true,
  vadThreshold: -55,
  noiseSuppression: true,
  aiNoiseSuppression: true,
  aiNoiseModel: 'rnnoise',
  echoCancellation: true,
  autoGainControl: true,
  soundVolume: 60,
  upscaleScreens: true,
}
/** Automatic voice gate (OBS noise gate thresholds, peak level). Low enough for quiet mics: RNNoise in front
 * leaves the pauses near silence, so only real speech crosses it. */
const AUTO_GATE = { open: -38, close: -44 }
const AUTO_VAD_DB = AUTO_GATE.open
/** Set when the AI filter failed on this join; the browser's own NS/AGC then have to stay on (see fallbackIfAiFailed). */
let aiFallback = false
/** AI filter requested and not failed on this join – only then the browser's NS/AGC are skipped. */
const aiActive = (s: VoiceSettingsData) => s.aiNoiseSuppression && !aiFallback

export const useVoiceSettings = create<VoiceSettingsData>(() => {
  const saved = load<Partial<VoiceSettingsData>>(SETTINGS_KEY, {})
  // Earlier defaults were 'gtcrn' and then DeepFilterNet; move everyone once to the OBS chain (RNNoise).
  if (!load<boolean>('lumen.voice.obsChain', false)) {
    delete saved.aiNoiseModel
    save('lumen.voice.obsChain', true)
  } else if (saved.aiNoiseModel !== 'dfn') delete saved.aiNoiseModel
  return { ...DEFAULT_VOICE_SETTINGS, ...saved }
})

export function updateVoiceSettings(patch: Partial<VoiceSettingsData>) {
  useVoiceSettings.setState(patch)
  save(SETTINGS_KEY, useVoiceSettings.getState())
}

function captureOptions(s = useVoiceSettings.getState()): AudioCaptureOptions {
  return {
    deviceId: s.inputDeviceId && s.inputDeviceId !== 'default' ? s.inputDeviceId : undefined,
    // With AI suppression on, the browser's own filter is skipped to avoid double processing artefacts.
    noiseSuppression: s.noiseSuppression && !aiActive(s),
    echoCancellation: s.echoCancellation,
    // Like OBS: with the AI filter the level is handled by our compressor + limiter. The browser's AGC would
    // pump the noise floor up in every pause (and on Linux crank the system mic volume).
    autoGainControl: s.autoGainControl && !aiActive(s),
  }
}

/** getUserMedia audio constraints matching the current settings (used by the settings meter). */
export function micConstraints(s = useVoiceSettings.getState()): MediaTrackConstraints {
  return {
    deviceId: s.inputDeviceId && s.inputDeviceId !== 'default' ? { exact: s.inputDeviceId } : undefined,
    // With AI suppression on, the browser's own filter is skipped to avoid double processing artefacts.
    noiseSuppression: s.noiseSuppression && !aiActive(s),
    echoCancellation: s.echoCancellation,
    // Like OBS: with the AI filter the level is handled by our compressor + limiter. The browser's AGC would
    // pump the noise floor up in every pause (and on Linux crank the system mic volume).
    autoGainControl: s.autoGainControl && !aiActive(s),
  }
}

export const vadThresholdDb = (s = useVoiceSettings.getState()) => (s.vadAuto ? AUTO_VAD_DB : s.vadThreshold)

/* ------------------------------------------------------- per-user preferences */

export interface UserAudioPref {
  /** 0–200 (%) */
  volume: number
  muted: boolean
}
const USERS_KEY = 'lumen.voice.users'
const useUserPrefs = create<Record<string, Partial<UserAudioPref>>>(() =>
  load<Record<string, Partial<UserAudioPref>>>(USERS_KEY, {}),
)

export function useUserAudioPref(userId: string): UserAudioPref {
  return useUserPrefs(
    useShallow((s) => ({ volume: s[userId]?.volume ?? 100, muted: s[userId]?.muted ?? false })),
  )
}
function setUserPref(userId: string, patch: Partial<UserAudioPref>) {
  useUserPrefs.setState((s) => ({ [userId]: { ...s[userId], ...patch } }))
  save(USERS_KEY, useUserPrefs.getState())
  applyVolumes()
}
export const setUserVolume = (userId: string, volume: number) =>
  setUserPref(userId, { volume: Math.max(0, Math.min(200, Math.round(volume))) })
export const setUserLocalMute = (userId: string, muted: boolean) => setUserPref(userId, { muted })

/* ------------------------------------------------------------------- state */

export type VoiceConnState = 'idle' | 'connecting' | 'connected' | 'error'

interface VoiceCore {
  channelId: string | null
  state: VoiceConnState
  error: string | null
  /** LiveKit is reconnecting (connection hiccup) */
  reconnecting: boolean
  /** raw self-mute (UI shows muted || deafened) */
  selfMuted: boolean
  deafened: boolean
  video: boolean
  streaming: boolean
  /** push-to-talk key currently held */
  pttActive: boolean
  /** transient German hint (e.g. camera denied); auto-clears */
  notice: string | null
}

const SELF_KEY = 'lumen.voice.self'
// `?? {}`: a stored null must not stop the app from starting.
const savedSelf = load<{ muted?: boolean; deafened?: boolean } | null>(SELF_KEY, {}) ?? {}

const useCore = create<VoiceCore>(() => ({
  channelId: null,
  state: 'idle',
  error: null,
  reconnecting: false,
  selfMuted: !!savedSelf.muted,
  deafened: !!savedSelf.deafened,
  video: false,
  streaming: false,
  pttActive: false,
  notice: null,
}))

// Streamer-Modus can switch on by itself while this device shares its screen (lib/streamer.ts).
useCore.subscribe((s) => setStreamerSharing(s.streaming))

export interface ParticipantMedia {
  camera?: Track
  screen?: Track
}
export type ConnectionQualityLevel = 'excellent' | 'good' | 'poor' | 'lost' | 'unknown'

/** Someone from Discord or Minecraft, brought in by the voice bridge (identity `bridge:dc:…`/`bridge:mc:…`).
 * Normally they come as gateway voice states (`VoiceState.bridge`, also while silent); a bridge hub without
 * membership reports only shows them as LiveKit participants while they talk. */
export interface BridgedParticipant {
  identity: string
  name: string
  kind: 'discord' | 'minecraft'
  avatarUrl?: string | null
}
export const bridgeLabel = (kind: BridgedParticipant['kind']) => (kind === 'discord' ? 'Discord' : 'Minecraft')
/** The bridged person behind a gateway voice state, if it is one. */
export const bridgedOfState = (v: VoiceState): BridgedParticipant | null => {
  if (v.bridge) return { identity: v.user_id, name: v.bridge.name, kind: v.bridge.source, avatarUrl: v.bridge.avatar_url }
  // A bridge id without its details (a gateway from before the field): still no Lumen user, so not "Unbekannt".
  const kind = v.user_id.startsWith('bridge:mc:') ? 'minecraft' : v.user_id.startsWith('bridge:dc:') ? 'discord' : null
  if (!kind) return null
  // LiveKit's name while they talk (callers re-render on it via useBridged), unless it is only the raw id.
  const live = useLive.getState().bridged.find((p) => p.identity === v.user_id)?.name
  const raw = v.user_id.slice(v.user_id.lastIndexOf(':') + 1)
  return { identity: v.user_id, name: live && live !== raw ? live : kind === 'minecraft' ? 'Minecraft-Spieler' : 'Discord-Nutzer', kind, avatarUrl: null }
}

interface VoiceLive {
  /** identity (= user id) → speaking */
  speaking: Record<string, boolean>
  media: Record<string, ParticipantMedia>
  /** bridged Discord/Minecraft people in the current room (the bridge's own hub participant is left out) */
  bridged: BridgedParticipant[]
  quality: ConnectionQualityLevel
  /** signal round-trip time in ms */
  rtt: number | null
}
const NO_BRIDGED: BridgedParticipant[] = []
const useLive = create<VoiceLive>(() => ({ speaking: {}, media: {}, bridged: NO_BRIDGED, quality: 'unknown', rtt: null }))

export const useSpeaking = (userId: string) => useLive((s) => !!s.speaking[userId])
/** Anyone in the current voice channel speaking right now (read-only, for the overlay). */
export const useAnyoneSpeaking = () => useLive((s) => Object.values(s.speaking).some(Boolean))
/** Someone other than `self` is speaking in the current voice channel (for the keyboard light). */
export const someoneSpeaking = (self?: string) => Object.entries(useLive.getState().speaking).some(([id, on]) => on && id !== self)
const NO_MEDIA: ParticipantMedia = {}
export const useParticipantMedia = (userId: string) => useLive((s) => s.media[userId] ?? NO_MEDIA)
export const useAllMedia = () => useLive((s) => s.media)
/** Bridged Discord/Minecraft participants of the room I'm connected to. */
export const useBridged = () => useLive((s) => s.bridged)
export const useConnectionStats = () => useLive(useShallow((s) => ({ quality: s.quality, rtt: s.rtt })))
export const useVoiceNotice = () => useCore((s) => s.notice)
export const useVoiceReconnecting = () => useCore((s) => s.reconnecting)
export const usePttActive = () => useCore((s) => s.pttActive)
/** In a voice channel or call (connecting counts): used to hold back app restarts. */
export const useInVoice = () => useCore((s) => s.channelId !== null && s.state !== 'idle')

let noticeTimer: ReturnType<typeof setTimeout> | undefined
function notify(msg: string) {
  clearTimeout(noticeTimer)
  useCore.setState({ notice: msg })
  noticeTimer = setTimeout(() => useCore.setState({ notice: null }), 6000)
}
export const dismissVoiceNotice = () => useCore.setState({ notice: null })

function persistSelf() {
  const s = useCore.getState()
  save(SELF_KEY, { muted: s.selfMuted, deafened: s.deafened })
}

/* --------------------------------------------------------- room singleton */

let room: Room | null = null
let lk: LiveKit | null = null
let joinSeq = 0
let rttTimer: ReturnType<typeof setInterval> | undefined
let voiceCtx: AudioContext | null = null
const audioEls = new Map<string, HTMLMediaElement[]>()
let audioBox: HTMLDivElement | null = null

function sharedAudioContext(): AudioContext {
  if (!voiceCtx || voiceCtx.state === 'closed') voiceCtx = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 })
  if (voiceCtx.state === 'suspended') void voiceCtx.resume().catch(() => {})
  return voiceCtx
}

function box(): HTMLDivElement {
  if (!audioBox) {
    audioBox = document.createElement('div')
    audioBox.id = 'lumen-voice-audio'
    audioBox.style.display = 'none'
    document.body.appendChild(audioBox)
  }
  return audioBox
}

const myId = () => useStore.getState().me?.id ?? null

/* --------------------------------------------------- mic processing (gain + VAD gate) */

let micLevelDb = -100
/** Whether the voice gate is open right now (from the mic worklet; the timer fallback leaves it null). */
let micGateOpen: boolean | null = null
/** Current mic level (dBFS, after input gain) while connected — for meters. */
export const getMicLevelDb = () => micLevelDb

/** Remote audio taps (track key → analyser) so the voice dock can draw live levels. */
const levelTaps = new Map<string, { src: MediaStreamAudioSourceNode; an: AnalyserNode; user: string; mic: boolean }>()
const levelBuf = new Float32Array(512)

function tapLevel(key: string, track: MediaStreamTrack, user: string, mic: boolean) {
  untapLevel(key)
  try {
    const ctx = sharedAudioContext()
    const src = ctx.createMediaStreamSource(new MediaStream([track]))
    const an = ctx.createAnalyser()
    an.fftSize = 512
    src.connect(an)
    levelTaps.set(key, { src, an, user, mic })
  } catch {
    // No level for this track; the dock just stays calmer.
  }
}

function untapLevel(key: string) {
  const t = levelTaps.get(key)
  if (!t) return
  t.src.disconnect()
  levelTaps.delete(key)
}

/** dBFS → 0..1 for meters (-58 dB and below is silence). */
const dbToLevel = (db: number) => Math.min(1, Math.max(0, (db + 58) / 46))

function tapDb(an: AnalyserNode) {
  an.getFloatTimeDomainData(levelBuf)
  let sum = 0
  for (let i = 0; i < levelBuf.length; i++) sum += levelBuf[i] * levelBuf[i]
  return 20 * Math.log10(Math.sqrt(sum / levelBuf.length) || 1e-5)
}

/** My own level, 0..1 – only while the others actually hear me (PTT held, or the voice gate open). */
function myLevel(): number {
  const s = useCore.getState()
  const st = useVoiceSettings.getState()
  const sending =
    !s.selfMuted && !s.deafened && (st.mode === 'ptt' ? s.pttActive : (micGateOpen ?? micLevelDb > vadThresholdDb(st)))
  return sending ? dbToLevel(micLevelDb) : 0
}

/** One person's voice level right now (their microphone only), 0..1. */
export function getUserLevel(userId: string): number {
  if (userId === myId()) return myLevel()
  let level = 0
  for (const t of levelTaps.values()) if (t.user === userId && t.mic) level = Math.max(level, dbToLevel(tapDb(t.an)))
  return level
}
/** Status of the AI noise filter on the live mic, shown in the voice settings. */
export type AiNoiseStatus = 'off' | 'active' | 'failed'
export const useAiNoiseStatus = create<{ status: AiNoiseStatus; reason: string | null }>(() => ({ status: 'off', reason: null }))

// The mic chain after noise suppression, ported 1:1 from OBS's filters (plugins/obs-filters):
// input gain → noise gate (noise-gate-filter.c) → compressor (compressor-filter.c) → limiter (limiter-filter.c).
// Runs on the audio thread (AudioWorklet) so it keeps working with sample accuracy even when the window is
// hidden and timers are throttled (e.g. while gaming).
const GATE_WORKLET = `
const dbToMul = (db) => Math.pow(10, db / 20)
const coef = (t) => Math.exp(-1 / (sampleRate * t))
class LumenGate extends AudioWorkletProcessor {
  constructor() {
    super()
    this.gain = 1; this.open = -38; this.close = -44; this.always = false
    // gate state
    this.isOpen = false; this.level = 0; this.att = 0; this.held = 0
    // compressor / limiter envelopes
    this.cEnv = 0; this.lEnv = 0
    this.sum = 0; this.cnt = 0
    this.setup()
    this.port.onmessage = (e) => { Object.assign(this, e.data); this.setup() }
  }
  setup() {
    const sr = sampleRate
    // Noise gate: OBS defaults attack 25 ms, hold 200 ms, release 150 ms.
    this.ot = dbToMul(this.open); this.ct = dbToMul(this.close)
    this.attackRate = 1 / (0.025 * sr); this.releaseRate = 1 / (0.15 * sr); this.holdTime = 0.2
    // OBS lets the peak level fall linearly (open→close in 1/75 s), which after a loud word keeps the gate
    // open for up to ~1.5 s. Same 1/75 s for the open→close distance, but in dB, so it falls equally fast
    // from any level.
    this.decay = Math.pow(this.ct / this.ot, 75 / sr)
    // Compressor: OBS defaults ratio 10:1, threshold -18 dB, attack 6 ms, release 60 ms; +6 dB make-up.
    this.cA = coef(0.006); this.cR = coef(0.06); this.cSlope = 1 - 1 / 10; this.cTh = -18; this.cOut = dbToMul(6)
    // Limiter: OBS defaults threshold -6 dB, release 60 ms, attack 0.001 ms (instant).
    this.lA = coef(0.000001); this.lR = coef(0.06); this.lTh = -6
  }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0]
    if (!inp || !inp[0]) return true
    const x = inp[0], o = out[0]
    for (let i = 0; i < x.length; i++) {
      let v = x[i] * this.gain
      this.sum += v * v
      // noise gate
      const cur = Math.abs(v)
      if (cur > this.ot && !this.isOpen) this.isOpen = true
      if (this.level < this.ct && this.isOpen) { this.held = 0; this.isOpen = false }
      this.level = Math.max(this.level, cur) * this.decay
      if (this.always || this.isOpen) this.att = Math.min(1, this.att + this.attackRate)
      else {
        this.held += 1 / sampleRate
        if (this.held > this.holdTime) this.att = Math.max(0, this.att - this.releaseRate)
      }
      v *= this.att
      // compressor
      let e = Math.abs(v)
      this.cEnv = e + (this.cEnv < e ? this.cA : this.cR) * (this.cEnv - e)
      v *= dbToMul(Math.min(0, this.cSlope * (this.cTh - 20 * Math.log10(this.cEnv)))) * this.cOut
      // limiter
      e = Math.abs(v)
      this.lEnv = e + (this.lEnv < e ? this.lA : this.lR) * (this.lEnv - e)
      v *= dbToMul(Math.min(0, this.lTh - 20 * Math.log10(this.lEnv)))
      o[i] = v
    }
    for (let c = 1; c < out.length; c++) out[c].set(o)
    // ~every 21 ms: level (dBFS RMS, after input gain) + whether the gate lets the voice through
    if (++this.cnt >= 8) {
      const db = 20 * Math.log10(Math.sqrt(this.sum / (this.cnt * x.length)) || 1e-5)
      this.port.postMessage({ db, open: this.always || this.isOpen })
      this.sum = 0; this.cnt = 0
    }
    return true
  }
}
registerProcessor('lumen-gate', LumenGate)
`
const workletLoaded = new WeakMap<AudioContext, Promise<void>>()
function loadGateWorklet(ctx: AudioContext): Promise<void> {
  let p = workletLoaded.get(ctx)
  if (!p) {
    const url = URL.createObjectURL(new Blob([GATE_WORKLET], { type: 'application/javascript' }))
    p = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url))
    p.catch(() => workletLoaded.delete(ctx))
    workletLoaded.set(ctx, p)
  }
  return p
}

/**
 * AI noise suppression in front of everything else (48 kHz only), fed from the raw mic track.
 * - rnnoise (default): @sapphi-red/web-noise-suppressor – the same RNNoise OBS uses, same 480-sample
 *   frames and int16 scaling, full strength.
 * - dfn: DeepFilterNet 3 via the `denoise-voice-clarity` package (MIT). Stronger, but its built-in
 *   clarity chain (AGC + compressor) colours the voice.
 * Wasm + worklets are fetched lazily on first use.
 */
export interface Denoiser {
  output: AudioNode
  destroy(): void
}
let rnnoiseWasm: Promise<ArrayBuffer> | null = null
const rnnoiseLoaded = new WeakMap<AudioContext, Promise<void>>()
export async function createDenoiser(ctx: AudioContext, track: MediaStreamTrack, model = useVoiceSettings.getState().aiNoiseModel): Promise<Denoiser> {
  if (model === 'dfn') {
    const { DenoiseEngine } = await import('denoise-voice-clarity')
    // Full removal and no presence lift: our OBS chain does the level work, not the library's clarity EQ.
    const engine = new DenoiseEngine({ attenuationLimitDb: 100, presenceGainDb: 0 })
    await engine.init(track, ctx)
    if (!engine.processedTrack) throw new Error('DeepFilterNet lieferte keinen Ton')
    const output = ctx.createMediaStreamSource(new MediaStream([engine.processedTrack]))
    return {
      output,
      destroy: () => {
        output.disconnect()
        void engine.destroy()
      },
    }
  }
  const [lib, worklet, wasm, simd] = await Promise.all([
    import('@sapphi-red/web-noise-suppressor'),
    import('@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url'),
    import('@sapphi-red/web-noise-suppressor/rnnoise.wasm?url'),
    import('@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url'),
  ])
  rnnoiseWasm ??= lib.loadRnnoise({ url: wasm.default, simdUrl: simd.default }).catch((e) => {
    rnnoiseWasm = null
    throw e
  })
  let loaded = rnnoiseLoaded.get(ctx)
  if (!loaded) {
    loaded = ctx.audioWorklet.addModule(worklet.default)
    loaded.catch(() => rnnoiseLoaded.delete(ctx))
    rnnoiseLoaded.set(ctx, loaded)
  }
  const [wasmBinary] = await Promise.all([rnnoiseWasm, loaded])
  const src = ctx.createMediaStreamSource(new MediaStream([track]))
  const node = new lib.RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary })
  src.connect(node)
  return {
    output: node,
    destroy: () => {
      src.disconnect()
      node.disconnect()
      node.destroy()
    },
  }
}

let activeGate: MessagePort | null = null
function gateParams(s = useVoiceSettings.getState()) {
  const open = vadThresholdDb(s)
  return { gain: s.inputVolume / 100, open, close: s.vadAuto ? AUTO_GATE.close : open - 6, always: s.mode === 'ptt' }
}
function pushGateParams() {
  activeGate?.postMessage(gateParams())
}

/** LiveKit track processor: input gain + voice-activity gate (PTT gating is done via track mute). */
export function createMicProcessor(): TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> {
  let source: MediaStreamAudioSourceNode | null = null
  let node: AudioNode | null = null
  let denoise: Denoiser | null = null
  let port: MessagePort | null = null
  let timer: ReturnType<typeof setInterval> | undefined

  const teardown = () => {
    clearInterval(timer)
    source?.disconnect()
    node?.disconnect()
    denoise?.destroy()
    denoise = null
    if (port) {
      port.onmessage = null
      if (activeGate === port) activeGate = null
    }
    source = node = port = null
  }

  /** Fallback without AudioWorklet: timer-driven gate (less precise when the window is hidden). */
  const timerGate = (ctx: AudioContext, src: AudioNode, dest: AudioNode) => {
    const gain = ctx.createGain()
    const gate = ctx.createGain()
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    src.connect(gain)
    gain.connect(analyser)
    gain.connect(gate).connect(dest)
    const buf = new Float32Array(1024)
    let lastLoud = 0
    let open = true
    timer = setInterval(() => {
      const p = gateParams()
      gain.gain.setTargetAtTime(p.gain, ctx.currentTime, 0.02)
      analyser.getFloatTimeDomainData(buf)
      let sum = 0
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
      const db = 20 * Math.log10(Math.sqrt(sum / buf.length) || 1e-5)
      micLevelDb = Math.max(-100, db)
      const now = performance.now()
      // Same hysteresis as the worklet: open above `open`, stay open while above `close`.
      if (db > (open ? p.close : p.open)) lastLoud = now
      const shouldOpen = p.always || now - lastLoud < 350
      if (shouldOpen !== open) {
        open = shouldOpen
        gate.gain.setTargetAtTime(open ? 1 : 0, ctx.currentTime, open ? 0.008 : 0.06)
      }
    }, 20)
    return gate
  }

  const proc: TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> = {
    name: 'lumen-mic',
    async init({ track, audioContext: ctx }) {
      teardown()
      const src = ctx.createMediaStreamSource(new MediaStream([track]))
      source = src
      const dest = ctx.createMediaStreamDestination()
      // Optional AI noise suppression in front of the gate (so the gate sees the cleaned signal).
      let input: AudioNode = src
      if (!useVoiceSettings.getState().aiNoiseSuppression) {
        useAiNoiseStatus.setState({ status: 'off', reason: null })
      } else if (aiFallback) {
        // Already failed on this join: the browser's filters are back on, so don't retry (no double processing).
      } else if (ctx.sampleRate !== 48000) {
        aiFallback = true
        useAiNoiseStatus.setState({ status: 'failed', reason: `Audio läuft mit ${ctx.sampleRate} Hz statt 48000 Hz.` })
      } else {
        try {
          const dn = await createDenoiser(ctx, track)
          if (source !== src) return dn.destroy()
          denoise = dn
          input = dn.output
          useAiNoiseStatus.setState({ status: 'active', reason: null })
        } catch (e) {
          console.warn('[voice] AI noise suppression unavailable', e)
          aiFallback = true
          useAiNoiseStatus.setState({ status: 'failed', reason: e instanceof Error ? e.message : String(e) })
        }
      }
      try {
        await loadGateWorklet(ctx)
        // Torn down (or re-initialised) while the worklet module was loading.
        if (source !== src) return
        const w = new AudioWorkletNode(ctx, 'lumen-gate', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
        port = w.port
        port.onmessage = (e: MessageEvent<{ db: number; open: boolean }>) => {
          micLevelDb = Math.max(-100, e.data.db)
          micGateOpen = e.data.open
        }
        port.postMessage(gateParams())
        activeGate = port
        // Rumble/handling noise out before the gate (OBS users put this in front with an EQ).
        const hp = ctx.createBiquadFilter()
        hp.type = 'highpass'
        hp.frequency.value = 80
        input.connect(hp).connect(w).connect(dest)
        node = w
      } catch (e) {
        if (source !== src) return
        console.warn('[voice] AudioWorklet unavailable, using timer gate', e)
        node = timerGate(ctx, input, dest)
      }
      proc.processedTrack = dest.stream.getAudioTracks()[0]
    },
    async restart(opts) {
      await proc.init(opts)
    },
    async destroy() {
      teardown()
      micLevelDb = -100
      micGateOpen = null
    },
  }
  return proc
}

function micTrack(): LocalAudioTrack | undefined {
  if (!room || !lk) return undefined
  return room.localParticipant.getTrackPublication(lk.Track.Source.Microphone)?.track as LocalAudioTrack | undefined
}

async function publishMic(r: Room) {
  if (!lk) return
  let pub: LocalTrackPublication | undefined
  try {
    pub = await r.localParticipant.setMicrophoneEnabled(true, captureOptions())
  } catch (e) {
    // Saved device unplugged → fall back to the system default once.
    const n = errorName(e)
    if ((n === 'NotFoundError' || n === 'OverconstrainedError') && captureOptions().deviceId)
      pub = await r.localParticipant.setMicrophoneEnabled(true, { ...captureOptions(), deviceId: undefined })
    else throw e
  }
  const track = pub?.track as LocalAudioTrack | undefined
  if (!track) return
  try {
    await track.setAudioContext(sharedAudioContext())
    await track.setProcessor(createMicProcessor())
    await fallbackIfAiFailed(track)
  } catch (e) {
    console.warn('[voice] mic processor unavailable', e)
    useAiNoiseStatus.setState({ status: 'failed', reason: `Mikrofon-Verarbeitung nicht verfügbar: ${e instanceof Error ? e.message : String(e)}` })
  }
}

/**
 * The AI filter failed after the mic was opened without the browser's NS/AGC (captureOptions skipped them):
 * restart the mic once so the browser's own filters take over instead of sending raw, quiet, noisy audio.
 */
async function fallbackIfAiFailed(t: LocalAudioTrack) {
  if (aiFallback) await t.restartTrack(captureOptions())
}

/** Mic is open when not muted/deafened and (voice activity mode or PTT held). */
async function applyMicGate() {
  const t = micTrack()
  if (!t) return
  const s = useCore.getState()
  const mode = useVoiceSettings.getState().mode
  const open = !s.selfMuted && !s.deafened && (mode === 'vad' || s.pttActive)
  try {
    if (open && t.isMuted) await t.unmute()
    else if (!open && !t.isMuted) await t.mute()
  } catch (e) {
    console.warn('[voice] mic gate', e)
  }
}

function effectiveVolume(userId: string): number {
  const s = useCore.getState()
  if (s.deafened) return 0
  const pref = useUserPrefs.getState()[userId]
  if (pref?.muted) return 0
  return ((pref?.volume ?? 100) / 100) * (useVoiceSettings.getState().outputVolume / 100)
}

function applyVolumes() {
  if (!room || !lk) return
  for (const p of room.remoteParticipants.values()) {
    const v = effectiveVolume(p.identity)
    p.setVolume(v, lk.Track.Source.Microphone)
    p.setVolume(v, lk.Track.Source.ScreenShareAudio)
  }
}

function visibleTrack(pub: TrackPublication | undefined): Track | undefined {
  if (!pub || pub.isMuted || !pub.track) return undefined
  return pub.track
}

function syncMedia() {
  if (!room || !lk) return
  const media: Record<string, ParticipantMedia> = {}
  const all: Participant[] = [room.localParticipant, ...room.remoteParticipants.values()]
  for (const p of all) {
    const camera = visibleTrack(p.getTrackPublication(lk.Track.Source.Camera))
    const screen = visibleTrack(p.getTrackPublication(lk.Track.Source.ScreenShare))
    if (camera || screen) media[p.identity] = { camera, screen }
  }
  useLive.setState({ media })
  syncBridged()
}

function bridgedOf(p: Participant): BridgedParticipant | null {
  const id = p.identity
  if (id.indexOf('bridge:') !== 0 || id.indexOf('bridge:hub:') === 0) return null
  let meta: { bridge?: unknown } = {}
  try {
    meta = (p.metadata ? JSON.parse(p.metadata) : null) ?? {}
  } catch {
    meta = {}
  }
  if (meta.bridge === 'hub') return null
  const kind = meta.bridge === 'discord' || (meta.bridge !== 'minecraft' && id.indexOf('bridge:dc:') === 0) ? 'discord' : 'minecraft'
  // no avatar here: only the gateway's voice state (validated https URL) carries one
  return { identity: id, name: p.name || id.slice(id.lastIndexOf(':') + 1), kind }
}

function syncBridged() {
  if (!room) return
  const list: BridgedParticipant[] = []
  for (const p of room.remoteParticipants.values()) {
    const b = bridgedOf(p)
    if (b) list.push(b)
  }
  list.sort((a, b) => a.name.localeCompare(b.name))
  const prev = useLive.getState().bridged
  const same =
    prev.length === list.length &&
    prev.every((b, i) => b.identity === list[i].identity && b.name === list[i].name && b.kind === list[i].kind)
  if (!same) useLive.setState({ bridged: list.length ? list : NO_BRIDGED })
}

function syncSpeakers(speakers: Participant[]) {
  const speaking: Record<string, boolean> = {}
  for (const p of speakers) speaking[p.identity] = true
  useLive.setState({ speaking })
}

/** Attach a (video) track to an element; returns a detach fn. */
export function attachTrack(track: Track, el: HTMLMediaElement): () => void {
  track.attach(el)
  return () => {
    track.detach(el)
  }
}

/* ------------------------------------------------------------------ errors */

function errorName(e: unknown): string {
  return e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : ''
}

function joinError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return 'Du hast keinen Zugriff auf diesen Sprachkanal.'
    if (e.status === 404) return 'Diesen Sprachkanal gibt es nicht mehr.'
    if (e.code === 'network') return 'Server nicht erreichbar.'
    if (e.status === 501 || e.status === 503) return 'Sprachchat ist auf diesem Server nicht eingerichtet.'
    return e.message || 'Sprachverbindung fehlgeschlagen.'
  }
  const msg = e instanceof Error ? e.message : ''
  if (/dynamically imported module|Failed to fetch/i.test(msg)) return 'Sprachmodul konnte nicht geladen werden.'
  return 'Sprachserver nicht erreichbar. Versuch es gleich nochmal.'
}

function micError(e: unknown): string {
  switch (errorName(e)) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Mikrofon-Zugriff verweigert – du bist nur als Zuhörer verbunden.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Kein Mikrofon gefunden – du bist nur als Zuhörer verbunden.'
    case 'NotReadableError':
      return 'Mikrofon wird von einer anderen App blockiert.'
    default:
      return 'Mikrofon konnte nicht gestartet werden.'
  }
}

function cameraError(e: unknown): string {
  switch (errorName(e)) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Kamera-Zugriff verweigert.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'Keine Kamera gefunden.'
    case 'NotReadableError':
      return 'Kamera wird von einer anderen App benutzt.'
    default:
      return 'Kamera konnte nicht gestartet werden.'
  }
}

/* ---------------------------------------------------------------- gateway */

const demoTimers = new Set<ReturnType<typeof setTimeout>>()

/**
 * Send a voice/call frame to the gateway. In demo mode (no gateway) the expected
 * server echo is simulated locally so the UI behaves the same.
 */
/** Remembers (per tab, survives reload) which voice channel this tab joined. */
const TAB_VOICE_KEY = 'lumen.tabVoice'
function rememberTabVoice(frame: ClientFrame) {
  try {
    if (frame.op === 'voice_join') sessionStorage.setItem(TAB_VOICE_KEY, frame.channel_id)
    else if (frame.op === 'voice_leave') sessionStorage.removeItem(TAB_VOICE_KEY)
  } catch {
    /* storage unavailable */
  }
}
let firstReadySeen = false

export function sendVoice(frame: ClientFrame): boolean {
  rememberTabVoice(frame)
  if (!isDemoMode()) return send(frame)
  const st = useStore.getState()
  const me = st.me?.id
  if (!me) return false
  const cur = st.voice[me]
  switch (frame.op) {
    case 'voice_join':
      dispatchLocal({
        op: 'voice_state_update',
        state: {
          user_id: me,
          channel_id: frame.channel_id,
          self_mute: frame.self_mute,
          self_deaf: frame.self_deaf,
          video: false,
          streaming: false,
          joined_at: Date.now(),
        },
      })
      break
    case 'voice_update':
      if (cur) {
        const { op: _op, ...patch } = frame
        void _op
        dispatchLocal({ op: 'voice_state_update', state: { ...cur, ...patch } })
      }
      break
    case 'voice_leave':
      if (cur) {
        dispatchLocal({ op: 'voice_state_remove', user_id: me, channel_id: cur.channel_id })
        if (st.calls[cur.channel_id] && !Object.values(useStore.getState().voice).some((v) => v.channel_id === cur.channel_id))
          dispatchLocal({ op: 'call_end', channel_id: cur.channel_id })
      }
      break
    case 'call_ring': {
      const dm = st.dms[frame.channel_id]
      if (!dm) break
      const call = { channel_id: frame.channel_id, started_by: me, started_at: Date.now(), ringing: dm.recipients.map((u) => u.id) }
      dispatchLocal({ op: 'call_update', call })
      // nobody answers in the preview – stop ringing after a while
      const t = setTimeout(() => {
        demoTimers.delete(t)
        if (useStore.getState().calls[call.channel_id]) dispatchLocal({ op: 'call_update', call: { ...call, ringing: [] } })
      }, 8000)
      demoTimers.add(t)
      break
    }
    case 'call_decline': {
      const call = st.calls[frame.channel_id]
      if (call) dispatchLocal({ op: 'call_update', call: { ...call, ringing: call.ringing.filter((id) => id !== me) } })
      break
    }
    default:
      return send(frame)
  }
  return true
}

function sendJoin() {
  const s = useCore.getState()
  if (!s.channelId) return
  sendVoice({ op: 'voice_join', channel_id: s.channelId, self_mute: s.selfMuted || s.deafened, self_deaf: s.deafened })
  if (s.video || s.streaming) sendVoice({ op: 'voice_update', video: s.video, streaming: s.streaming })
}

function sendUpdate() {
  const s = useCore.getState()
  if (s.state !== 'connected') return
  sendVoice({
    op: 'voice_update',
    self_mute: s.selfMuted || s.deafened,
    self_deaf: s.deafened,
    video: s.video,
    streaming: s.streaming,
  })
}

/* ------------------------------------------------------------ lifecycle */

function teardownRoom() {
  const r = room
  room = null
  aiFallback = false
  clearInterval(rttTimer)
  if (r) {
    r.removeAllListeners()
    void r.disconnect().catch(() => {})
  }
  audioEls.forEach((els) => els.forEach((el) => el.remove()))
  audioEls.clear()
  for (const key of [...levelTaps.keys()]) untapLevel(key)
  micLevelDb = -100
  micGateOpen = null
  useLive.setState({ speaking: {}, media: {}, bridged: NO_BRIDGED, quality: 'unknown', rtt: null })
}

function wire(r: Room, L: LiveKit) {
  const E = L.RoomEvent
  const mine = () => room === r
  const onMedia = () => mine() && syncMedia()

  r.on(E.ActiveSpeakersChanged, (speakers) => mine() && syncSpeakers(speakers))
    .on(E.ConnectionQualityChanged, (q, p) => {
      if (mine() && p.isLocal) useLive.setState({ quality: q as ConnectionQualityLevel })
    })
    .on(E.TrackSubscribed, (track: RemoteTrack, _pub, participant) => {
      if (!mine()) return
      if (track.kind === L.Track.Kind.Audio) {
        const el = track.attach()
        box().appendChild(el)
        const key = track.sid ?? participant.identity + track.source
        audioEls.set(key, [...(audioEls.get(key) ?? []), el])
        applyVolumes()
        tapLevel(key, track.mediaStreamTrack, participant.identity, track.source === L.Track.Source.Microphone)
      }
      syncMedia()
    })
    .on(E.TrackUnsubscribed, (track: RemoteTrack, _pub, participant) => {
      const key = track.sid ?? participant.identity + track.source
      track.detach().forEach((el) => el.remove())
      audioEls.get(key)?.forEach((el) => el.remove())
      audioEls.delete(key)
      untapLevel(key)
      onMedia()
    })
    .on(E.TrackMuted, onMedia)
    .on(E.TrackUnmuted, onMedia)
    .on(E.TrackPublished, onMedia)
    .on(E.TrackUnpublished, onMedia)
    .on(E.LocalTrackPublished, onMedia)
    .on(E.ParticipantConnected, () => {
      if (!mine()) return
      applyVolumes()
      syncMedia()
    })
    .on(E.ParticipantDisconnected, onMedia)
    .on(E.ParticipantNameChanged, () => mine() && syncBridged())
    .on(E.ParticipantMetadataChanged, () => mine() && syncBridged())
    .on(E.LocalTrackUnpublished, (pub: LocalTrackPublication) => {
      if (!mine()) return
      syncMedia()
      const s = useCore.getState()
      // e.g. "Freigabe beenden" in the OS/browser UI
      if (pub.source === L.Track.Source.ScreenShare && s.streaming && !swappingScreen) {
        useCore.setState({ streaming: false })
        sendUpdate()
      }
      if (pub.source === L.Track.Source.Camera && s.video) {
        useCore.setState({ video: false })
        sendUpdate()
      }
    })
    .on(E.Reconnecting, () => mine() && useCore.setState({ reconnecting: true }))
    .on(E.Reconnected, () => {
      if (!mine()) return
      useCore.setState({ reconnecting: false })
      syncMedia()
    })
    .on(E.MediaDevicesError, (e) => mine() && notify(micError(e)))
    .on(E.AudioPlaybackStatusChanged, () => {
      if (mine() && !r.canPlaybackAudio) {
        // Only resume if this room is still the active one when the user next clicks.
        const resume = () => void (mine() && r.startAudio().catch(() => {}))
        window.addEventListener('pointerdown', resume, { once: true })
      }
    })
    .on(E.Disconnected, (reason) => {
      if (!mine()) return
      // Same account joined this room from another device: LiveKit kicked us. Don't send voice_leave –
      // that would remove the *other* device's voice state.
      if (reason === L.DisconnectReason.DUPLICATE_IDENTITY) {
        dropLocal('Du bist jetzt auf einem anderen Gerät verbunden.')
        return
      }
      // Unexpected drop (server gone, kicked, network lost for too long)
      const ch = useCore.getState().channelId
      teardownRoom()
      if (ch) sendVoice({ op: 'voice_leave' })
      playSound('leave')
      useCore.setState({
        state: 'error',
        error: 'Verbindung zum Sprachserver verloren.',
        reconnecting: false,
        video: false,
        streaming: false,
      })
    })
}

async function join(channelId: string): Promise<void> {
  const cur = useCore.getState()
  if (cur.channelId === channelId && (cur.state === 'connected' || cur.state === 'connecting')) return
  const seq = ++joinSeq
  // Switching channels: tell the gateway we left, so a failed join can't leave a stale voice state.
  if (cur.channelId && cur.channelId !== channelId && (cur.state === 'connected' || cur.state === 'connecting')) {
    sendVoice({ op: 'voice_leave' })
  }
  teardownRoom()
  useCore.setState({
    channelId,
    state: 'connecting',
    error: null,
    reconnecting: false,
    video: false,
    streaming: false,
    pttActive: false,
  })
  // Create/resume the audio context inside the click gesture.
  sharedAudioContext()
  if (isDemoMode()) {
    // Preview mode: no media server, just mirror the voice state locally.
    useCore.setState({ state: 'connected' })
    baselineMembers()
    sendJoin()
    playSound('join')
    return
  }
  try {
    const [L, tok] = await Promise.all([
      loadLiveKit(),
      rest<{ url: string; token: string }>('POST', '/voice/token', { room: channelId }),
    ])
    if (seq !== joinSeq) return
    lk = L
    aiFallback = false
    const st = useVoiceSettings.getState()
    const r = new L.Room({
      adaptiveStream: true,
      dynacast: true,
      webAudioMix: { audioContext: sharedAudioContext() },
      audioCaptureDefaults: captureOptions(st),
      audioOutput: st.outputDeviceId && st.outputDeviceId !== 'default' ? { deviceId: st.outputDeviceId } : undefined,
      videoCaptureDefaults: {
        deviceId: st.videoDeviceId || undefined,
        resolution: L.VideoPresets.h1080.resolution,
      },
      publishDefaults: {
        dtx: true,
        red: true,
        // "Nitro free": HD streams for everyone, 1080p+ at 60 fps.
        videoEncoding: L.VideoPresets.h1080.encoding,
        screenShareEncoding: { maxBitrate: 8_000_000, maxFramerate: 60 },
      },
    })
    room = r
    wire(r, L)
    await r.connect(tok.url, tok.token)
    if (seq !== joinSeq || room !== r) {
      r.removeAllListeners()
      void r.disconnect()
      return
    }
    try {
      await publishMic(r)
    } catch (e) {
      notify(micError(e))
      useCore.setState({ selfMuted: true })
    }
    if (seq !== joinSeq || room !== r) return
    useCore.setState({ state: 'connected' })
    baselineMembers()
    await applyMicGate()
    applyVolumes()
    syncMedia()
    sendJoin()
    playSound('join')
    clearInterval(rttTimer)
    rttTimer = setInterval(() => {
      if (room !== r) return
      const rtt = r.engine?.client?.rtt
      useLive.setState({ rtt: typeof rtt === 'number' && rtt > 0 ? Math.round(rtt) : null })
    }, 2000)
  } catch (e) {
    if (seq !== joinSeq) return
    console.warn('[voice] join failed', e)
    teardownRoom()
    useCore.setState({ state: 'error', error: joinError(e) })
  }
}

function leave() {
  joinSeq++
  const s = useCore.getState()
  if (s.state === 'connected' || s.state === 'connecting') {
    sendVoice({ op: 'voice_leave' })
    if (s.state === 'connected') playSound('leave')
  }
  teardownRoom()
  useCore.setState({
    channelId: null,
    state: 'idle',
    error: null,
    reconnecting: false,
    video: false,
    streaming: false,
    pttActive: false,
  })
}

/** Leave locally without telling the gateway (e.g. voice state moved to another device). */
function dropLocal(reason?: string) {
  joinSeq++
  teardownRoom()
  useCore.setState({ channelId: null, state: 'idle', error: null, video: false, streaming: false, pttActive: false })
  if (reason) notify(reason)
}

function toggleMute() {
  const s = useCore.getState()
  if (s.deafened) {
    useCore.setState({ deafened: false, selfMuted: false })
    playSound('unmute')
  } else {
    useCore.setState({ selfMuted: !s.selfMuted })
    playSound(s.selfMuted ? 'unmute' : 'mute')
  }
  persistSelf()
  void applyMicGate()
  applyVolumes()
  sendUpdate()
}

function toggleDeafen() {
  const s = useCore.getState()
  useCore.setState({ deafened: !s.deafened })
  playSound(s.deafened ? 'undeafen' : 'deafen')
  persistSelf()
  void applyMicGate()
  applyVolumes()
  sendUpdate()
}

async function toggleVideo() {
  const s = useCore.getState()
  if (s.state === 'connected' && isDemoMode()) return notify('Kamera ist im Vorschau-Modus nicht verfügbar.')
  if (s.state !== 'connected' || !room) {
    notify('Tritt zuerst einem Sprachkanal bei.')
    return
  }
  const next = !s.video
  try {
    const id = useVoiceSettings.getState().videoDeviceId
    const resolution = lk?.VideoPresets.h1080.resolution
    try {
      await room.localParticipant.setCameraEnabled(next, next ? { deviceId: id || undefined, resolution } : undefined)
    } catch (e) {
      const n = errorName(e)
      if (!next || !id || (n !== 'NotFoundError' && n !== 'OverconstrainedError')) throw e
      await room.localParticipant.setCameraEnabled(true, { resolution })
    }
    useCore.setState({ video: next })
    syncMedia()
    sendUpdate()
  } catch (e) {
    notify(cameraError(e))
  }
}

/** 1440p60, but never above the display's native size (LiveKit's `ideal` constraint would upscale). */
function browserShareResolution() {
  const dpr = window.devicePixelRatio || 1
  const w = Math.round(window.screen.width * dpr) || 2560
  const h = Math.round(window.screen.height * dpr) || 1440
  const k = Math.min(1, 2560 / w, 1440 / h)
  return { width: Math.round(w * k), height: Math.round(h * k), frameRate: 60 }
}

let desktopShare: ScreenShareHandle | null = null

/** Set while a running share is swapped for a new one, so the unpublish isn't taken as "stopped". */
let swappingScreen = false

/** Picks a source and goes live; with `replace`, swaps the running share for the new pick. */
async function startDesktopScreen(r: Room, replace = false) {
  const sel = await pickScreenSource(replace)
  const still = () => room === r && useCore.getState().state === 'connected'
  if (!sel || !still() || useCore.getState().streaming !== replace) return
  swappingScreen = replace
  try {
    if (replace) {
      desktopShare?.stop()
      desktopShare = null
    }
    const L = lk ?? (await loadLiveKit())
    const handle = await startDesktopShare(r, L, sel, () => room === r)
    if (!still()) return handle.stop()
    desktopShare?.stop()
    desktopShare = handle
    useCore.setState({ streaming: true })
    syncMedia()
    sendUpdate()
  } catch (e) {
    console.warn('[voice] screen share failed', e)
    if (replace && room === r) {
      useCore.setState({ streaming: false })
      syncMedia()
      sendUpdate()
    }
    const n = errorName(e)
    notify(
      n === 'NotAllowedError' || n === 'NotFoundError' || n === 'AbortError'
        ? 'Die gewählte Quelle ist nicht mehr verfügbar.'
        : 'Bildschirmübertragung konnte nicht gestartet werden.',
    )
  } finally {
    swappingScreen = false
  }
}

/** Browser: pick a new window/tab/screen and swap it into the running share; cancelling keeps the old one. */
async function changeBrowserScreen(r: Room) {
  const L = lk ?? (await loadLiveKit())
  const pub = r.localParticipant.getTrackPublication(L.Track.Source.ScreenShare)
  if (!pub?.track) return
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { ...browserShareResolution(), frameRate: { ideal: 60, max: 60 } },
      audio: true,
      selfBrowserSurface: 'exclude',
      systemAudio: 'include',
    } as DisplayMediaStreamOptions)
  } catch (e) {
    const n = errorName(e)
    if (n !== 'NotAllowedError' && n !== 'AbortError') notify('Quelle konnte nicht gewechselt werden.')
    return
  }
  const video = stream.getVideoTracks()[0]
  const audio = stream.getAudioTracks()[0]
  if (room !== r || !useCore.getState().streaming || !video) return stream.getTracks().forEach((t) => t.stop())
  video.contentHint = 'motion'
  await pub.track.replaceTrack(video, { userProvidedTrack: false })
  const audioPub = r.localParticipant.getTrackPublication(L.Track.Source.ScreenShareAudio)
  if (audio && audioPub?.track) await audioPub.track.replaceTrack(audio, { userProvidedTrack: false })
  else if (audio) await r.localParticipant.publishTrack(audio, { source: L.Track.Source.ScreenShareAudio, name: 'screen-audio', dtx: false })
  else if (audioPub?.track) await r.localParticipant.unpublishTrack(audioPub.track, true)
}

/** While streaming: switch to another source (and, in the desktop app, another quality) without stopping. */
async function changeScreen() {
  const s = useCore.getState()
  if (s.state !== 'connected' || !s.streaming || !room) return
  if (screenBridge()) return startDesktopScreen(room, true)
  return changeBrowserScreen(room)
}

async function toggleScreen() {
  const s = useCore.getState()
  if (s.state === 'connected' && isDemoMode()) return notify('Bildschirmübertragung ist im Vorschau-Modus nicht verfügbar.')
  if (s.state !== 'connected' || !room) {
    notify('Tritt zuerst einem Sprachkanal bei.')
    return
  }
  const next = !s.streaming
  if (!next) {
    desktopShare?.stop()
    desktopShare = null
  }
  // Desktop app: own picker with thumbnails, "Alle Bildschirme" and quality (lib/screenshare.ts).
  if (next && screenBridge()) return startDesktopScreen(room)
  try {
    await room.localParticipant.setScreenShareEnabled(
      next,
      next
        ? {
            audio: true,
            selfBrowserSurface: 'exclude',
            systemAudio: 'include',
            contentHint: 'motion',
            resolution: browserShareResolution(),
          }
        : undefined,
    )
    useCore.setState({ streaming: next })
    syncMedia()
    sendUpdate()
  } catch (e) {
    const n = errorName(e)
    // user cancelled the picker → silent
    if (n === 'NotAllowedError' || n === 'AbortError') return
    notify('Bildschirmübertragung konnte nicht gestartet werden.')
  }
}

/* ---------------------------------------------------- settings → live room */

let prevSettings = useVoiceSettings.getState()
useVoiceSettings.subscribe((s) => {
  const p = prevSettings
  prevSettings = s
  configureSounds({ volume: s.soundVolume, outputDeviceId: s.outputDeviceId })
  pushGateParams()
  if (s.outputVolume !== p.outputVolume) applyVolumes()
  if (s.mode !== p.mode) {
    useCore.setState({ pttActive: false })
    void applyMicGate()
  }
  if (s.mode !== p.mode || s.pttKey?.code !== p.pttKey?.code) registerDesktopPtt()
  if (!room) return
  if (s.outputDeviceId !== p.outputDeviceId)
    void room.switchActiveDevice('audiooutput', s.outputDeviceId || 'default').catch(() => {})
  if (s.videoDeviceId !== p.videoDeviceId && s.videoDeviceId)
    void room.switchActiveDevice('videoinput', s.videoDeviceId).catch(() => notify('Kamera konnte nicht gewechselt werden.'))
  const constraintsChanged =
    s.noiseSuppression !== p.noiseSuppression ||
    s.aiNoiseSuppression !== p.aiNoiseSuppression ||
    s.aiNoiseModel !== p.aiNoiseModel ||
    s.echoCancellation !== p.echoCancellation ||
    s.autoGainControl !== p.autoGainControl
  if (s.inputDeviceId !== p.inputDeviceId || constraintsChanged) {
    const t = micTrack()
    // A changed AI setting gets a fresh try (the previous failure may not apply any more).
    if (constraintsChanged) aiFallback = false
    if (t)
      void t
        .restartTrack(captureOptions(s))
        .then(() => fallbackIfAiFailed(t))
        .then(() => applyMicGate())
        .catch((e) => notify(micError(e)))
  }
})

/* ---------------------------------------------------------- push-to-talk */

let pttCapture = false
/** Settings page sets this while capturing a new keybind so PTT doesn't fire. */
export function setPttCaptureActive(on: boolean) {
  pttCapture = on
}
let pttReleaseTimer: ReturnType<typeof setTimeout> | undefined

function setPtt(down: boolean) {
  const s = useCore.getState()
  clearTimeout(pttReleaseTimer)
  if (down) {
    if (!s.pttActive) {
      useCore.setState({ pttActive: true })
      void applyMicGate()
    }
  } else if (s.pttActive) {
    pttReleaseTimer = setTimeout(() => {
      useCore.setState({ pttActive: false })
      void applyMicGate()
    }, useVoiceSettings.getState().pttReleaseMs)
  }
}

function pttMatches(code: string) {
  const st = useVoiceSettings.getState()
  return !pttCapture && st.mode === 'ptt' && !!st.pttKey && st.pttKey.code === code
}

function isTextTarget(t: EventTarget | null) {
  const el = t as HTMLElement | null
  if (!el) return false
  return el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
}
/** keys that would insert text when typing in a field */
const producesText = (code: string) => /^(Key|Digit|Numpad\d|Space|Minus|Equal|Bracket|Semicolon|Quote|Backquote|Comma|Period|Slash|Backslash|IntlBackslash)/.test(code)

export function mouseButtonCode(button: number): string | null {
  return button === 3 ? 'Mouse4' : button === 4 ? 'Mouse5' : button === 1 ? 'Mouse3' : null
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (e.repeat || !pttMatches(e.code)) return
    if (isTextTarget(e.target) && producesText(e.code)) return
    setPtt(true)
  })
  window.addEventListener('keyup', (e) => {
    if (pttMatches(e.code)) setPtt(false)
  })
  window.addEventListener('mousedown', (e) => {
    const c = mouseButtonCode(e.button)
    if (c && pttMatches(c)) setPtt(true)
  })
  window.addEventListener('mouseup', (e) => {
    const c = mouseButtonCode(e.button)
    if (c && pttMatches(c)) setPtt(false)
  })
  const release = () => {
    // Global desktop hotkey keeps working in the background.
    if (desktopPttUnregister) return
    clearTimeout(pttReleaseTimer)
    if (useCore.getState().pttActive) {
      useCore.setState({ pttActive: false })
      void applyMicGate()
    }
  }
  window.addEventListener('blur', release)
  document.addEventListener('visibilitychange', () => document.hidden && release())
}

interface DesktopBridge {
  registerPttHotkey?: (code: string, onChange: (pressed: boolean) => void) => (() => void) | void
  unregisterPttHotkey?: () => void
}
let desktopPttUnregister: (() => void) | null = null

function registerDesktopPtt() {
  const bridge = (window as unknown as { lumenDesktop?: DesktopBridge }).lumenDesktop
  if (!bridge?.registerPttHotkey) return
  desktopPttUnregister?.()
  desktopPttUnregister = null
  const st = useVoiceSettings.getState()
  if (st.mode !== 'ptt' || !st.pttKey) return
  try {
    const un = bridge.registerPttHotkey(st.pttKey.code, (pressed) => setPtt(pressed))
    desktopPttUnregister = () => {
      if (typeof un === 'function') un()
      else bridge.unregisterPttHotkey?.()
    }
  } catch (e) {
    console.warn('[voice] desktop PTT hotkey failed', e)
  }
}
if (typeof window !== 'undefined') registerDesktopPtt()

/* ------------------------------------------- gateway state watchers (sounds etc.) */

let members = new Set<string>()
let suppressUntil = 0

function othersInMyChannel(): Set<string> {
  const { channelId } = useCore.getState()
  const me = myId()
  const out = new Set<string>()
  if (!channelId) return out
  for (const v of Object.values(useStore.getState().voice)) if (v.channel_id === channelId && v.user_id !== me) out.add(v.user_id)
  return out
}
function baselineMembers() {
  members = othersInMyChannel()
}

useStore.subscribe((s, prev) => {
  // Logout → drop the room.
  if (prev.me && !s.me) {
    if (room || useCore.getState().state !== 'idle') dropLocal()
    return
  }
  // Gateway reconnected: re-announce our voice state (15 s grace might have expired).
  if (s.conn === 'online' && prev.conn !== 'online') {
    suppressUntil = Date.now() + 2000
    if (useCore.getState().state === 'connected') setTimeout(sendJoin, 0)
    // First READY after a page reload: the gateway still holds this tab's old voice state (15 s grace),
    // but the reloaded page isn't in the room → leave, so no ghost stays in the channel.
    if (!firstReadySeen) {
      firstReadySeen = true
      let tabChannel: string | null = null
      try {
        tabChannel = sessionStorage.getItem(TAB_VOICE_KEY)
      } catch {
        /* storage unavailable */
      }
      const mine = s.me ? s.voice[s.me.id] : undefined
      if (tabChannel && mine?.channel_id === tabChannel && useCore.getState().state === 'idle') {
        sendVoice({ op: 'voice_leave' })
      } else if (tabChannel) {
        rememberTabVoice({ op: 'voice_leave' })
      }
    }
  }
  if (s.voice === prev.voice) return
  const core = useCore.getState()
  if (core.state !== 'connected' || !core.channelId) return

  // My voice state moved to another channel (joined from another device) → leave locally.
  const me = s.me?.id
  if (me) {
    const before = prev.voice[me]
    const after = s.voice[me]
    if (before?.channel_id === core.channelId && after && after.channel_id !== core.channelId) {
      dropLocal('Du bist jetzt woanders mit einem Sprachkanal verbunden.')
      return
    }
  }

  const next = othersInMyChannel()
  if (Date.now() < suppressUntil) {
    members = next
    return
  }
  let joined = false
  let left = false
  next.forEach((id) => !members.has(id) && (joined = true))
  members.forEach((id) => !next.has(id) && (left = true))
  members = next
  if (joined) playSound('userJoin')
  else if (left) playSound('userLeave')
})

/* --------------------------------------------------------------------- hook */

export interface VoiceMember {
  identity: string
  speaking: boolean
  muted: boolean
  isLocal: boolean
}

/** Shared voice connection (one per app, like Discord). */
export function useVoice() {
  const core = useCore(
    useShallow((s) => ({
      channelId: s.channelId,
      state: s.state,
      error: s.error,
      selfMuted: s.selfMuted,
      deafened: s.deafened,
      video: s.video,
      streaming: s.streaming,
    })),
  )
  const voice = useStore((s) => s.voice)
  const me = useStore((s) => s.me?.id)
  // Legacy field for older callers (ChannelSidebar) – prefer store.voice + useSpeaking.
  const members = useMemo<VoiceMember[]>(
    () =>
      core.channelId
        ? Object.values(voice)
            .filter((v) => v.channel_id === core.channelId)
            .sort((a, b) => a.joined_at - b.joined_at)
            .map((v) => ({
              identity: v.bridge?.name ?? useStore.getState().users[v.user_id]?.username ?? v.user_id,
              speaking: !!useLive.getState().speaking[v.user_id],
              muted: v.self_mute || v.self_deaf,
              isLocal: v.user_id === me,
            }))
        : [],
    [core.channelId, voice, me],
  )
  return {
    channelId: core.channelId,
    state: core.state,
    /** @deprecated alias of `state` */
    status: core.state,
    error: core.error,
    muted: core.selfMuted || core.deafened,
    deafened: core.deafened,
    video: core.video,
    streaming: core.streaming,
    members,
    join,
    leave,
    toggleMute,
    toggleDeafen,
    toggleVideo,
    toggleScreen,
    changeScreen,
  }
}

/** Non-hook access for event handlers outside React. */
export const voiceActions = { join, leave, toggleMute, toggleDeafen, toggleVideo, toggleScreen, changeScreen }
export const getVoiceState = () => useCore.getState()
