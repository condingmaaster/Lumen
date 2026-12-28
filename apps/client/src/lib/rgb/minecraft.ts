// "Minecraft live": the game state from the Lumen Licht Fabric mod (integrations/minecraft-fabric,
// PROTOKOLL.md) drawn on the keyboard. The desktop app receives the mod's messages on 127.0.0.1
// (apps/desktop/minecraft.cjs) and forwards them here; this file keeps the latest state, a scripted
// demo for previews, and the renderer: a scene (sky, nether, end), weather, overlays (water, lava,
// fire, frost, effects), the HUD bars on their keys and one-shot animations for events.
//
// Keys (HID usages, so every layout works): hearts 1–0 (absorption gold on ß ´ ⌫), hunger Q–P,
// air A–Ö (only when not full, like in the game), armour Y–-, XP F1–F12, selected hotbar slot
// highlighted on 1–9, held item on the space bar, boss bar on Einfg Pos1 Bild↑ Entf Ende Bild↓.

import { create } from 'zustand'
import type { Layout } from './layout'

type RGB = [number, number, number]

/* ------------------------------------------------------------------- layers */

export interface McLayers {
  /** sky, time of day, dimension, biome */
  scene: boolean
  /** rain, snow, thunder */
  weather: boolean
  /** hearts, hunger, air, armour, XP, boss bar */
  bars: boolean
  /** underwater, lava, fire, frost, effects */
  overlays: boolean
  /** damage, death, level-up, totem, lightning, explosions … */
  events: boolean
  /** selected slot on 1–9, held item on the space bar */
  hotbar: boolean
}

export const DEFAULT_MC_LAYERS: McLayers = { scene: true, weather: true, bars: true, overlays: true, events: true, hotbar: true }

export const MC_LAYERS: [keyof McLayers, string, string][] = [
  ['bars', 'Statusleisten', 'Herzen, Hunger, Luft, Rüstung, XP, Bossleiste'],
  ['hotbar', 'Hotbar & Item', 'gewählter Slot auf 1–9, Item in der Hand auf der Leertaste'],
  ['scene', 'Welt & Himmel', 'Tageszeit, Biom, Nether, End'],
  ['weather', 'Wetter', 'Regen, Schnee, Gewitter'],
  ['overlays', 'Umgebung & Effekte', 'Wasser, Lava, Feuer, Frost, Gift, Wither …'],
  ['events', 'Ereignisse', 'Schaden, Tod, Level-up, Totem, Blitz, Explosion …'],
]

/* -------------------------------------------------------------------- state */

export interface McItem {
  id: string
  count: number
}

export interface McState {
  inWorld: boolean
  paused: boolean
  screen: string | null
  health: number
  maxHealth: number
  absorption: number
  food: number
  saturation: number
  air: number
  maxAir: number
  armor: number
  toughness: number
  xpLevel: number
  xpProgress: number
  selectedSlot: number
  hotbar: (McItem | null)[]
  dimension: string
  biome: string
  biomeTemperature: number
  timeOfDay: number
  skyLight: number
  blockLight: number
  weather: 'clear' | 'rain' | 'snow' | 'thunder'
  rainStrength: number
  underwater: boolean
  inLava: boolean
  onFire: boolean
  freezing: number
  inPowderSnow: boolean
  /** effect id without namespace → amplifier (0 = level I) */
  effects: Record<string, number>
  gameMode: string
  sleeping: boolean
  hardcore: boolean
  bossBar: { name: string; progress: number; color: string } | null
  holdingItem: string | null
  usingItem: { kind: string; item: string; progress: number } | null
}

export interface McEvent {
  event: string
  amount?: number
  level?: number
  distance?: number
  source?: string
  kind?: string
  to?: string
  frame?: string
}

/** What the renderer sees: the latest state and recent one-shot events, on the performance.now() clock (s). */
export interface McFeed {
  /** changes when the source changes (live ↔ demo) */
  key: string
  state: McState | null
  /** when the last message arrived (s) */
  at: number
  events: { id: number; at: number; e: McEvent }[]
}

// Seconds without a message after which Minecraft counts as gone (the mod sends at least 1/s).
export const STALE_S = 3

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const bool = (v: unknown) => v === true
const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : null)
/** "minecraft:poison" → "poison"; other namespaces stay ("mymod:thing"). */
const bare = (v: unknown) => {
  const s = str(v)
  return s ? s.replace(/^minecraft:/, '') : null
}
const item = (v: unknown): McItem | null => (isObj(v) && bare(v.id) ? { id: bare(v.id)!, count: num(v.count, 1) } : null)

/** Reads a state object from the mod; tolerant of missing fields, unknown ids and nulls. */
export function parseState(raw: unknown): McState | null {
  if (!isObj(raw)) return null
  const effects: Record<string, number> = {}
  if (Array.isArray(raw.effects))
    for (const e of raw.effects.slice(0, 64)) {
      const id = isObj(e) ? bare(e.id) : null
      if (id) effects[id] = num((e as Record<string, unknown>).amplifier)
    }
  const weather = bare(raw.weather)
  const boss = isObj(raw.bossBar) ? raw.bossBar : null
  const using = isObj(raw.usingItem) ? raw.usingItem : null
  const maxHealth = Math.max(1, num(raw.maxHealth, 20))
  return {
    inWorld: bool(raw.inWorld),
    paused: bool(raw.paused),
    screen: str(raw.screen),
    health: Math.max(0, num(raw.health, maxHealth)),
    maxHealth,
    absorption: Math.max(0, num(raw.absorption)),
    food: num(raw.food, 20),
    saturation: num(raw.saturation),
    air: num(raw.air, 300),
    maxAir: Math.max(1, num(raw.maxAir, 300)),
    armor: num(raw.armor),
    toughness: num(raw.toughness),
    xpLevel: num(raw.xpLevel),
    xpProgress: Math.max(0, Math.min(1, num(raw.xpProgress))),
    selectedSlot: num(raw.selectedSlot),
    hotbar: Array.isArray(raw.hotbar) ? raw.hotbar.slice(0, 9).map(item) : [],
    dimension: bare(raw.dimension) ?? 'overworld',
    biome: bare(raw.biome) ?? '',
    biomeTemperature: num(raw.biomeTemperature, 0.8),
    timeOfDay: num(raw.timeOfDay, 6000),
    skyLight: num(raw.skyLight, 15),
    blockLight: num(raw.blockLight),
    weather: weather === 'rain' || weather === 'snow' || weather === 'thunder' ? weather : 'clear',
    rainStrength: Math.max(0, Math.min(1, num(raw.rainStrength))),
    underwater: bool(raw.underwater),
    inLava: bool(raw.inLava),
    onFire: bool(raw.onFire),
    freezing: Math.max(0, Math.min(1, num(raw.freezing))),
    inPowderSnow: bool(raw.inPowderSnow),
    effects,
    gameMode: bare(raw.gameMode) ?? 'survival',
    sleeping: bool(raw.sleeping),
    hardcore: bool(raw.hardcore),
    bossBar: boss ? { name: str(boss.name) ?? '', progress: Math.max(0, Math.min(1, num(boss.progress))), color: bare(boss.color) ?? 'pink' } : null,
    holdingItem: bare(raw.holdingItem),
    usingItem: using ? { kind: bare(using.kind) ?? 'other', item: bare(using.item) ?? '', progress: Math.max(0, Math.min(1, num(using.progress, 1))) } : null,
  }
}

