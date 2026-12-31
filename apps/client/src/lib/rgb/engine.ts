// Lighting engine: keeps the "Licht" settings (this device only), renders the chosen effect for
// every LampArray device and sends the frames to the desktop app. Runs app-wide, not only while
// the settings page is open. Whenever Lumen stops driving the lamps it asks the helper to hand
// them back to the keyboard's own effect ("restore").

import { pingsAll } from '../everyone'
import { create } from 'zustand'
import { mentions } from '../../components/Markdown'
import { onFrame } from '../connection'
import { isIgnored } from '../ignored'
import { load, save } from '../storage'
import { screenBridge } from '../screenshare'
import { useStore } from '../store'
import { someoneSpeaking } from '../voice'
import { audioError, feedAudio, readAudio, startAudio, stopAudio, useAudioInput } from './audio'
import { mcBridge, rgbBridge } from './bridge'
import type { HardwareEffect, RgbDevice, RgbEvent } from './bridge'
import { DEFAULT_EFFECT, effectInfo, hexToRgb, newEffectState, press, render } from './effects'
import type { EffectInputs, EffectSettings, EffectState } from './effects'
import { hidUsage, layoutOf } from './layout'
import { currentFeed, feedMinecraft, useMinecraft } from './minecraft'
import type { Layout } from './layout'
import { capturing, sampleScreen, startCapture, stopCapture } from './screen'

// One frame every 40 ms: about what the keyboard takes for a full frame (≈ 39 ms over cable and
// receiver). Rendering faster only makes the helper skip frames, which looks like stutter.
const FRAME_MS = 40

export interface LightProfile {
  id: string
  name: string
  settings: EffectSettings
}

export interface LightPrefs {
  /** Lumen drives the lamps */
  on: boolean
  /** 0..100 */
  brightness: number
  settings: EffectSettings
  profiles: LightProfile[]
  /** flash on @mentions and incoming calls */
  events: boolean
  /** device ids Lumen leaves alone */
  disabled: string[]
  /** last screen/window for Spiel-Licht (X11 source id) */
  screenSource: string | null
  /** LED colour correction (gamma): dark and mid tones look like on screen */
  ledGamma: boolean
  /** Pomodoro start, ms since epoch */
  timerStart: number | null
}

const KEY = 'lumen.rgb'
const stored = load<Partial<LightPrefs>>(KEY, {})
export const useLight = create<LightPrefs>(() => ({
  on: false,
  brightness: 100,
  profiles: [],
  events: true,
  disabled: [],
  screenSource: null,
  ledGamma: true,
  timerStart: null,
  ...stored,
  settings: { ...DEFAULT_EFFECT, ...stored.settings, audioGains: { ...DEFAULT_EFFECT.audioGains, ...stored.settings?.audioGains }, mc: { ...DEFAULT_EFFECT.mc, ...stored.settings?.mc } },
}))
// Effects that no longer exist (older versions) fall back to the default.
if (effectInfo(useLight.getState().settings.effect).id !== useLight.getState().settings.effect) useLight.setState({ settings: { ...useLight.getState().settings, effect: DEFAULT_EFFECT.effect } })
useLight.subscribe((s) => save(KEY, s))

export interface LightDevices {
  devices: RgbDevice[]
  error: string | null
  loaded: boolean
}
export const useLightDevices = create<LightDevices>(() => ({ devices: [], error: null, loaded: false }))

/** Frames per second the keyboard really receives (from the helper), per device id. */
export const useLightStats = create<{ fps: Record<string, number>; at: number }>(() => ({ fps: {}, at: 0 }))

/* ------------------------------------------------------------------ state */

interface Running {
  layout: Layout
  state: EffectState
  out: Float32Array
  smooth: Float32Array | null
  bytes: Uint8Array
}

const running = new Map<string, Running>()
/** Latest frame per device (0..255 sRGB per lamp, before LED correction) for the preview. */
export const latestFrame = new Map<string, Uint8Array>()
let timer: ReturnType<typeof setInterval> | null = null
let previewers = 0
let flash: { color: [number, number, number]; until: number; start: number } | null = null
let ringing = false
let watching = ''
let audioKey: string | null = null
let audioRetry = 0
let helperKeys = false
// null: unknown after a reload, so the first frame tells the desktop app either way.
let mcListening: boolean | null = null

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'))
// LEDs are linear: without correction everything above black looks too bright and washed out.
const GAMMA = Array.from({ length: 256 }, (_, i) => Math.round(255 * (i / 255) ** 2))

