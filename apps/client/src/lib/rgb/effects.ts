// Lumen's own lighting effects, rendered per lamp (~30 fps) from the lamp positions. Each effect
// writes 0..255 sRGB floats into `out` (3 per lamp); brightness and LED gamma come afterwards
// (engine.ts). Everything works in key units (x/pitch, y/pitch), so effects look the same on
// any LampArray keyboard.

import { DEFAULT_GAIN } from './audio'
import type { AudioSource } from './audio'
import type { Layout } from './layout'
import { DEFAULT_MC_LAYERS, newMcScene, renderMinecraft } from './minecraft'
import type { McFeed, McLayers, McScene } from './minecraft'

export type EffectId =
  | 'screen'
  | 'typewave' | 'reactive' | 'heatmap'
  | 'spectrum' | 'vu'
  | 'mclive' | 'nether' | 'end' | 'creeper' | 'diamond' | 'redstone' | 'xp' | 'mcocean'
  | 'aurora' | 'fire' | 'lava' | 'storm' | 'stars' | 'waves' | 'daynight'
  | 'plasma' | 'matrix' | 'comet' | 'scanner' | 'confetti' | 'heartbeat'
  | 'cpu' | 'clock' | 'pomodoro' | 'status'
  | 'paint' | 'gradient'
  | 'static' | 'breathing' | 'cycle' | 'wave' | 'rain' | 'ripple'
export type Direction = 'left' | 'right' | 'up' | 'down' | 'out'
export type ScreenMode = 'full' | 'edges' | 'average'
export type Option = 'color' | 'colors' | 'background' | 'speed' | 'direction' | 'density' | 'rainbow'

export interface EffectSettings {
  effect: EffectId
  /** main colour (hex) */
  color: string
  /** palette / gradient stops (hex) */
  colors: string[]
  background: string
  /** 1 (slow) .. 10 (fast) */
  speed: number
  /** 1 (sparse) .. 10 (dense) */
  density: number
  direction: Direction
  rainbow: boolean
  /** per-key colours: `k<HID usage>` or `l<lamp index>` → hex */
  paint: Record<string, string>
  screenMode: ScreenMode
  /** percent, 100 = unchanged */
  saturation: number
  /** percent, 100 = unchanged; lifts dark screen colours, the hue stays */
  screenBoost: number
  /** 0 (instant) .. 90 (very smooth) */
  smoothing: number
  /** Pomodoro length in minutes */
  minutes: number
  /** what the music effects listen to */
  audioSource: AudioSource
  /** app for audioSource 'app' (binary or app name) */
  audioApp: string
  /** sensitivity per source in percent */
  audioGains: Record<AudioSource, number>
  /** which parts "Minecraft live" shows */
  mc: McLayers
}

export type Group = 'spiel' | 'tippen' | 'audio' | 'minecraft' | 'natur' | 'party' | 'info' | 'eigen' | 'klassisch'
export type Need = 'screen' | 'keys' | 'audio' | 'sys' | 'minecraft'

export interface EffectInfo {
  id: EffectId
  label: string
  hint: string
  group: Group
  options: Option[]
  needs?: Need
}

export const GROUPS: [Group, string][] = [
  ['spiel', 'Spiel'],
  ['tippen', 'Tippen'],
  ['audio', 'Musik & Sprache'],
  ['minecraft', 'Minecraft'],
  ['natur', 'Natur'],
  ['party', 'Party'],
  ['info', 'Anzeigen'],
  ['eigen', 'Selbst gestalten'],
  ['klassisch', 'Einfach'],
]