export function parseEvent(raw: unknown): McEvent | null {
  if (!isObj(raw)) return null
  const event = bare(raw.event)
  if (!event) return null
  return {
    event,
    amount: num(raw.amount),
    level: num(raw.level),
    distance: num(raw.distance, 16),
    source: bare(raw.source) ?? undefined,
    kind: bare(raw.kind) ?? undefined,
    to: bare(raw.to) ?? undefined,
    frame: bare(raw.frame) ?? undefined,
  }
}

/* --------------------------------------------------------------------- live */

const live: McFeed = { key: 'live', state: null, at: -1e9, events: [] }
let nextId = 1

/** Status for the UI (the desktop app's listener plus what arrived). */
export interface McStatus {
  /** the desktop app listens on 127.0.0.1:47823 */
  listening: boolean
  error: string | null
  /** Date.now() of the last accepted message, 0 = none yet */
  lastAt: number
  /** Date.now() of the last request with a wrong token */
  badTokenAt: number
  /** a Minecraft (Java) process runs; null = unknown (not Linux) */
  minecraft: boolean | null
  /** latest state, refreshed a few times a second for the status line */
  state: McState | null
  /** demo ("Vorschau") start on the performance clock (s), null = not playing */
  demoStart: number | null
}

export const useMinecraft = create<McStatus>(() => ({ listening: false, error: null, lastAt: 0, badTokenAt: 0, minecraft: null, state: null, demoStart: null }))

let uiAt = 0

/** A message from the mod (envelope `{v, seq, time, state, events}`, forwarded by the desktop app). */
export function feedMinecraft(msg: unknown) {
  if (!isObj(msg)) return
  const now = performance.now() / 1000
  const state = parseState(msg.state)
  live.state = state
  live.at = now
  if (Array.isArray(msg.events))
    for (const raw of msg.events.slice(0, 64)) {
      const e = parseEvent(raw)
      if (e) live.events.push({ id: nextId++, at: now, e })
    }
  live.events = live.events.filter((e) => now - e.at < 3).slice(-48)
  // The status line does not need 20 updates a second.
  if (now - uiAt > 0.25) {
    uiAt = now
    useMinecraft.setState({ lastAt: Date.now(), state })
  }
}

export function liveFeed(): McFeed {
  return live
}

/* --------------------------------------------------------------------- demo */

/** Length of the scripted demo in seconds. */
export const DEMO_S = 36

// A short adventure: sunny morning → rain and thunder at dusk → a fight with poison → diving until
// the air runs out → regeneration → into the Nether (fire, a ghast explosion, wither, a totem) →
// level-up → the End with the dragon.
const DEMO_EVENTS: [number, McEvent][] = [
  [8.3, { event: 'lightning', distance: 30 }],
  [10, { event: 'hurt', amount: 4 }],
  [11.2, { event: 'hurt', amount: 3 }],
  [12.6, { event: 'hurt', amount: 1 }],
  [13.6, { event: 'hurt', amount: 1 }],
  [18.6, { event: 'hurt', amount: 2 }],
  [20, { event: 'heal', amount: 1 }],
  [21, { event: 'heal', amount: 2 }],
  [22, { event: 'heal', amount: 2 }],
  [23, { event: 'portal', kind: 'nether' }],
  [25.2, { event: 'explosion', source: 'fireball', distance: 6 }],
  [25.3, { event: 'hurt', amount: 5 }],
  [27.4, { event: 'hurt', amount: 6 }],
  [27.5, { event: 'totem' }],
  [28.8, { event: 'levelup', level: 8 }],
  [30, { event: 'portal', kind: 'end', to: 'the_end' }],
  [32, { event: 'eat' }],
  [33.4, { event: 'advancement', frame: 'challenge' }],
]
const HOTBAR = ['diamond_sword', 'bow', 'torch', 'cooked_beef', 'water_bucket', 'oak_planks', 'golden_apple', 'ender_pearl', 'shield']

function demoState(d: number): McState {
  let health = 20
  let absorption = 0
  for (const [at, e] of DEMO_EVENTS) {
    if (at > d) break
    if (e.event === 'hurt') health -= e.amount ?? 0
    if (e.event === 'heal') health += e.amount ?? 0
    if (e.event === 'totem') {
      health = 1
      absorption = 8
    }
  }
  if (d > 30.5) health = Math.min(20, health + (d - 30.5) * 2)
  const nether = d >= 23.6 && d < 30.4
  const end = d >= 30.4
  const slot = d < 23 ? Math.floor(d / 4) % 9 : 0
  const rainy = d >= 5 && d < 23
  const under = d >= 14.2 && d < 19.2
  const effects: Record<string, number> = {}
  if (d >= 11.2 && d < 14.4) effects.poison = 0
  if (d >= 19.4 && d < 22.6) effects.regeneration = 1
  if (d >= 26.2 && d < 27.4) effects.wither = 0
  const level = d < 28.8 ? 7 : 8
  return {
    inWorld: true,
    paused: false,
    screen: null,
    health: Math.max(0, health),
    maxHealth: 20,
    absorption,
    food: Math.max(3, Math.round(20 - d * 0.45)) + (d >= 32 ? 6 : 0),
    saturation: d < 6 ? 5 : 0,
    air: under ? Math.max(-20, Math.round(300 - (d - 14.2) * 72)) : d < 19.2 ? 300 : Math.min(300, Math.round((d - 19.2) * 900)),
    maxAir: 300,
    armor: 14,
    toughness: 0,
    xpLevel: level,
    xpProgress: d < 28.8 ? Math.min(0.999, d / 28.8) : Math.min(1, (d - 28.8) / 9),
    selectedSlot: slot,
    hotbar: HOTBAR.map((id) => ({ id, count: 1 })),
    dimension: nether ? 'the_nether' : end ? 'the_end' : 'overworld',
    biome: nether ? (d < 26 ? 'nether_wastes' : 'soul_sand_valley') : end ? 'the_end' : 'plains',
    biomeTemperature: 0.8,
    timeOfDay: Math.round(1500 + d * 820),
    skyLight: 15,
    blockLight: 0,
    weather: !rainy ? 'clear' : d >= 7.5 && d < 13 ? 'thunder' : 'rain',
    rainStrength: rainy ? Math.min(1, (d - 5) * 1.2, (23 - d) * 1.2) : 0,
    underwater: under,
    inLava: false,
    onFire: d >= 24 && d < 25.8,
    freezing: 0,
    inPowderSnow: false,
    effects,
    gameMode: 'survival',
    sleeping: false,
    hardcore: false,
    bossBar: end ? { name: 'Enderdrache', progress: Math.max(0.2, 1 - (d - 30.4) * 0.12), color: 'pink' } : null,
    holdingItem: HOTBAR[slot],
    usingItem: slot === 1 && d > 5 && d < 7.8 ? { kind: 'bow', item: 'bow', progress: Math.min(1, (d - 5) / 1.6) } : null,
  }
}