function prepared(d: RgbDevice): Running {
  let r = running.get(d.id)
  const layout = layoutOf(d)
  if (!r || r.layout !== layout) {
    r = { layout, state: newEffectState(), out: new Float32Array(layout.lamps.length * 3), smooth: null, bytes: new Uint8Array(layout.lamps.length * 3) }
    running.set(d.id, r)
  }
  return r
}

/** Starts/stops the live inputs the current effect needs (keys, CPU, audio). */
function syncInputs(active: boolean) {
  const { settings } = useLight.getState()
  const need = active ? effectInfo(settings.effect).needs : undefined
  const want = `${need === 'keys'}|${need === 'sys'}`
  if (want !== watching) {
    watching = want
    void rgbBridge()
      ?.watch({ keys: need === 'keys', sys: need === 'sys' })
      .catch(() => {})
  }
  // Minecraft live: the receiver for the mod only runs while the effect really drives the keyboard.
  const mc = need === 'minecraft' && useLight.getState().on
  if (mc !== mcListening) {
    mcListening = mc
    void mcBridge()
      ?.enable(mc)
      .then((st) => useMinecraft.setState(st))
      .catch(() => {})
  }
  const key = need === 'audio' ? `${settings.audioSource}|${settings.audioApp}` : null
  // A music app that stopped playing (its stream is gone) is retried every few seconds.
  const retry = key !== null && settings.audioSource === 'app' && useAudioInput.getState().state === 'error' && performance.now() - audioRetry > 5000
  if (key !== audioKey || retry) {
    audioKey = key
    audioRetry = performance.now()
    if (key === null) stopAudio()
    else void startAudio(settings.audioSource, settings.audioApp)
  }
}

let sys: { cpu: number | null; temp: number | null } = { cpu: null, temp: null }

function inputs(settings: EffectSettings): EffectInputs {
  const audio = audioKey !== null ? readAudio(settings.audioGains[settings.audioSource] ?? 100) : null
  return {
    audio: audio?.bands ?? null,
    level: audio?.level ?? 0,
    cpu: sys.cpu,
    temp: sys.temp,
    timerStart: useLight.getState().timerStart,
    speaking: someoneSpeaking(useStore.getState().me?.id),
    now: new Date(),
    mc: settings.effect === 'mclive' ? currentFeed(performance.now() / 1000) : null,
  }
}

function tick() {
  const { on, brightness, settings, disabled, events, ledGamma } = useLight.getState()
  const { devices } = useLightDevices.getState()
  syncInputs(true)
  const t = performance.now() / 1000
  const frames: Record<string, string> = {}
  const gain = Math.max(0, Math.min(100, brightness)) / 100
  const inp = inputs(settings)
  for (const d of devices) {
    if (!d.lamps.length) continue
    const r = prepared(d)
    const { out, layout } = r
    let fromScreen = false
    if (settings.effect === 'screen') {
      fromScreen = sampleScreen(settings, layout, out, r.smooth)
      if (fromScreen) (r.smooth ??= new Float32Array(out.length)).set(out)
    }
    if (!fromScreen) render(settings, layout, r.state, t, out, inp)
    // Lumen events on top: a few pulses in the event colour.
    if (events && (flash || ringing)) {
      const f = flash && t < flash.until ? flash : ringing ? { color: [34, 197, 94] as [number, number, number], start: 0 } : null
      if (f) {
        const k = Math.abs(Math.sin((t - f.start) * Math.PI * 2)) * 0.85
        for (let i = 0; i < out.length; i++) out[i] += (f.color[i % 3] - out[i]) * k
      }
    }
    const bytes = r.bytes
    let hex = ''
    for (let i = 0; i < out.length; i++) {
      const v = Math.round(out[i])
      bytes[i] = v < 0 ? 0 : v > 255 ? 255 : v
      hex += HEX[Math.round((ledGamma ? GAMMA[bytes[i]] : bytes[i]) * gain)]
    }
    latestFrame.set(d.id, bytes)
    if (on && !disabled.includes(d.id)) frames[d.id] = hex
  }
  if (flash && t >= flash.until) flash = null
  if (on && Object.keys(frames).length) rgbBridge()?.sendFrames(frames)
}