export const EFFECTS: EffectInfo[] = [
  { id: 'screen', label: 'Spiel-Licht', hint: 'Die Tastatur zeigt, was auf dem Bildschirm passiert – in jedem Spiel.', group: 'spiel', options: [], needs: 'screen' },
  { id: 'typewave', label: 'Tipp-Wellen', hint: 'Jede Taste schickt eine Welle über die Tastatur.', group: 'tippen', options: ['colors', 'rainbow', 'background', 'speed'], needs: 'keys' },
  { id: 'reactive', label: 'Nachglühen', hint: 'Gedrückte Tasten glühen kurz nach.', group: 'tippen', options: ['color', 'rainbow', 'background', 'speed'], needs: 'keys' },
  { id: 'heatmap', label: 'Tipp-Heatmap', hint: 'Zeigt, welche Tasten du am meisten benutzt.', group: 'tippen', options: ['speed'], needs: 'keys' },
  { id: 'spectrum', label: 'Audio-Spektrum', hint: 'Frequenzbalken quer über die Tastatur.', group: 'audio', options: ['rainbow', 'colors', 'background'], needs: 'audio' },
  { id: 'vu', label: 'Lautstärke-Pegel', hint: 'Ein Pegel, der mit der Lautstärke wächst.', group: 'audio', options: ['background'], needs: 'audio' },
  { id: 'mclive', label: 'Minecraft live', hint: 'Herzen, Hunger, Luft, XP, Wetter, Feuer und Ereignisse live aus dem Spiel (Mod „Lumen Licht“).', group: 'minecraft', options: [], needs: 'minecraft' },
  { id: 'nether', label: 'Nether', hint: 'Fließende Lava und glühende Asche.', group: 'minecraft', options: ['speed'] },
  { id: 'end', label: 'End', hint: 'Lila Leere, End-Steine und funkelnde Sterne.', group: 'minecraft', options: ['speed', 'density'] },
  { id: 'creeper', label: 'Creeper', hint: 'Ssss … das Creeper-Gesicht – mit Explosion.', group: 'minecraft', options: ['speed'] },
  { id: 'diamond', label: 'Diamant-Glitzer', hint: 'Diamanterz: Stein mit funkelnden Diamanten.', group: 'minecraft', options: ['speed', 'density'] },
  { id: 'redstone', label: 'Redstone-Puls', hint: 'Signale laufen wie über Redstone-Staub.', group: 'minecraft', options: ['speed'] },
  { id: 'xp', label: 'Herzen & XP', hint: 'Herzleiste oben, wachsende XP-Leiste darunter.', group: 'minecraft', options: ['speed'] },
  { id: 'mcocean', label: 'Ozean-Monument', hint: 'Tiefes Wasser mit Lichtspiel und Prismarin.', group: 'minecraft', options: ['speed'] },
  { id: 'aurora', label: 'Polarlicht', hint: 'Sanft wehende Lichtbänder.', group: 'natur', options: ['speed', 'colors'] },
  { id: 'fire', label: 'Feuer', hint: 'Flammen lodern von unten nach oben.', group: 'natur', options: ['speed'] },
  { id: 'lava', label: 'Lava-Lampe', hint: 'Langsame, weiche Farbblasen.', group: 'natur', options: ['speed', 'colors'] },
  { id: 'storm', label: 'Regen & Gewitter', hint: 'Regentropfen und ab und zu ein Blitz.', group: 'natur', options: ['speed', 'density'] },
  { id: 'stars', label: 'Sternschnuppen', hint: 'Sternenhimmel mit vorbeiziehenden Sternschnuppen.', group: 'natur', options: ['speed', 'density', 'background'] },
  { id: 'waves', label: 'Ozeanwellen', hint: 'Wellen rollen an den Strand.', group: 'natur', options: ['speed'] },
  { id: 'daynight', label: 'Tag & Nacht', hint: 'Himmel passend zur Uhrzeit, mit Sonne oder Sternen.', group: 'natur', options: [] },
  { id: 'plasma', label: 'Plasma', hint: 'Fließende Farbmuster.', group: 'party', options: ['speed', 'rainbow', 'colors'] },
  { id: 'matrix', label: 'Matrix-Regen', hint: 'Grüne Zeichen regnen herab.', group: 'party', options: ['speed', 'density', 'color'] },
  { id: 'comet', label: 'Kometen', hint: 'Leuchtende Kometen mit Schweif.', group: 'party', options: ['speed', 'density', 'rainbow', 'colors', 'background'] },
  { id: 'scanner', label: 'Scanner', hint: 'Ein Lichtbalken fährt hin und her (Knight Rider).', group: 'party', options: ['speed', 'color', 'background'] },
  { id: 'confetti', label: 'Konfetti', hint: 'Bunte Punkte poppen auf.', group: 'party', options: ['speed', 'density', 'background'] },
  { id: 'heartbeat', label: 'Herzschlag', hint: 'Doppelter Puls wie ein Herz.', group: 'party', options: ['speed', 'color', 'background'] },
  { id: 'cpu', label: 'CPU-Last', hint: 'Zahlenreihe = Auslastung, F-Reihe = Temperatur.', group: 'info', options: [], needs: 'sys' },
  { id: 'clock', label: 'Uhrzeit', hint: 'Balken für Stunde und Minute.', group: 'info', options: ['color', 'background'] },
  { id: 'pomodoro', label: 'Pomodoro', hint: 'Fortschrittsbalken für konzentriertes Arbeiten.', group: 'info', options: ['color', 'background'] },
  { id: 'status', label: 'Lumen-Status', hint: 'Ruhiges Licht; leuchtet bei Erwähnungen, Anrufen und wenn jemand spricht.', group: 'info', options: ['color'] },
  { id: 'paint', label: 'Eigene Farben', hint: 'Jede Taste einzeln anmalen.', group: 'eigen', options: ['background'] },
  { id: 'gradient', label: 'Farbverlauf', hint: 'Eigener Verlauf aus bis zu 6 Farben, steht oder läuft.', group: 'eigen', options: ['colors', 'direction', 'speed'] },
  { id: 'static', label: 'Statisch', hint: 'Eine Farbe für alle Tasten.', group: 'klassisch', options: ['color'] },
  { id: 'breathing', label: 'Atmen', hint: 'Pulsieren durch deine Farben.', group: 'klassisch', options: ['colors', 'rainbow', 'speed'] },
  { id: 'cycle', label: 'Farbzyklus', hint: 'Alle Tasten wandern durch den Regenbogen.', group: 'klassisch', options: ['speed'] },
  { id: 'wave', label: 'Regenbogenwelle', hint: 'Der Regenbogen läuft weich über die Tastatur.', group: 'klassisch', options: ['direction', 'speed'] },
  { id: 'rain', label: 'Regentropfen', hint: 'Bunte Tropfen fallen herab.', group: 'klassisch', options: ['rainbow', 'colors', 'background', 'speed', 'density'] },
  { id: 'ripple', label: 'Wellenring', hint: 'Ringe breiten sich von zufälligen Tasten aus.', group: 'klassisch', options: ['rainbow', 'colors', 'background', 'speed'] },
]