/** The scripted demo as a feed, looping from `start` (s, performance clock). */
export function demoFeed(t: number, start = 0): McFeed {
  const run = t - start
  const loop = Math.floor(run / DEMO_S)
  const d = run - loop * DEMO_S
  const events: McFeed['events'] = []
  DEMO_EVENTS.forEach(([at, e], i) => {
    if (at <= d && d - at < 1.5) events.push({ id: loop * 1000 + i + 1, at: t - (d - at), e })
  })
  return { key: `demo:${start}`, state: demoState(d), at: t, events }
}

/** Plays the demo on the keyboard and in the previews ("Vorschau"); null stops it. */
export function playDemo(on: boolean) {
  useMinecraft.setState({ demoStart: on ? performance.now() / 1000 : null })
}

/** The feed the engine renders right now: the running demo, else live data. */
export function currentFeed(t: number): McFeed {
  const start = useMinecraft.getState().demoStart
  if (start != null) {
    if (t - start < DEMO_S) return demoFeed(t, start)
    useMinecraft.setState({ demoStart: null })
  }
  return live
}

/* ------------------------------------------------------------------- scene */

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  t0: number
  life: number
  kind: 'rain' | 'snow' | 'bubble' | 'ember' | 'soul' | 'splash' | 'spark'
  seed: number
}

interface Anim {
  kind: string
  t0: number
  /** strength 0..1 */
  k: number
  x: number
  y: number
  extra: string
}

/** Per-device renderer state (smoothed weights, particles, running animations). */
export interface McScene {
  feed: string
  lastId: number
  last: number
  particles: Particle[]
  anims: Anim[]
  spawn: Record<string, number>
  /** eased 0..1 weights */
  w: Record<string, number>
  slot: number
  slotAt: number
  hurtAt: number
  healAt: number
  boltAt: number
  airKeys: number
  popAt: Float32Array
}

export const newMcScene = (): McScene => ({
  feed: '',
  lastId: 0,
  last: 0,
  particles: [],
  anims: [],
  spawn: {},
  w: { idle: 1, over: 1, nether: 0, end: 0 },
  slot: -1,
  slotAt: -9,
  hurtAt: -9,
  healAt: -9,
  boltAt: 0,
  airKeys: 10,
  popAt: new Float32Array(10).fill(-9),
})

/* --------------------------------------------------------------------- keys */

interface Keys {
  /** lamp index per slot, -1 = key missing (boss: only the keys found, left to right) */
  hearts: number[]
  absorb: number[]
  hunger: number[]
  air: number[]
  armor: number[]
  xp: number[]
  boss: number[]
  space: number[]
  /** lamp position in key units */
  x: Float32Array
  y: Float32Array
  /** a random value per lamp (stars, sparkle) */
  r: Float32Array
}

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i)
// HID usages: QWERTZ positions (Z = 0x1c, Y = 0x1d).
const HEART_KEYS = range(0x1e, 0x27) // 1 … 0
const ABSORB_KEYS = [0x2d, 0x2e, 0x2a] // ß ´ ⌫
const HUNGER_KEYS = [0x14, 0x1a, 0x08, 0x15, 0x17, 0x1c, 0x18, 0x0c, 0x12, 0x13] // Q … P
const AIR_KEYS = [0x04, 0x16, 0x07, 0x09, 0x0a, 0x0b, 0x0d, 0x0e, 0x0f, 0x33] // A … Ö
const ARMOR_KEYS = [0x1d, 0x1b, 0x06, 0x19, 0x05, 0x11, 0x10, 0x36, 0x37, 0x38] // Y … -
const XP_KEYS = range(0x3a, 0x45) // F1 … F12
const BOSS_KEYS = [0x49, 0x4a, 0x4b, 0x4c, 0x4d, 0x4e] // Einfg Pos1 Bild↑ / Entf Ende Bild↓

const keyCache = new WeakMap<Layout, Keys>()

function keysOf(layout: Layout): Keys {
  let k = keyCache.get(layout)
  if (k) return k
  const byKey = new Map<number, number>()
  for (const l of layout.lamps) if (l.key && !byKey.has(l.key)) byKey.set(l.key, l.index)
  const map = (list: number[]) => list.map((c) => byKey.get(c) ?? -1)
  const n = layout.lamps.length
  k = {
    hearts: map(HEART_KEYS),
    absorb: map(ABSORB_KEYS),
    hunger: map(HUNGER_KEYS),
    air: map(AIR_KEYS),
    armor: map(ARMOR_KEYS),
    xp: map(XP_KEYS),
    // Sorted left to right: on compact boards these keys sit in different places.
    boss: map(BOSS_KEYS)
      .filter((i) => i >= 0)
      .sort((a, b) => layout.lamps[a].x - layout.lamps[b].x || layout.lamps[a].y - layout.lamps[b].y),
    space: layout.lamps.filter((l) => l.key === 0x2c).map((l) => l.index),
    x: Float32Array.from(layout.lamps, (l) => l.x / layout.pitch),
    y: Float32Array.from(layout.lamps, (l) => l.y / layout.pitch),
    r: new Float32Array(n),
  }
  for (let i = 0; i < n; i++) k.r[i] = hash(i * 7.31, 3.7)
  keyCache.set(layout, k)
  return k
}

/* ---------------------------------------------------------------- helpers */

function hash(x: number, y: number) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return n - Math.floor(n)
}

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
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (a: number, b: number, v: number) => {
  const k = clamp01((v - a) / (b - a))
  return k * k * (3 - 2 * k)
}
const mix = (a: RGB, b: RGB, k: number): RGB => {
  k = clamp01(k)
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
}
const scale = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k]

/* ---------------------------------------------------------------- palette */

const HEART: RGB = [235, 12, 24]
const HEART_POISON: RGB = [130, 170, 10]
const HEART_WITHER: RGB = [34, 22, 26]
const HEART_FROZEN: RGB = [110, 200, 255]
const HEART_EMPTY: RGB = [26, 2, 3]
const GOLD: RGB = [255, 190, 20]
const FOOD: RGB = [255, 120, 14]
const FOOD_HALF: RGB = [120, 46, 8]
const FOOD_HUNGER: RGB = [110, 160, 20]
const FOOD_EMPTY: RGB = [22, 9, 2]
const BUBBLE: RGB = [150, 225, 255]
const ARMOR: RGB = [170, 180, 200]
const XP: RGB = [110, 255, 30]
const XP_EMPTY: RGB = [6, 26, 2]
const WATER: RGB = [0, 40, 130]
const RAIN: RGB = [150, 195, 255]
const SNOW: RGB = [230, 240, 255]

const BOSS: Record<string, RGB> = {
  pink: [255, 60, 200],
  blue: [40, 120, 255],
  red: [255, 20, 20],
  green: [40, 255, 60],
  yellow: [255, 220, 0],
  purple: [170, 40, 255],
  white: [240, 240, 255],
}