function updateLoop() {
  const want = useLight.getState().on || previewers > 0
  if (want && !timer) timer = setInterval(tick, FRAME_MS)
  else if (!want && timer) {
    clearInterval(timer)
    timer = null
    syncInputs(false)
  }
}

/** The preview keeps the effect loop running while it is visible (even with Lumen-Licht off). */
export function holdPreviewLoop() {
  previewers++
  updateLoop()
  return () => {
    previewers--
    updateLoop()
  }
}

/* ---------------------------------------------------------------- actions */

/** Turns Lumen-Licht on or off. Off hands every lamp back to the keyboard's own effect. */
export async function setLightOn(on: boolean) {
  useLight.setState({ on })
  updateLoop()
  if (on) {
    if (!useLightDevices.getState().loaded) await refreshDevices()
    if (useLight.getState().settings.effect === 'screen' && !capturing()) await startScreenSync(useLight.getState().screenSource).catch(() => {})
    return
  }
  stopCapture()
  await rgbBridge()?.restore()
}

/** "Mein Tastatur-Setup wiederherstellen": stop everything and restore every device. */
export async function restoreAll() {
  useLight.setState({ on: false })
  updateLoop()
  stopCapture()
  stopAudio()
  audioKey = null
  watching = ''
  await rgbBridge()?.restore()
  await refreshDevices()
}

export function updateSettings(patch: Partial<EffectSettings>) {
  const prev = useLight.getState().settings
  const settings = { ...prev, ...patch }
  useLight.setState({ settings })
  if (patch.effect && patch.effect !== prev.effect) {
    for (const r of running.values()) r.state = newEffectState()
    if (patch.effect !== 'screen') stopCapture()
  }
}

/** Picks an effect; Lumen-Licht switches on with it (that is what a click on an effect means). */
export async function chooseEffect(effect: EffectSettings['effect']) {
  updateSettings({ effect })
  if (effect === 'pomodoro' && !useLight.getState().timerStart) useLight.setState({ timerStart: Date.now() })
  if (effect === 'screen') return startScreenSync(useLight.getState().screenSource)
  if (!useLight.getState().on) await setLightOn(true)
}

export async function setDeviceEnabled(id: string, enabled: boolean) {
  const disabled = useLight.getState().disabled.filter((d) => d !== id)
  useLight.setState({ disabled: enabled ? disabled : [...disabled, id] })
  if (!enabled) await rgbBridge()?.restore(id)
}

/** Spiel-Licht: captures `sourceId` (null = the whole first screen) and turns Lumen-Licht on. */
export async function startScreenSync(sourceId: string | null) {
  useLight.setState({ screenSource: sourceId })
  updateSettings({ effect: 'screen' })
  if (!useLight.getState().on) await setLightOn(true)
  if (capturing()) return
  try {
    await startCapture(sourceId)
  } catch (e) {
    // The remembered window is gone (closed game): take the whole screen instead.
    if (!sourceId || !screenBridge()) throw e
    useLight.setState({ screenSource: null })
    await startCapture(null)
  }
}

export async function refreshDevices(rescan = false) {
  const b = rgbBridge()
  if (!b) return
  try {
    const list = await b.list(rescan)
    useLightDevices.setState({ ...list, loaded: true })
  } catch (e) {
    useLightDevices.setState({ error: e instanceof Error ? e.message : String(e), loaded: true })
  }
}

/** Volatile ASUS hardware effect: Lumen stops and the keyboard runs the effect itself. */
export async function applyHardwareEffect(opts: HardwareEffect) {
  useLight.setState({ on: false })
  updateLoop()
  stopCapture()
  await rgbBridge()?.hardwareEffect(opts)
  await refreshDevices()
}