export const effectInfo = (id: EffectId) => EFFECTS.find((e) => e.id === id) ?? EFFECTS[0]

export const DEFAULT_EFFECT: EffectSettings = {
  effect: 'aurora',
  color: '#8b5cf6',
  colors: ['#8b5cf6', '#ec4899', '#06b6d4'],
  background: '#05030a',
  speed: 5,
  density: 5,
  direction: 'right',
  rainbow: true,
  paint: {},
  screenMode: 'full',
  saturation: 140,
  screenBoost: 180,
  smoothing: 50,
  minutes: 25,
  audioSource: 'pc',
  audioApp: '',
  audioGains: { ...DEFAULT_GAIN },
  mc: { ...DEFAULT_MC_LAYERS },
}

/** Live inputs for effects that react to the outside world. */
export interface EffectInputs {
  /** 16 frequency bands 0..1, or null without audio */
  audio: Float32Array | null
  /** overall level 0..1 */
  level: number
  cpu: number | null
  temp: number | null
  /** Pomodoro start (ms since epoch) or null */
  timerStart: number | null
  /** someone talks in your voice channel */
  speaking: boolean
  /** time of day (for Tag & Nacht / Uhrzeit) */
  now: Date
  /** Minecraft live: game state from the mod (or the demo) */
  mc?: McFeed | null
}

export const NO_INPUTS: EffectInputs = { audio: null, level: 0, cpu: null, temp: null, timerStart: null, speaking: false, now: new Date() }

/* ------------------------------------------------------------------ colour */

export type RGB = [number, number, number]

const rgbCache = new Map<string, RGB>()
export function hexToRgb(hex: string): RGB {
  let c = rgbCache.get(hex)
  if (!c) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex)
    const n = m ? parseInt(m[1], 16) : 0
    c = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    rgbCache.set(hex, c)
  }
  return c
}

export const rgbToHex = ([r, g, b]: RGB) => `#${((1 << 24) | (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)).toString(16).slice(1)}`

export function hsv(h: number, s = 1, v = 1): RGB {
  h = ((h % 1) + 1) % 1
  const i = Math.floor(h * 6)
  const f = h * 6 - i
  const p = v * (1 - s)
  const q = v * (1 - f * s)
  const t = v * (1 - (1 - f) * s)
  const [r, g, b] = [
    [v, t, p],
    [q, v, p],
    [p, v, t],
    [p, q, v],
    [t, p, v],
    [v, p, q],
  ][i % 6]
  return [r * 255, g * 255, b * 255]
}

// OKLab: blends between colours stay vivid instead of going grey or muddy halfway.
type Lab = [number, number, number]
const toLin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const toSrgb = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(0, c) ** (1 / 2.4) - 0.055)
function toLab([r, g, b]: RGB): Lab {
  const [lr, lg, lb] = [toLin(r), toLin(g), toLin(b)]
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
function fromLab([L, a, b]: Lab): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const clamp = (v: number) => Math.max(0, Math.min(255, v))
  return [clamp(toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)), clamp(toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)), clamp(toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s))]
}

const labCache = new Map<string, Lab>()
const labOf = (hex: string) => {
  let c = labCache.get(hex)
  if (!c) labCache.set(hex, (c = toLab(hexToRgb(hex))))
  return c
}

/** Cyclic OKLab gradient through hex colours, p wraps at 1. */
export function gradient(colors: string[], p: number): RGB {
  if (!colors.length) return [255, 255, 255]
  if (colors.length === 1) return hexToRgb(colors[0])
  p = ((p % 1) + 1) % 1
  const f = p * colors.length
  const i = Math.floor(f)
  const a = labOf(colors[i % colors.length])
  const b = labOf(colors[(i + 1) % colors.length])
  const k = f - i
  const e = k * k * (3 - 2 * k) // ease: no visible kinks at the stops
  return fromLab([a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e])
}

/** Lamp key for per-key paint: HID usage where known, else the lamp index. */
export const paintKey = (lamp: { key: number; index: number }) => (lamp.key ? `k${lamp.key}` : `l${lamp.index}`)

/* ------------------------------------------------------------------- noise */

function hash(x: number, y: number) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return n - Math.floor(n)
}