/** A colour for the held item (space bar): by material or kind, so unknown mod items still get one. */
function itemColor(id: string | null): RGB | null {
  if (!id) return null
  const rules: [RegExp, RGB][] = [
    [/netherite/, [90, 60, 110]],
    [/diamond/, [40, 230, 230]],
    [/emerald/, [20, 230, 70]],
    [/gold|golden/, [255, 200, 30]],
    [/iron|chain|shield|shears|bucket$/, [190, 195, 210]],
    [/copper/, [230, 120, 70]],
    [/redstone/, [255, 20, 10]],
    [/lapis/, [30, 60, 230]],
    [/amethyst|ender_eye|chorus|shulker/, [170, 80, 255]],
    [/ender_pearl/, [20, 160, 130]],
    [/torch|lantern|campfire|blaze|fire_charge|flint_and_steel/, [255, 140, 30]],
    [/soul/, [40, 220, 255]],
    [/water/, [30, 90, 255]],
    [/lava|magma/, [255, 80, 0]],
    [/totem/, [255, 220, 60]],
    [/apple|beef|pork|mutton|chicken|cod|salmon|bread|carrot|potato|stew|pie|cookie|melon|berries/, [255, 110, 40]],
    [/potion/, [220, 60, 255]],
    [/bow|crossbow|arrow|stick|wood|planks|log|oak|spruce|birch|jungle|acacia|cherry|mangrove|bamboo/, [170, 110, 50]],
    [/stone|cobble|deepslate|andesite|diorite|granite|furnace/, [120, 120, 130]],
    [/grass|leaves|sapling|moss|vine|kelp/, [60, 200, 40]],
    [/tnt/, [255, 40, 30]],
    [/trident|prismarine|heart_of_the_sea|nautilus/, [40, 220, 200]],
    [/elytra|phantom/, [150, 140, 200]],
    [/mace|spear/, [160, 160, 175]],
  ]
  for (const [re, c] of rules) if (re.test(id)) return c
  return [200, 200, 210]
}

/* ------------------------------------------------------------------- events */

function trigger(sc: McScene, e: McEvent, at: number, W: number, H: number) {
  const add = (kind: string, k = 1, extra = '') => sc.anims.push({ kind, t0: at, k, x: W / 2, y: H / 2, extra })
  switch (e.event) {
    case 'hurt':
      sc.hurtAt = at
      add('hurt', Math.min(1, 0.4 + (e.amount ?? 1) / 8))
      break
    case 'heal':
      sc.healAt = at
      break
    case 'death':
      add('death')
      break
    case 'respawn':
      add('respawn')
      break
    case 'levelup':
      add('levelup')
      break
    case 'totem':
      add('totem')
      break
    case 'lightning':
      add('lightning', clamp01(1.25 - (e.distance ?? 30) / 96))
      break
    case 'explosion':
      add('explosion', clamp01(1.3 - (e.distance ?? 8) / 24), e.source ?? '')
      break
    case 'eat':
    case 'drink':
      add(e.event)
      break
    case 'blockbreak':
      sc.anims.push({ kind: 'break', t0: at, k: 0.6, x: Math.random() * W, y: H * (0.4 + Math.random() * 0.5), extra: '' })
      break
    case 'itempickup':
      add('pickup')
      break
    case 'advancement':
      add('advancement', 1, e.frame ?? 'task')
      break
    case 'sleep':
      add('sleep')
      break
    case 'portal':
      add('portal', 1, e.kind === 'end' ? 'end' : 'nether')
      break
  }
  if (sc.anims.length > 24) sc.anims.splice(0, sc.anims.length - 24)
}

const ANIM_S: Record<string, number> = {
  hurt: 0.45,
  death: 3,
  respawn: 1.2,
  levelup: 1.4,
  totem: 2.4,
  lightning: 0.7,
  explosion: 1.2,
  eat: 0.6,
  drink: 0.6,
  break: 0.25,
  pickup: 0.35,
  advancement: 2,
  sleep: 2.5,
  portal: 1.6,
}

/* ------------------------------------------------------------------ render */