/** Writes the keyboard's current effect into its flash memory. Only from the confirmed button. */
export async function saveToKeyboard(id: string) {
  await rgbBridge()?.saveToFlash(id)
  await refreshDevices()
}

export async function confirmReplugged(id: string) {
  await rgbBridge()?.confirmReplugged(id)
  await refreshDevices()
}

/* -------------------------------------------------------------- profiles */

export function saveProfile(name: string) {
  const { profiles, settings } = useLight.getState()
  const existing = profiles.find((p) => p.name === name)
  const profile = { id: existing?.id ?? crypto.randomUUID(), name, settings: structuredClone(settings) }
  useLight.setState({ profiles: existing ? profiles.map((p) => (p.id === existing.id ? profile : p)) : [...profiles, profile] })
}

export function loadProfile(id: string) {
  const p = useLight.getState().profiles.find((x) => x.id === id)
  if (p) updateSettings({ ...DEFAULT_EFFECT, ...structuredClone(p.settings) })
}

export function deleteProfile(id: string) {
  useLight.setState({ profiles: useLight.getState().profiles.filter((p) => p.id !== id) })
}

/* ------------------------------------------------------------------ boot */

let booted = false

function pressAll(key: number) {
  const s = useLight.getState().settings
  const t = performance.now() / 1000
  for (const d of useLightDevices.getState().devices) {
    const r = running.get(d.id)
    if (r) press(r.state, r.layout, key, t, s)
  }
}

function onEvent(e: RgbEvent) {
  if (e.event === 'keys') {
    helperKeys = true
    for (const k of e.keys) pressAll(k)
  } else if (e.event === 'sys') sys = { cpu: e.cpu, temp: e.temp }
  else if (e.event === 'stats') useLightStats.setState({ fps: e.fps, at: Date.now() })
  else if (e.event === 'audio') {
    if (e.pcm) feedAudio(e.pcm)
    // The source is gone (app closed): shown in the UI, retried when the source changes.
    else if (e.error) audioError(e.error)
  }
}

/** Called once at app start (desktop app only). */
export function bootLight() {
  const b = rgbBridge()
  if (!b || booted) return
  booted = true
  b.onDevices((list) => useLightDevices.setState({ ...list, loaded: true }))
  b.onEvent(onEvent)
  const mc = mcBridge()
  if (mc) {
    mc.onState(feedMinecraft)
    mc.onStatus((st) => useMinecraft.setState(st))
    // After a reload with Lumen-Licht off the loop does not run: stop a receiver left running.
    if (!useLight.getState().on) {
      mcListening = false
      void mc
        .enable(false)
        .then((st) => useMinecraft.setState(st))
        .catch(() => {})
    }
  }
  const prefs = useLight.getState()
  // Without Lumen-Licht on there is no reason to start the helper at all.
  if (prefs.on) {
    void refreshDevices()
    updateLoop()
    // Spiel-Licht: the whole screen starts without asking on X11; Wayland asks the system once.
    if (prefs.settings.effect === 'screen') void startScreenSync(prefs.screenSource).catch(() => {})
  }

  // Typing effects: the helper reports presses on the keyboard itself (also while Lumen is in the
  // background). Before the first such report, presses inside Lumen still count.
  addEventListener(
    'keydown',
    (e) => {
      if (e.repeat || helperKeys || effectInfo(useLight.getState().settings.effect).needs !== 'keys') return
      const key = hidUsage(e.code)
      if (key) pressAll(key)
    },
    true,
  )

  // Lumen events: @mention pulses purple, an incoming call green while it rings.
  onFrame((f) => {
    if (f.op !== 'message_create' || !useLight.getState().events) return
    const { me, friends } = useStore.getState()
    const m = f.message
    if (!me || m.author.id === me.id || friends[m.author.id]?.kind === 'blocked' || isIgnored(m.author.id)) return
    if (mentions(m.content, me.username) || m.reply_to?.author.id === me.id || pingsAll(m)) {
      const t = performance.now() / 1000
      flash = { color: hexToRgb('#a855f7'), start: t, until: t + 1.5 }
    }
  })
  useStore.subscribe((s) => {
    const me = s.me?.id
    ringing = !!me && Object.values(s.calls).some((c) => c.ringing.includes(me))
  })
}