/** Smooth 2D value noise, 0..1. */
function noise(x: number, y: number) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const a = hash(xi, yi)
  const b = hash(xi + 1, yi)
  const c = hash(xi, yi + 1)
  const d = hash(xi + 1, yi + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

const fbm = (x: number, y: number) => noise(x, y) * 0.6 + noise(x * 2.1, y * 2.1) * 0.3 + noise(x * 4.3, y * 4.3) * 0.1

/* ------------------------------------------------------------------- state */

interface Particle {
  x: number
  y: number
  t0: number
  life: number
  c: RGB
  vx: number
  vy: number
}

/** Per-device state of the animated effects. */
export interface EffectState {
  particles: Particle[]
  rings: Particle[]
  /** lamp index → press time (s) */
  presses: Map<number, number>
  /** presses per lamp, slowly fading (heatmap) */
  heat: Float32Array | null
  next: number
  flash: number
  /** Minecraft live */
  mc: McScene | null
}

export const newEffectState = (): EffectState => ({ particles: [], rings: [], presses: new Map(), heat: null, next: 0, flash: -9, mc: null })

/** Records a key press (HID usage) for the typing effects. */
export function press(state: EffectState, layout: Layout, key: number, t: number, s: EffectSettings) {
  for (const l of layout.lamps) if (l.key === key) pressLamp(state, layout, l.index, t, s)
}

export function pressLamp(state: EffectState, layout: Layout, index: number, t: number, s: EffectSettings) {
  const l = layout.lamps[index]
  if (!l) return
  state.presses.set(index, t)
  if (s.effect === 'typewave' || s.effect === 'ripple') state.rings.push({ x: l.x / layout.pitch, y: l.y / layout.pitch, t0: t, life: 2, c: pick(s), vx: 0, vy: 0 })
  if (s.effect === 'heatmap') {
    state.heat ??= new Float32Array(layout.lamps.length)
    if (index < state.heat.length) state.heat[index] += 1
  }
  if (state.rings.length > 40) state.rings.shift()
}

function pick(s: EffectSettings): RGB {
  if (s.rainbow) return hsv(Math.random())
  const list = s.colors.length ? s.colors : [s.color]
  return hexToRgb(list[Math.floor(Math.random() * list.length)])
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const mix = (a: RGB, b: RGB, k: number): RGB => {
  k = clamp01(k)
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
}

// Creeper face on an 8×6 grid (1 = dark).
const CREEPER = ['00000000', '01100110', '01100110', '00011000', '00111100', '00100100']
const HEAT: RGB[] = [
  [0, 0, 40],
  [0, 60, 255],
  [0, 220, 120],
  [255, 220, 0],
  [255, 40, 0],
]

/* ------------------------------------------------------------------ render */

/** Renders one frame. `t` in seconds. */
export function render(s: EffectSettings, layout: Layout, state: EffectState, t: number, out: Float32Array, inp: EffectInputs = NO_INPUTS) {
  const lamps = layout.lamps
  const n = lamps.length
  const P = layout.pitch
  const Wk = layout.width / P // keyboard size in key units (≈ 20 × 7)
  const Hk = layout.height / P
  const m = Math.max(1, Math.min(10, s.speed)) / 5 // 0.2 .. 2
  const dens = Math.max(1, Math.min(10, s.density)) / 5
  const palette = s.colors.length ? s.colors : [s.color]
  const bg = hexToRgb(s.background)
  const set = (i: number, c: RGB, k = 1) => {
    out[i * 3] = c[0] * k
    out[i * 3 + 1] = c[1] * k
    out[i * 3 + 2] = c[2] * k
  }
  // Blend c over what is there with strength k (0..1).
  const add = (i: number, c: RGB, k: number) => {
    k = clamp01(k)
    for (let j = 0; j < 3; j++) out[i * 3 + j] += (c[j] - out[i * 3 + j]) * k
  }
  const fill = (c: RGB) => {
    for (let i = 0; i < n; i++) set(i, c)
  }
  const each = (f: (x: number, y: number, i: number, u: number, v: number) => RGB) => {
    for (const l of lamps) set(l.index, f(l.x / P, l.y / P, l.index, l.u, l.v))
  }
  const spawn = (every: number, make: () => Particle | null) => {
    if (t >= state.next) {
      const p = make()
      if (p) state.particles.push(p)
      state.next = t + every * (0.5 + Math.random())
    }
    state.particles = state.particles.filter((p) => t - p.t0 < p.life)
    if (state.particles.length > 200) state.particles.splice(0, state.particles.length - 200)
  }
  const glowAt = (px: number, py: number, c: RGB, radius: number, k = 1) => {
    for (const l of lamps) {
      const d = Math.hypot(l.x / P - px, l.y / P - py)
      if (d < radius) add(l.index, c, (1 - d / radius) * k)
    }
  }
  // Bars from the left across a row band (v0..v1), fraction f filled.
  const bar = (v0: number, v1: number, f: number, on: (u: number) => RGB, off: RGB) => {
    for (const l of lamps) if (l.v >= v0 && l.v < v1) set(l.index, l.u <= f ? on(l.u) : off)
  }

  switch (s.effect) {
    /* ---- Spiel: filled by screen.ts; this is the "no picture yet" state */
    case 'screen':
      each((x, y) => mix([10, 6, 30], [40, 20, 90], 0.5 + 0.5 * Math.sin(t * 1.5 + x * 0.3 + y * 0.2)))
      break

    /* ---- Tippen */
    case 'typewave': {
      fill(bg)
      for (const [i, t0] of state.presses) {
        const k = 1 - (t - t0) / 0.6
        if (k <= 0) state.presses.delete(i)
        else add(i, [255, 255, 255], k)
      }
      const v = 14 * m
      state.rings = state.rings.filter((r) => t - r.t0 < Wk / v)
      for (const r of state.rings) {
        const radius = (t - r.t0) * v
        const fade = 1 - (t - r.t0) / (Wk / v)
        for (const l of lamps) {
          const d = Math.abs(Math.hypot(l.x / P - r.x, l.y / P - r.y) - radius)
          if (d < 1.3) add(l.index, r.c, (1 - d / 1.3) * fade)
        }
      }
      break
    }
    case 'reactive': {
      fill(bg)
      const fade = 1.6 / m
      const c = hexToRgb(s.color)
      for (const [i, t0] of state.presses) {
        const k = 1 - (t - t0) / fade
        if (k <= 0) state.presses.delete(i)
        else add(i, s.rainbow ? hsv(t0 * 0.37) : c, k * k)
      }
      break
    }
    case 'heatmap': {
      const heat = (state.heat ??= new Float32Array(n))
      let max = 1
      for (let i = 0; i < heat.length; i++) {
        heat[i] *= 1 - 0.0004 * m // slow forgetting
        if (heat[i] > max) max = heat[i]
      }
      for (const l of lamps) {
        const f = Math.sqrt((heat[l.index] ?? 0) / max) * (HEAT.length - 1)
        const i = Math.min(HEAT.length - 2, Math.floor(f))
        set(l.index, mix(HEAT[i], HEAT[i + 1], f - i))
      }
      break
    }

    /* ---- Audio */
    case 'spectrum': {
      fill(bg)
      const bands = inp.audio
      if (!bands) break
      for (const l of lamps) {
        const b = bands[Math.min(bands.length - 1, Math.floor(l.u * bands.length))]
        const height = 1 - l.v // bottom row = 0
        if (height <= b * 1.05) set(l.index, s.rainbow ? hsv(l.u * 0.8) : gradient(palette, height * 0.99))
      }
      break
    }
    case 'vu': {
      fill(bg)
      const lv = inp.level
      for (const l of lamps) {
        const dist = Math.abs(l.u - 0.5) * 2 // from the centre outwards
        if (dist <= lv) set(l.index, dist < 0.6 ? [0, 230, 80] : dist < 0.85 ? [255, 200, 0] : [255, 30, 0])
      }
      break
    }

    /* ---- Minecraft */
    case 'mclive':
      renderMinecraft(layout, (state.mc ??= newMcScene()), inp.mc ?? null, t, out, s.mc)
      break
    case 'nether':
      each((x, y) => {
        const f = fbm(x * 0.35 + t * 0.25 * m, y * 0.5 - t * 0.15 * m)
        const lava = mix([90, 0, 0], [255, 110, 0], f * 1.4 - 0.2)
        return f > 0.72 ? mix(lava, [255, 230, 80], (f - 0.72) * 4) : lava
      })
      for (let i = 0; i < n; i++) if (hash(i, Math.floor(t * 4 * m)) > 0.985) add(i, [255, 200, 60], 0.8)
      break
    case 'end': {
      each((x, y) => mix([8, 0, 18], [60, 10, 90], fbm(x * 0.3 + t * 0.05 * m, y * 0.4) * 1.2))
      // End-stone strip at the bottom.
      for (const l of lamps) if (l.v > 0.85) set(l.index, mix([200, 200, 140], [150, 150, 100], hash(l.index, 3)))
      spawn(0.25 / m / dens, () => ({ x: 0, y: 0, t0: t, life: 1.5, c: [230, 200, 255], vx: Math.floor(Math.random() * n), vy: 0 }))
      for (const p of state.particles) add(p.vx, p.c, Math.sin(((t - p.t0) / p.life) * Math.PI))
      break
    }
    case 'creeper': {
      const boom = (t * m * 0.12) % 1 // every ~8 s: hiss and flash
      const flash = boom > 0.85 ? Math.abs(Math.sin((boom - 0.85) * 60)) : 0
      for (const l of lamps) {
        const col = Math.floor(((l.u - 0.18) / 0.5) * 8)
        const row = Math.min(5, Math.floor(l.v * 6))
        const face = col >= 0 && col < 8 && CREEPER[row][col] === '1'
        const skin = mix([20, 140, 20], [90, 220, 70], hash(l.index, 7))
        const c = face ? ([5, 15, 5] as RGB) : skin
        set(l.index, mix(c, [255, 255, 255], flash))
      }
      break
    }
    case 'diamond': {
      each((_x, _y, i) => mix([60, 60, 66], [110, 110, 118], hash(i, 1)))
      for (let i = 0; i < n; i++) {
        if (hash(i, 9) < 0.18 * dens) {
          const tw = 0.5 + 0.5 * Math.sin(t * 3 * m + hash(i, 4) * 20)
          set(i, mix([20, 160, 170], [190, 255, 255], tw * tw))
        }
      }
      break
    }
    case 'redstone': {
      each((x, y) => {
        const d = Math.abs(((x * 0.6 + y * 0.9 - t * 6 * m) % 12) + 12) % 12
        return mix([50, 0, 0], [255, 20, 10], d < 1.5 ? 1 - d / 1.5 : 0.08)
      })
      break
    }
    case 'xp': {
      fill([6, 10, 4])
      const beat = Math.max(0, Math.sin(t * 6 * m)) ** 8
      // Top row: hearts (two keys each), the last one blinks.
      for (const l of lamps) {
        if (l.v < 0.16) set(l.index, l.u < 0.55 ? mix([200, 0, 20], [255, 80, 90], beat) : [20, 0, 0])
      }
      const fill01 = (t * 0.08 * m) % 1
      bar(0.16, 0.34, fill01, () => [120, 255, 30], [10, 40, 0])
      // A level-up sparkle when the bar completes.
      if (fill01 > 0.97) for (const l of lamps) if (l.v >= 0.16 && l.v < 0.34) add(l.index, [255, 255, 150], 0.7)
      for (const l of lamps) if (l.v >= 0.34) set(l.index, mix([20, 60, 10], [60, 40, 20], l.v))
      break
    }
    case 'mcocean':
      each((x, y) => {
        const c = 0.5 + 0.5 * Math.sin(x * 0.7 + t * 1.3 * m) * Math.sin(y * 1.1 - t * 0.9 * m)
        return mix([0, 30, 90], [40, 200, 200], c * c)
      })
      for (const l of lamps) if (hash(l.index, 2) > 0.9) set(l.index, mix([40, 120, 110], [120, 255, 220], 0.5 + 0.5 * Math.sin(t * 2 + l.index)))
      break

    /* ---- Natur */
    case 'aurora': {
      const cols = s.colors.length >= 2 ? palette : ['#00ff9c', '#00b3ff', '#a64dff']
      each((x, y) => {
        const band = Math.sin(x * 0.25 + t * 0.4 * m + Math.sin(x * 0.11 - t * 0.2 * m) * 3)
        const yc = Hk * (0.45 + 0.25 * band)
        const k = Math.exp(-(((y - yc) / 1.6) ** 2))
        return mix([2, 4, 14], gradient(cols, x / Wk * 0.6 + t * 0.03 * m), k)
      })
      break
    }
    case 'fire':
      each((x, y) => {
        const h = 1 - y / Hk // 0 top .. 1 bottom
        const f = fbm(x * 0.5, y * 0.45 + t * 1.6 * m) * 0.9 + h * 0.65 - 0.35
        return f < 0.25 ? mix([0, 0, 0], [120, 0, 0], f * 4) : f < 0.6 ? mix([120, 0, 0], [255, 100, 0], (f - 0.25) / 0.35) : mix([255, 100, 0], [255, 230, 120], (f - 0.6) / 0.4)
      })
      break
    case 'lava': {
      const cols = s.colors.length >= 2 ? palette : ['#ff3d00', '#ff00a8', '#7b00ff']
      each((x, y) => {
        const f = fbm(x * 0.18 + t * 0.06 * m, y * 0.25 - t * 0.09 * m)
        return gradient(cols, f * 1.3)
      })
      break
    }
    case 'storm': {
      fill([2, 4, 12])
      spawn(0.09 / m / dens, () => ({ x: Math.random() * Wk, y: -1, t0: t, life: 3, c: [90, 140, 255], vx: 0, vy: (8 + Math.random() * 4) * m }))
      for (const p of state.particles) {
        const py = p.y + (t - p.t0) * p.vy
        for (const l of lamps) {
          const dx = Math.abs(l.x / P - p.x)
          const dy = py - l.y / P
          if (dx < 0.6 && dy > -0.4 && dy < 2) add(l.index, p.c, (1 - dx / 0.6) * (1 - Math.abs(dy) / 2))
        }
      }
      if (t > state.flash + 4 / m && Math.random() < 0.004 * m) state.flash = t
      const since = t - state.flash
      if (since < 0.5) {
        const k = since < 0.08 || (since > 0.18 && since < 0.26) ? 1 : 0.25 * (1 - since / 0.5)
        for (let i = 0; i < n; i++) add(i, [230, 235, 255], k)
      }
      break
    }
    case 'stars': {
      each((_x, _y, i) => mix(bg, [255, 255, 240], hash(i, 5) > 1 - 0.12 * dens ? 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * 2 * m + i)) : 0))
      spawn(2.2 / m / dens, () => {
        const right = Math.random() < 0.5
        return { x: right ? -1 : Wk + 1, y: Math.random() * Hk * 0.7, t0: t, life: 2, c: [255, 250, 220], vx: (right ? 1 : -1) * 14 * m, vy: 3 * m }
      })
      for (const p of state.particles) {
        const px = p.x + (t - p.t0) * p.vx
        const py = p.y + (t - p.t0) * p.vy
        for (let k = 0; k < 5; k++) glowAt(px - (p.vx / (14 * m)) * k * 0.9, py - (p.vy / (14 * m)) * k * 0.9, p.c, 1, 1 - k / 5)
      }
      break
    }
    case 'waves':
      each((x, y) => {
        const crest = Math.sin(y * 0.9 - t * 1.8 * m + Math.sin(x * 0.35 + t * 0.5 * m) * 1.2)
        const foam = crest > 0.9 ? (crest - 0.9) * 10 : 0
        const sand = y / Hk > 0.82 ? ([200, 170, 100] as RGB) : null
        return sand ?? mix(mix([0, 40, 120], [0, 150, 220], 0.5 + 0.5 * crest), [230, 250, 255], foam)
      })
      break
    case 'daynight': {
      const d = inp.now
      const h = d.getHours() + d.getMinutes() / 60
      const day = clamp01(1 - Math.abs(h - 13) / 7) // 0 night .. 1 noon
      const dusk = Math.max(0, 1 - Math.abs(h - 7) / 1.5, 1 - Math.abs(h - 19.5) / 1.5)
      each((_x, y, i) => {
        let c = mix(mix([2, 4, 25], [60, 150, 255], day), [255, 120, 40], dusk * (y / Hk))
        if (day < 0.15 && hash(i, 6) > 0.9) c = mix(c, [255, 255, 230], 0.3 + 0.2 * Math.sin(t * 2 + i))
        return c
      })
      if (day > 0) glowAt(((h - 6) / 14) * Wk, Hk * (0.9 - day * 0.7), [255, 220, 120], 3, day + dusk)
      break
    }

    /* ---- Party */
    case 'plasma':
      each((x, y) => {
        const v = Math.sin(x * 0.4 + t * m) + Math.sin(y * 0.6 - t * 0.8 * m) + Math.sin((x + y) * 0.3 + t * 0.6 * m) + Math.sin(Math.hypot(x - Wk / 2, y - Hk / 2) * 0.5 - t * m)
        return s.rainbow ? hsv(v / 8 + t * 0.02) : gradient(palette, v / 8 + 0.5)
      })
      break
    case 'matrix': {
      fill([0, 0, 0])
      const c = hexToRgb(s.color === DEFAULT_EFFECT.color ? '#00ff46' : s.color)
      spawn(0.08 / m / dens, () => ({ x: Math.round(Math.random() * Wk), y: -1, t0: t, life: 3, c, vx: 0, vy: (5 + Math.random() * 6) * m }))
      for (const p of state.particles) {
        const py = p.y + (t - p.t0) * p.vy
        for (const l of lamps) {
          const dx = Math.abs(l.x / P - p.x)
          const dy = py - l.y / P
          if (dx < 0.55 && dy > -0.5 && dy < 4) add(l.index, dy < 0.5 ? mix(p.c, [220, 255, 220], 0.7) : p.c, 1 - dy / 4)
        }
      }
      break
    }
    case 'comet': {
      fill(bg)
      spawn(0.8 / m / dens, () => {
        const a = Math.random() * Math.PI * 2
        return { x: Wk / 2 - Math.cos(a) * Wk * 0.7, y: Hk / 2 - Math.sin(a) * Wk * 0.7, t0: t, life: 3, c: pick(s), vx: Math.cos(a) * 9 * m, vy: Math.sin(a) * 9 * m }
      })
      for (const p of state.particles) {
        const px = p.x + (t - p.t0) * p.vx
        const py = p.y + (t - p.t0) * p.vy
        const sp = Math.hypot(p.vx, p.vy) || 1
        for (let k = 0; k < 7; k++) glowAt(px - (p.vx / sp) * k * 0.8, py - (p.vy / sp) * k * 0.8, p.c, 1.4 - k * 0.12, 1 - k / 7)
      }
      break
    }
    case 'scanner': {
      fill(bg)
      const pos = (0.5 - 0.5 * Math.cos(t * 1.6 * m)) * Wk
      const c = hexToRgb(s.color)
      for (const l of lamps) {
        const d = Math.abs(l.x / P - pos)
        if (d < 3) add(l.index, c, (1 - d / 3) ** 2)
      }
      break
    }
    case 'confetti': {
      fill(bg)
      spawn(0.05 / m / dens, () => ({ x: 0, y: 0, t0: t, life: 0.9 + Math.random(), c: hsv(Math.random()), vx: Math.floor(Math.random() * n), vy: 0 }))
      for (const p of state.particles) add(p.vx, p.c, 1 - (t - p.t0) / p.life)
      break
    }
    case 'heartbeat': {
      const ph = (t * 1.1 * m) % 1
      const k = Math.max(Math.exp(-(((ph - 0.1) / 0.05) ** 2)), 0.7 * Math.exp(-(((ph - 0.3) / 0.05) ** 2)))
      each((x, y) => mix(bg, hexToRgb(s.color === DEFAULT_EFFECT.color ? '#ff1030' : s.color), k * (1 - Math.hypot(x / Wk - 0.5, y / Hk - 0.5) * 0.8)))
      break
    }

    /* ---- Anzeigen */
    case 'cpu': {
      fill([4, 4, 8])
      const load = inp.cpu ?? 0
      const temp = inp.temp ?? 0
      const ramp = (f: number): RGB => (f < 0.5 ? mix([0, 220, 80], [255, 210, 0], f * 2) : mix([255, 210, 0], [255, 20, 0], (f - 0.5) * 2))
      bar(0, 0.16, clamp01((temp - 35) / 55), (u) => ramp(u), [10, 10, 16])
      bar(0.16, 0.34, load, (u) => ramp(u), [10, 10, 16])
      for (const l of lamps) if (l.v >= 0.34) set(l.index, mix([4, 4, 8], ramp(load), 0.25))
      break
    }
    case 'clock': {
      fill(bg)
      const d = inp.now
      const c = hexToRgb(s.color)
      bar(0, 0.16, (d.getHours() + d.getMinutes() / 60) / 24, () => c, bg)
      bar(0.16, 0.34, (d.getMinutes() + d.getSeconds() / 60) / 60, () => mix(c, [255, 255, 255], 0.3), bg)
      bar(0.34, 0.52, d.getSeconds() / 60, () => mix(c, [0, 0, 0], 0.4), bg)
      break
    }
    case 'pomodoro': {
      fill(bg)
      const total = Math.max(1, s.minutes) * 60_000
      const start = inp.timerStart
      if (start == null) {
        each(() => mix(bg, hexToRgb(s.color), 0.15 + 0.1 * Math.sin(t * 2)))
        break
      }
      const f = (inp.now.getTime() - start) / total
      if (f >= 1) {
        each(() => (Math.floor(t * 3) % 2 ? [0, 230, 90] : [0, 40, 15])) // done: blink green
        break
      }
      for (const l of lamps) set(l.index, l.u <= f ? hexToRgb(s.color) : mix(bg, hexToRgb(s.color), 0.08))
      break
    }
    case 'status': {
      const c = hexToRgb(s.color)
      each((x) => mix([0, 0, 0], c, 0.18 + 0.06 * Math.sin(t * 0.8 + x * 0.2)))
      // Someone talks in your voice channel: a soft green glow on the left side.
      if (inp.speaking) for (const l of lamps) if (l.u < 0.3) add(l.index, [40, 255, 120], (0.3 - l.u) * 2.5 * (0.7 + 0.3 * Math.sin(t * 8)))
      break
    }

    /* ---- Selbst gestalten */
    case 'paint':
      for (const l of lamps) set(l.index, hexToRgb(s.paint[paintKey(l)] ?? s.background))
      break
    case 'gradient': {
      const ar = Hk / Wk
      const move = s.speed <= 1 ? 0 : t * 0.08 * m
      for (const l of lamps) {
        const pos = s.direction === 'left' ? l.u : s.direction === 'right' ? -l.u : s.direction === 'up' ? l.v * ar : s.direction === 'down' ? -l.v * ar : -Math.hypot(l.u - 0.5, (l.v - 0.5) * ar)
        set(l.index, gradient(palette, pos + move))
      }
      break
    }

    /* ---- Einfach */
    case 'static':
      fill(hexToRgb(s.color))
      break
    case 'breathing': {
      const period = 4 / m
      const cycle = Math.floor(t / period)
      const k = Math.sin(((t % period) / period) * Math.PI) ** 2
      fill(s.rainbow ? hsv(cycle * 0.17) : hexToRgb(palette[cycle % palette.length]))
      for (let i = 0; i < n * 3; i++) out[i] *= k
      break
    }
    case 'cycle':
      fill(hsv(t * 0.06 * m))
      break
    case 'wave': {
      const ar = Hk / Wk
      for (const l of lamps) {
        const pos = s.direction === 'left' ? l.u : s.direction === 'right' ? -l.u : s.direction === 'up' ? l.v * ar : s.direction === 'down' ? -l.v * ar : -Math.hypot(l.u - 0.5, (l.v - 0.5) * ar)
        // Continuous hue from the lamp's real x position: no bands, no steps.
        set(l.index, hsv(pos * 0.8 + t * 0.12 * m))
      }
      break
    }
    case 'rain': {
      fill(bg)
      spawn(0.15 / m / dens, () => ({ x: Math.random() * Wk, y: -0.5, t0: t, life: 3, c: pick(s), vx: 0, vy: 6 * m }))
      for (const p of state.particles) {
        const py = p.y + (t - p.t0) * p.vy
        for (const l of lamps) {
          const dx = Math.abs(l.x / P - p.x)
          const dy = py - l.y / P
          if (dx < 0.6 && dy > -0.5 && dy < 3) add(l.index, p.c, (1 - dx / 0.6) * (dy < 0 ? 1 + dy * 2 : 1 - dy / 3))
        }
      }
      break
    }
    case 'ripple': {
      fill(bg)
      if (t >= state.next) {
        const l = lamps[Math.floor(Math.random() * n)]
        if (l) state.rings.push({ x: l.x / P, y: l.y / P, t0: t, life: 2, c: pick(s), vx: 0, vy: 0 })
        state.next = t + 1.4 / m
      }
      const v = 9 * m
      const life = Wk / v
      state.rings = state.rings.filter((r) => t - r.t0 < life)
      for (const r of state.rings) {
        const radius = (t - r.t0) * v
        const fadeOut = 1 - (t - r.t0) / life
        for (const l of lamps) {
          const d = Math.abs(Math.hypot(l.x / P - r.x, l.y / P - r.y) - radius)
          if (d < 1.2) add(l.index, r.c, (1 - d / 1.2) * fadeOut)
        }
      }
      break
    }
  }
}