/** Renders one frame of "Minecraft live" into `out` (0..255 sRGB, 3 per lamp). `t` in seconds. */
export function renderMinecraft(layout: Layout, sc: McScene, feed: McFeed | null, t: number, out: Float32Array, layers: McLayers) {
  const L = { ...DEFAULT_MC_LAYERS, ...layers }
  const K = keysOf(layout)
  const n = layout.lamps.length
  const W = layout.width / layout.pitch
  const H = layout.height / layout.pitch
  const dt = Math.max(0, Math.min(0.1, t - sc.last))
  sc.last = t

  const set = (i: number, c: RGB, k = 1) => {
    if (i < 0) return
    out[i * 3] = c[0] * k
    out[i * 3 + 1] = c[1] * k
    out[i * 3 + 2] = c[2] * k
  }
  const blend = (i: number, c: RGB, k: number) => {
    if (i < 0) return
    k = clamp01(k)
    for (let j = 0; j < 3; j++) out[i * 3 + j] += (c[j] - out[i * 3 + j]) * k
  }
  const dim = (i: number, k: number) => {
    for (let j = 0; j < 3; j++) out[i * 3 + j] *= k
  }
  const ease = (name: string, target: number, rate = 3) => {
    const w = sc.w[name] ?? 0
    return (sc.w[name] = w + (target - w) * (1 - Math.exp(-dt * rate)))
  }

  // Source switch (live ↔ demo): forget particles and event bookkeeping.
  const key = feed?.key ?? ''
  if (key !== sc.feed) {
    sc.feed = key
    sc.lastId = 0
    sc.anims = []
    sc.particles = []
  }
  const raw = feed?.state ?? null
  const live = !!raw && raw.inWorld && !raw.paused && t - (feed?.at ?? -1e9) < STALE_S
  const st = live ? raw : null

  // New one-shot events (only fresh ones: nothing replays after switching effects).
  if (feed)
    for (const ev of feed.events) {
      if (ev.id <= sc.lastId) continue
      sc.lastId = ev.id
      if (live && t - ev.at < 1.5) trigger(sc, ev.e, ev.at, W, H)
    }

  /* ---- smoothed weights */
  const idle = ease('idle', live ? 0 : 1, 2)
  const dimId = st?.dimension ?? ''
  const nether = ease('nether', st ? (dimId === 'the_nether' ? 1 : 0) : (sc.w.nether ?? 0), 2.5)
  const end = ease('end', st ? (dimId === 'the_end' ? 1 : 0) : (sc.w.end ?? 0), 2.5)
  const over = Math.max(0, 1 - nether - end)
  const fx = st?.effects ?? {}
  const sky = st ? clamp01(st.skyLight / 15) : 1
  const cave = ease('cave', st && dimId === 'overworld' ? clamp01(1 - st.skyLight / 9) * ('night_vision' in fx ? 0.3 : 1) : 0, 1.5)
  const wet = st?.weather === 'rain' || st?.weather === 'thunder'
  const rain = ease('rain', st && L.weather && wet ? Math.max(0.35, st.rainStrength) * (1 - cave) : 0, 1.2)
  const snow = ease('snow', st && L.weather && st.weather === 'snow' ? Math.max(0.35, st.rainStrength) * (1 - cave) : 0, 1.2)
  const thunder = ease('thunder', st && L.weather && st.weather === 'thunder' ? 1 - cave : 0, 1.2)
  const water = ease('water', st && L.overlays && st.underwater ? 1 : 0, 5)
  const lava = ease('lava', st && L.overlays && st.inLava ? 1 : 0, 6)
  const fire = ease('fire', st && L.overlays && st.onFire && !st.inLava ? ('fire_resistance' in fx ? 0.55 : 1) : 0, 6)
  const frost = ease('frost', st && L.overlays ? Math.max(st.freezing, st.inPowderSnow ? 0.25 : 0) : 0, 3)
  const dark = ease('dark', st && L.overlays && ('blindness' in fx || 'darkness' in fx) ? 1 : 0, 2)
  const dead = ease('dead', st && st.health <= 0 ? 1 : 0, 2)
  const sleep = ease('sleep', st?.sleeping ? 1 : 0, 1)

  /* ---- background */
  const tod = (((st?.timeOfDay ?? 6000) % 24000) + 24000) % 24000
  const sunH = Math.sin((2 * Math.PI * tod) / 24000) // 1 noon, -1 midnight
  const day = smooth(-0.18, 0.28, sunH)
  const twilight = Math.exp(-((sunH / 0.2) ** 2))
  const storm = Math.max(rain, snow * 0.6)
  const skyTop = mix(mix([3, 5, 20], [30, 100, 255], day), [22, 26, 38], storm * 0.85 + thunder * 0.1)
  const skyLow = mix(mix(mix([8, 12, 36], [130, 195, 255], day), [255, 100, 30], twilight * 0.85 * (1 - storm)), [34, 38, 50], storm * 0.8)
  const sunU = (tod < 12500 ? tod / 12500 : (tod - 12500) / 11500) * W
  const sunV = (1 - Math.abs(sunH)) * H * 0.75 + 0.3
  const moon = tod >= 12500
  const biome = st?.biome ?? ''
  const temp = st?.biomeTemperature ?? 0.8
  const ground: RGB = /ocean|river/.test(biome)
    ? [10, 60, 180]
    : /desert|beach/.test(biome)
      ? [220, 185, 100]
      : /badlands/.test(biome)
        ? [200, 85, 35]
        : /mushroom/.test(biome)
          ? [130, 90, 140]
          : temp < 0.15 || /snow|frozen|ice/.test(biome)
            ? [210, 225, 245]
            : /jungle|swamp/.test(biome)
              ? [30, 150, 20]
              : [50, 170, 25]
  const nb = st?.biome ?? 'nether_wastes'
  const netherBase: RGB = /soul/.test(nb) ? [0, 40, 50] : /warped/.test(nb) ? [0, 50, 45] : /crimson/.test(nb) ? [80, 0, 10] : /basalt/.test(nb) ? [30, 26, 30] : [60, 6, 0]
  const netherGlow: RGB = /soul/.test(nb) ? [40, 220, 255] : /warped/.test(nb) ? [20, 230, 180] : /crimson/.test(nb) ? [255, 30, 40] : [255, 90, 0]
  const bright = 0.35 + 0.65 * sky

  for (let i = 0; i < n; i++) {
    const x = K.x[i]
    const y = K.y[i]
    const v = y / H
    let c: RGB = [0, 0, 0]
    if (L.scene && over > 0.001) {
      // Overworld: sky gradient, sun or moon, stars, ground in the biome's colour on the bottom row.
      let o = mix(skyTop, skyLow, v * v)
      const sd = Math.hypot(x - sunU, (y - sunV) * 1.3)
      if (moon) o = mix(o, [190, 205, 255], clamp01(1 - sd / 1.1) * 0.9 * (1 - storm))
      else o = mix(o, [255, 235, 140], clamp01(1 - sd / 1.8) * (1 - storm * 0.8))
      if (K.r[i] > 0.82 && v < 0.8) o = mix(o, [255, 255, 255], (1 - day) * (1 - storm) * (0.25 + 0.75 * Math.max(0, Math.sin(t * (1 + K.r[i] * 3) + K.r[i] * 40))) * 0.8)
      if (v > 0.84) o = scale(ground, 0.3 + 0.7 * day * (1 - storm * 0.5))
      // Caves: stone and torch light instead of the sky.
      if (cave > 0.01) {
        const torch = clamp01((st?.blockLight ?? 0) / 15) * (0.75 + 0.25 * noise(x * 0.8, t * 3))
        o = mix(o, mix([14, 14, 18], [255, 130, 40], torch * 0.8), cave)
      }
      c = scale(o, over * bright)
    }
    if (L.scene && nether > 0.001) {
      const f = fbm(x * 0.35, y * 0.5 - t * 0.35)
      const glow = clamp01((v - 0.3) * 1.5 + (f - 0.5) * 0.9)
      const nc = mix(netherBase, netherGlow, glow * glow)
      c = [c[0] + nc[0] * nether, c[1] + nc[1] * nether, c[2] + nc[2] * nether]
    }
    if (L.scene && end > 0.001) {
      const f = fbm(x * 0.25 + t * 0.05, y * 0.4)
      let ec = mix([6, 0, 14], [70, 15, 110], f * f * 1.6)
      if (K.r[i] > 0.78 && v < 0.8) ec = mix(ec, [240, 230, 255], 0.5 + 0.5 * Math.sin(t * 2 + K.r[i] * 50))
      if (v > 0.84) ec = [70, 70, 40]
      c = [c[0] + ec[0] * end, c[1] + ec[1] * end, c[2] + ec[2] * end]
    }
    if (!L.scene) c = [4, 4, 6]
    // Not in a world (menu, paused, no data): a calm grass block that breathes.
    if (idle > 0.001) {
      const b = 0.55 + 0.25 * Math.sin(t * 0.9 + x * 0.25)
      const ic: RGB = v < 0.3 ? [40, 150, 20] : mix([90, 55, 25], [60, 35, 15], noise(x * 1.3, y * 1.3))
      c = mix(c, scale(ic, b), idle)
    }
    if (sleep > 0.01) c = mix(c, [10, 8, 30], sleep * 0.8)
    set(i, c)
  }

  /* ---- particles: rain, snow, bubbles, embers */
  const spawnRate = (name: string, perSecond: number, make: () => Particle) => {
    const acc = (sc.spawn[name] ?? 0) + perSecond * dt
    let k = Math.floor(acc)
    sc.spawn[name] = acc - k
    while (k-- > 0 && sc.particles.length < 260) sc.particles.push(make())
  }
  const rnd = Math.random
  if (rain > 0.01) spawnRate('rain', rain * W * 1.6, () => ({ x: rnd() * (W + 2), y: -1, vx: -1.2, vy: 11 + rnd() * 4, t0: t, life: 2, kind: 'rain', seed: rnd() }))
  if (snow > 0.01) spawnRate('snow', snow * W * 0.45, () => ({ x: rnd() * W, y: -0.6, vx: 0, vy: 1.1 + rnd() * 0.8, t0: t, life: 9, kind: 'snow', seed: rnd() }))
  if (water > 0.01) spawnRate('bubble', water * W * 0.35, () => ({ x: rnd() * W, y: H + 0.5, vx: 0, vy: -(2 + rnd() * 1.6), t0: t, life: 4, kind: 'bubble', seed: rnd() }))
  if (nether > 0.3 && L.scene) {
    const soul = /soul/.test(nb)
    spawnRate('ember', nether * W * 0.18, () => ({ x: rnd() * W, y: H + 0.3, vx: (rnd() - 0.5) * 0.6, vy: -(0.8 + rnd() * 0.9), t0: t, life: 8, kind: soul ? 'soul' : 'ember', seed: rnd() }))
  }
  if (end > 0.3 && L.scene) spawnRate('spark', end * W * 0.08, () => ({ x: rnd() * W, y: H * rnd(), vx: 0, vy: -0.25, t0: t, life: 2.5, kind: 'spark', seed: rnd() }))
  const keep: Particle[] = []
  for (const p of sc.particles) {
    const age = t - p.t0
    p.x += p.vx * dt
    p.y += p.vy * dt
    if (p.kind === 'rain' && p.y > H + 0.2) {
      // A small splash where the drop lands.
      if (keep.length < 260) keep.push({ x: p.x, y: H - 0.4, vx: 0, vy: 0, t0: t, life: 0.25, kind: 'splash', seed: p.seed })
      continue
    }
    if (age > p.life || p.y < -1.5 || p.y > H + 1) continue
    keep.push(p)
  }
  sc.particles = keep

  const lampsNear = (px: number, py: number, rx: number, ry: number, f: (i: number, dx: number, dy: number) => void) => {
    for (let i = 0; i < n; i++) {
      const dx = K.x[i] - px
      const dy = K.y[i] - py
      if (dx > -rx && dx < rx && dy > -ry && dy < ry) f(i, dx, dy)
    }
  }
  const drawParticles = (front: boolean) => {
    for (const p of sc.particles) {
      const age = t - p.t0
      // Rain and snow fall over everything (faintly over the bars); the rest stays behind them.
      if (front !== (p.kind === 'rain' || p.kind === 'snow' || p.kind === 'splash')) continue
      switch (p.kind) {
        case 'rain': {
          const c = mix(RAIN, [210, 225, 255], thunder * 0.3)
          // A streak: bright head, tail above it, slanted with the wind.
          lampsNear(p.x, p.y, 0.75, 2.2, (i, dx, dy) => {
            const sx = dx + (dy * p.vx) / p.vy
            const along = dy < 0 ? clamp01(1 + dy / 1.9) : clamp01(1 - dy / 0.45)
            const k = clamp01(1 - Math.abs(sx) / 0.6) * along * (0.55 + 0.45 * p.seed) * Math.min(1, rain * 1.4)
            blendMasked(i, c, k)
          })
          break
        }
        case 'splash':
          lampsNear(p.x, p.y, 1, 0.8, (i, dx, dy) => blendMasked(i, RAIN, clamp01(1 - Math.hypot(dx, dy) / 0.9) * (1 - age / p.life) * 0.5))
          break
        case 'snow': {
          const sx = p.x + Math.sin(t * 1.6 + p.seed * 20) * 0.5
          lampsNear(sx, p.y, 0.8, 0.8, (i, dx, dy) => blendMasked(i, SNOW, clamp01(1 - Math.hypot(dx, dy) / 0.75) * 0.9 * Math.min(1, snow * 1.5)))
          break
        }
        case 'bubble': {
          const bx = p.x + Math.sin(t * 4 + p.seed * 30) * 0.35
          lampsNear(bx, p.y, 0.8, 0.8, (i, dx, dy) => {
            const d = Math.hypot(dx, dy)
            blend(i, BUBBLE, clamp01(1 - d / 0.7) * water)
          })
          break
        }
        case 'ember':
        case 'soul': {
          const c: RGB = p.kind === 'soul' ? [60, 230, 255] : [255, 150, 30]
          const fade = Math.sin(Math.PI * clamp01(age / p.life))
          lampsNear(p.x, p.y, 0.7, 0.7, (i, dx, dy) => blend(i, c, clamp01(1 - Math.hypot(dx, dy) / 0.6) * fade * nether))
          break
        }
        case 'spark':
          lampsNear(p.x, p.y, 0.6, 0.6, (i, dx, dy) => blend(i, [200, 120, 255], clamp01(1 - Math.hypot(dx, dy) / 0.55) * Math.sin(Math.PI * (age / p.life)) * end))
          break
      }
    }
  }
  // Bars get only a faint touch of rain and snow so they stay readable.
  const mask = new Float32Array(n)
  const blendMasked = (i: number, c: RGB, k: number) => blend(i, c, k * (1 - mask[i] * 0.7))

  drawParticles(false)

  /* ---- overlays: water, lava, fire, frost, effects */
  if (water > 0.01)
    for (let i = 0; i < n; i++) {
      const caustic = 0.5 + 0.5 * Math.sin(K.x[i] * 0.9 + t * 1.7) * Math.sin(K.y[i] * 1.3 - t * 1.1)
      blend(i, mix(WATER, [20, 120, 200], caustic * (0.3 + 0.7 * sky)), water * 0.8)
    }
  if (lava > 0.01)
    for (let i = 0; i < n; i++) {
      const f = fbm(K.x[i] * 0.5 + t * 0.6, K.y[i] * 0.6 - t * 0.9)
      blend(i, mix([200, 30, 0], [255, 200, 40], f * f * 1.5), lava * 0.95)
    }
  if (fire > 0.01)
    for (let i = 0; i < n; i++) {
      const v = K.y[i] / H
      const f = fbm(K.x[i] * 0.55, K.y[i] * 0.7 + t * 3.2)
      const flame = clamp01((v - 0.15) * 1.5 + (f - 0.5) * 1.3)
      blend(i, mix([255, 30, 0], [255, 210, 40], flame * flame), flame * fire)
    }
  if (frost > 0.01) {
    const reach = frost * (H / 2 + 1.2)
    for (let i = 0; i < n; i++) {
      const edge = Math.min(K.x[i], W - K.x[i], K.y[i] * 1.6, (H - K.y[i]) * 1.6)
      const k = clamp01((reach - edge) / 1.3 + (K.r[i] - 0.5) * 0.5)
      blend(i, mix([120, 200, 255], [235, 250, 255], K.r[i]), k * 0.9)
    }
  }
  if (st && L.overlays) {
    const edgeK = (i: number) => clamp01(1 - Math.min(K.x[i], W - K.x[i], K.y[i] * 1.5, (H - K.y[i]) * 1.5) / 3)
    if ('poison' in fx) for (let i = 0; i < n; i++) blend(i, [90, 160, 0], edgeK(i) * (0.45 + 0.15 * Math.sin(t * 3)))
    if ('wither' in fx)
      for (let i = 0; i < n; i++) {
        dim(i, 0.55)
        blend(i, [12, 6, 8], edgeK(i) * 0.8)
      }
    if ('nausea' in fx)
      for (let i = 0; i < n; i++) blend(i, Math.sin(t * 1.3 + K.x[i] * 0.4) > 0 ? [120, 40, 160] : [40, 140, 70], 0.3 + 0.15 * Math.sin(t * 2 + K.y[i]))
    if ('conduit_power' in fx || 'dolphins_grace' in fx) for (let i = 0; i < n; i++) blend(i, [30, 220, 210], edgeK(i) * 0.4)
    // Low health: the edges pulse red like a heartbeat.
    if (st.health > 0 && st.health <= 4 && st.gameMode !== 'creative' && st.gameMode !== 'spectator') {
      const ph = (t * 1.6) % 1
      const beat = Math.max(Math.exp(-(((ph - 0.08) / 0.05) ** 2)), 0.6 * Math.exp(-(((ph - 0.26) / 0.05) ** 2)))
      for (let i = 0; i < n; i++) blend(i, [200, 0, 0], edgeK(i) * beat * 0.8)
    }
  }
  if (dark > 0.01) {
    const k = 1 - dark * ('darkness' in fx ? 0.82 + 0.12 * Math.sin(t * 2.2) : 0.9)
    for (let i = 0; i < n; i++) dim(i, k)
  }
  if (dead > 0.01)
    for (let i = 0; i < n; i++) {
      dim(i, 1 - dead * 0.7)
      blend(i, [90, 0, 0], dead * (0.5 + 0.15 * Math.sin(t * 1.5)))
    }

  /* ---- HUD bars */
  const survival = !!st && st.gameMode !== 'creative' && st.gameMode !== 'spectator'
  const barsK = L.bars ? 1 - idle : 0
  const put = (i: number, c: RGB, k = 1) => {
    if (i < 0 || k <= 0) return
    blend(i, c, k * barsK)
    mask[i] = Math.max(mask[i], k * barsK)
  }
  if (st && survival && barsK > 0.01) {
    // Hearts: one key per heart (more max health → more points per key); half hearts dim.
    const per = Math.max(2, st.maxHealth / 10)
    const low = st.health <= 4
    const blink = low ? 0.55 + 0.45 * Math.abs(Math.sin(t * 7)) : 1
    const hurtFlash = clamp01(1 - (t - sc.hurtAt) / 0.35)
    const healGlow = clamp01(1 - (t - sc.healAt) / 0.5)
    const full = 'wither' in fx ? HEART_WITHER : 'poison' in fx ? HEART_POISON : st.freezing > 0.5 ? HEART_FROZEN : HEART
    const regen = 'regeneration' in fx
    K.hearts.forEach((i, h) => {
      const f = clamp01((st.health - h * per) / per)
      // Hardcore hearts are a shade darker, like their texture.
      let c = f >= 0.99 ? full : f > 0 ? scale(full, 0.22 + 0.3 * f) : HEART_EMPTY
      if (st.hardcore && f > 0) c = scale(c, 0.8)
      let k = f > 0 ? blink : 1
      // Regeneration: a wave runs along the hearts.
      if (regen && f > 0) {
        const wv = Math.max(0, Math.cos(((h - t * 9) % 10) * 0.65))
        c = mix(c, [255, 120, 160], wv * wv * 0.6)
        k = 1
      }
      if (shake(st.health, low, t, h)) k *= 0.4
      put(i, c, k)
      if (hurtFlash > 0) put(i, [255, 255, 255], hurtFlash * 0.85)
      if (healGlow > 0 && f > 0) put(i, [255, 160, 200], healGlow * 0.5)
    })
    // Absorption: gold hearts right after the red ones (4 points per key).
    if (st.absorption > 0)
      K.absorb.forEach((i, h) => {
        const f = clamp01((st.absorption - h * 4) / 4)
        if (f > 0) put(i, f >= 0.99 ? GOLD : scale(GOLD, 0.3 + 0.3 * f))
      })
    // Hunger: drumsticks drain from the right like in the game; low food shivers.
    const hungry = 'hunger' in fx
    const sat = clamp01(st.saturation / 20)
    K.hunger.forEach((i, h) => {
      const slot = 9 - h // rightmost key = first drumstick
      const f = clamp01((st.food - slot * 2) / 2)
      let c = f >= 0.99 ? (hungry ? FOOD_HUNGER : mix(FOOD, [255, 200, 60], sat * 0.4)) : f > 0 ? (hungry ? scale(FOOD_HUNGER, 0.4) : FOOD_HALF) : FOOD_EMPTY
      if (st.food <= 6 && f > 0 && Math.sin(t * 13 + h * 2.1) > 0.6) c = scale(c, 0.45)
      put(i, c)
    })
    // Air: bubbles only while not full; a popping bubble flashes once.
    const air = clamp01(st.air / st.maxAir)
    const airKeys = Math.ceil(air * 10 - 0.001)
    if (airKeys < sc.airKeys) for (let b = airKeys; b < sc.airKeys && b < 10; b++) sc.popAt[9 - b] = t
    sc.airKeys = airKeys
    if (air < 0.999 || t - Math.max(...sc.popAt) < 0.4)
      K.air.forEach((i, h) => {
        const slot = 9 - h
        const f = clamp01(air * 10 - slot)
        const pop = clamp01(1 - (t - sc.popAt[h]) / 0.35)
        if (f > 0) put(i, mix([30, 90, 160], BUBBLE, f), 0.95)
        else put(i, [4, 10, 30], 0.6)
        if (pop > 0) put(i, [255, 255, 255], pop)
      })
    else sc.popAt.fill(-9)
    // Armour: chestplates, two points per key; tough armour shines a little bluer.
    if (st.armor > 0) {
      const tint = mix(ARMOR, [120, 220, 255], clamp01(st.toughness / 8))
      K.armor.forEach((i, h) => {
        const f = clamp01((st.armor - h * 2) / 2)
        if (f > 0) put(i, f >= 0.99 ? tint : scale(tint, 0.35), 0.9)
      })
    }
  }
  if (st && barsK > 0.01 && st.gameMode !== 'spectator' && st.gameMode !== 'creative') {
    // XP: F1–F12 fill with the progress; the level-up sparkle comes from the event.
    const p = st.xpProgress * K.xp.length
    K.xp.forEach((i, h) => {
      const f = clamp01(p - h)
      put(i, f > 0 ? mix(scale(XP, 0.25), XP, f) : XP_EMPTY)
    })
  }
  if (st?.bossBar && barsK > 0.01) {
    const c = BOSS[st.bossBar.color] ?? BOSS.pink
    const p = st.bossBar.progress * K.boss.length
    K.boss.forEach((i, h) => {
      const f = clamp01(p - h)
      put(i, f > 0 ? mix(scale(c, 0.2), c, f) : scale(c, 0.08))
    })
  }

  /* ---- hotbar: selected slot on 1–9, held item on the space bar */
  if (st && L.hotbar && st.gameMode !== 'spectator') {
    const slot = Math.max(0, Math.min(8, Math.round(st.selectedSlot)))
    if (slot !== sc.slot) {
      sc.slot = slot
      sc.slotAt = t
    }
    const i = K.hearts[slot]
    if (i >= 0) {
      const flashK = clamp01(1 - (t - sc.slotAt) / 0.3)
      blend(i, [255, 255, 255], 0.38 + 0.08 * Math.sin(t * 4) + flashK * 0.5)
      mask[i] = 1
    }
    const held = itemColor(st.holdingItem)
    const use = st.usingItem
    for (const s of K.space) {
      if (!held && !use) continue
      let c = held ?? [200, 200, 210]
      let k = 0.75
      if (use) {
        // Drawing a bow or eating: the space bar charges up and is white-hot when ready.
        const p = use.progress
        if (use.kind === 'bow' || use.kind === 'crossbow' || use.kind === 'trident' || use.kind === 'spear') c = mix(c, [255, 255, 255], p * p)
        else if (use.kind === 'eat' || use.kind === 'drink') c = mix(c, use.kind === 'drink' ? [80, 140, 255] : FOOD, 0.5 + 0.5 * Math.sin(t * 14))
        k = 0.5 + 0.5 * p
        if (p >= 1 && (use.kind === 'bow' || use.kind === 'crossbow')) k = 0.75 + 0.25 * Math.sin(t * 18)
      }
      blend(s, c, k)
      mask[s] = 1
    }
  }

  drawParticles(true)

  /* ---- one-shot animations */
  if (!L.events) sc.anims = []
  sc.anims = sc.anims.filter((a) => t - a.t0 < (ANIM_S[a.kind] ?? 1))
  for (const a of sc.anims) {
    const age = Math.max(0, t - a.t0)
    const p = age / (ANIM_S[a.kind] ?? 1)
    switch (a.kind) {
      case 'hurt':
        for (let i = 0; i < n; i++) blend(i, [255, 0, 0], a.k * Math.exp(-age * 7) * 0.85)
        break
      case 'death':
        for (let i = 0; i < n; i++) blend(i, mix([255, 0, 0], [60, 0, 0], p), (1 - p * 0.6) * 0.9)
        break
      case 'respawn':
        for (let i = 0; i < n; i++) blend(i, [255, 255, 255], (1 - p) * 0.7)
        break
      case 'levelup': {
        // A green-gold wave pours down from the F row; the XP keys flash.
        const front = p * (H + 2)
        for (let i = 0; i < n; i++) {
          const d = Math.abs(K.y[i] - front)
          blend(i, mix([120, 255, 40], [255, 230, 60], K.r[i]), clamp01(1 - d / 1.3) * (1 - p * 0.5))
        }
        for (const i of K.xp) if (i >= 0) blend(i, [255, 255, 160], (1 - p) * (0.6 + 0.4 * Math.sin(age * 30)))
        break
      }
      case 'totem': {
        // Gold and green rings burst out from the middle, with sparkles.
        for (let i = 0; i < n; i++) {
          const d = Math.hypot(K.x[i] - a.x, (K.y[i] - a.y) * 1.4)
          const r = age * 9
          const ring = Math.max(clamp01(1 - Math.abs(d - r) / 1.4), clamp01(1 - Math.abs(d - (r - 4)) / 1.2) * 0.8)
          const c: RGB = Math.floor((d - r) / 2) % 2 ? [255, 200, 30] : [90, 255, 70]
          blend(i, c, ring * (1 - p))
          if (K.r[i] > 0.85 && Math.sin(age * 25 + K.r[i] * 90) > 0.5) blend(i, [255, 255, 200], (1 - p) * 0.8)
        }
        break
      }
      case 'lightning': {
        const k = age < 0.07 ? 1 : age < 0.14 ? 0.15 : age < 0.24 ? 0.85 : Math.exp(-(age - 0.24) * 7) * 0.6
        for (let i = 0; i < n; i++) blend(i, [235, 240, 255], k * a.k)
        break
      }
      case 'explosion': {
        // Shock wave: a white-hot flash, then an orange ring that turns to smoke.
        const r = age * 15
        for (let i = 0; i < n; i++) {
          const d = Math.hypot(K.x[i] - a.x, (K.y[i] - a.y) * 1.5)
          const ring = clamp01(1 - Math.abs(d - r) / 1.8)
          blend(i, mix([255, 240, 200], [255, 90, 0], p * 2), ring * (1 - p) * a.k)
          if (age < 0.12) blend(i, a.extra === 'creeper' ? [200, 255, 200] : [255, 255, 255], (1 - age / 0.12) * a.k)
          if (d < r - 2) blend(i, [40, 36, 34], 0.5 * (1 - p) * a.k)
        }
        break
      }
      case 'eat':
      case 'drink':
        for (const i of K.hunger) if (i >= 0) blend(i, a.kind === 'eat' ? [255, 220, 120] : [120, 170, 255], (1 - p) * (0.5 + 0.5 * Math.sin(age * 25 + i)))
        break
      case 'break':
        lampsNear(a.x, a.y, 0.9, 0.9, (i, dx, dy) => blend(i, [160, 120, 80], clamp01(1 - Math.hypot(dx, dy) / 0.8) * (1 - p) * a.k))
        break
      case 'pickup': {
        const i = K.hearts[Math.max(0, Math.min(8, sc.slot))]
        if (i >= 0) blend(i, [255, 255, 255], (1 - p) * 0.9)
        break
      }
      case 'advancement': {
        // A banner sweeps across the top rows: yellow for tasks and goals, purple for challenges.
        const challenge = a.extra === 'challenge'
        const x0 = p * (W + 6) - 3
        for (let i = 0; i < n; i++) {
          if (K.y[i] > H * 0.55) continue
          const d = Math.abs(K.x[i] - x0)
          blend(i, challenge ? [190, 70, 255] : [255, 220, 60], clamp01(1 - d / 2.5) * (1 - p * 0.3))
          if (challenge && K.r[i] > 0.8) blend(i, [255, 255, 255], (1 - p) * Math.max(0, Math.sin(age * 20 + K.r[i] * 60)) * 0.7)
        }
        break
      }
      case 'sleep':
        for (let i = 0; i < n; i++) blend(i, [6, 6, 30], Math.sin(Math.PI * p) * 0.85)
        break
      case 'portal': {
        const endPortal = a.extra === 'end'
        for (let i = 0; i < n; i++) {
          const ang = Math.atan2(K.y[i] - a.y, K.x[i] - a.x)
          const d = Math.hypot(K.x[i] - a.x, K.y[i] - a.y)
          const swirl = 0.5 + 0.5 * Math.sin(ang * 3 + d * 0.9 - age * 8)
          const c: RGB = endPortal ? (K.r[i] > 0.75 ? [120, 255, 220] : [6, 10, 20]) : mix([90, 0, 200], [210, 120, 255], swirl)
          blend(i, c, Math.sin(Math.PI * p) * 0.9)
        }
        break
      }
    }
  }
  // Thunderstorms flash on their own now and then (besides the mod's lightning events).
  if (thunder > 0.5 && L.events) {
    if (t > sc.boltAt + 30) sc.boltAt = t + 3 + Math.random() * 6
    else if (t > sc.boltAt) {
      sc.anims.push({ kind: 'lightning', t0: t, k: 0.45, x: 0, y: 0, extra: '' })
      sc.boltAt = t + 5 + Math.random() * 9
    }
  }
}

/** Low health: hearts jitter at random like in the game. */
function shake(health: number, low: boolean, t: number, h: number) {
  if (!low || health <= 0) return false
  return hash(Math.floor(t * 12), h) > 0.8
}
