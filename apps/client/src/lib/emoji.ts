// Emoji index built from the bundled dataset (emoji-data.ts): search, shortcodes, recents, emoji-only detection.

import { EMOJI_CATEGORIES } from './emoji-data'
import { load, save } from './storage'

export interface Emoji {
  char: string
  /** Shortcodes without colons, first one is the canonical name. */
  codes: string[]
  name: string
  /** Lowercased search haystack (english name, shortcodes, german keywords). */
  search: string
  category: string
}

export interface EmojiCategory {
  id: string
  label: string
  emojis: Emoji[]
}

export const CATEGORIES: EmojiCategory[] = EMOJI_CATEGORIES.map((c) => ({
  id: c.id,
  label: c.label,
  emojis: c.data.split('\n').map((row) => {
    const [char, codes, name, de] = row.split('\t')
    return {
      char,
      codes: codes.split(','),
      name,
      search: `${name} ${codes.replace(/[_,]/g, ' ')} ${de ?? ''}`.toLowerCase(),
      category: c.id,
    }
  }),
}))

export const ALL_EMOJIS: Emoji[] = CATEGORIES.flatMap((c) => c.emojis)
const BY_CHAR = new Map(ALL_EMOJIS.map((e) => [e.char, e]))
// Also without FE0F: a toned ✌🏽 has lost the FE0F of ✌️.
for (const e of ALL_EMOJIS) if (!BY_CHAR.has(e.char.replace(/️/g, ''))) BY_CHAR.set(e.char.replace(/️/g, ''), e)
const BY_CODE = new Map<string, Emoji>()
for (const e of ALL_EMOJIS) for (const c of e.codes) if (!BY_CODE.has(c)) BY_CODE.set(c, e)

/** Preferred display shortcode: the first hand-picked alias (e.g. `joy`) or the generated name. */
export const shortName = (e: Emoji) => e.codes[1] ?? e.codes[0]

export const findEmoji = (char: string) =>
  BY_CHAR.get(char) ?? BY_CHAR.get(char.replace(/️/g, '')) ?? BY_CHAR.get(char.replace(TONES_RE, '').replace(/️/g, ''))
export const emojiByCode = (code: string) => BY_CODE.get(code.toLowerCase())

/** Ranked search: exact shortcode > shortcode prefix > word prefix > substring. */
export function searchEmojis(query: string, limit = 120): Emoji[] {
  const q = query.trim().toLowerCase().replace(/^:|:$/g, '')
  if (!q) return []
  // The haystack has "_" as spaces, so "thumbs_up" has to be looked up as "thumbs up".
  const terms = q.replace(/_/g, ' ').trim().split(/\s+/)
  const scored: [number, Emoji][] = []
  for (const e of ALL_EMOJIS) {
    if (!terms.every((t) => e.search.includes(t))) continue
    let score = 0
    for (const c of e.codes) {
      if (c === q) score = Math.max(score, 100)
      else if (c.startsWith(q)) score = Math.max(score, 60 - c.length * 0.5)
    }
    if (!score) score = (` ${e.search}`).includes(` ${terms[0]}`) ? 30 : 10
    scored.push([score, e])
  }
  scored.sort((a, b) => b[0] - a[0])
  return scored.slice(0, limit).map((x) => x[1])
}

// ---------- Skin tone ----------

/** Fitzpatrick modifiers 🏻 … 🏿; index 0 of the setting is "none" (the yellow default). */
export const TONES = ['', '\u{1F3FB}', '\u{1F3FC}', '\u{1F3FD}', '\u{1F3FE}', '\u{1F3FF}']
const TONES_RE = /[\u{1F3FB}-\u{1F3FF}]/gu
const HAS_TONE = /[\u{1F3FB}-\u{1F3FF}]/u
// Emoji_Modifier_Base from Unicode's emoji-data.txt (Emoji 16.0), as ranges.
const TONE_BASES: [number, number][] = (
  '261d,26f9,270a-270d,1f385,1f3c2-1f3c4,1f3c7,1f3ca-1f3cc,1f442-1f443,1f446-1f450,1f466-1f478,1f47c,1f481-1f483,1f485-1f487,1f48f,1f491,' +
  '1f4aa,1f574-1f575,1f57a,1f590,1f595-1f596,1f645-1f647,1f64b-1f64f,1f6a3,1f6b4-1f6b6,1f6c0,1f6cc,1f90c,1f90f,1f918-1f91f,1f926,1f930-1f939,' +
  '1f93c-1f93e,1f977,1f9b5-1f9b6,1f9b8-1f9b9,1f9bb,1f9cd-1f9cf,1f9d1-1f9dd,1fac3-1fac5,1faf0-1faf8'
)
  .split(',')
  .map((r) => {
    const [a, b = a] = r.split('-')
    return [parseInt(a, 16), parseInt(b, 16)]
  })
const isToneBase = (cp: number) => TONE_BASES.some(([a, b]) => cp >= a && cp <= b)

const TONE_KEY = 'lumen.emoji.tone'
let tone = load<number>(TONE_KEY, 0)
if (!(tone >= 0 && tone < TONES.length)) tone = 0
const toneListeners = new Set<() => void>()
export const getTone = () => tone
export function setTone(t: number) {
  tone = t >= 0 && t < TONES.length ? t : 0
  save(TONE_KEY, tone)
  for (const l of toneListeners) l()
}
// Another window of the app (a popped-out chat) changed it: follow along.
if (typeof window !== 'undefined')
  addEventListener('storage', (e) => {
    if (e.key !== TONE_KEY) return
    const t = load<number>(TONE_KEY, 0)
    if (t === tone) return
    tone = t >= 0 && t < TONES.length ? t : 0
    for (const l of toneListeners) l()
  })
/** For useSyncExternalStore: every open picker follows a change. */
export function subscribeTone(l: () => void) {
  toneListeners.add(l)
  return () => void toneListeners.delete(l)
}

// Favourites ("Zu Favoriten hinzufügen", as in Discord): unicode emoji by their untoned character, custom ones by
// their reaction key `c:<id>`. Local to this device, newest last, shown on top of the picker.
const FAV_KEY = 'lumen.emoji.favorites'
const FAV_MAX = 60
const readFavs = () => ((v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, FAV_MAX) : []))(load<unknown>(FAV_KEY, []))
let favs: string[] = readFavs()
const favListeners = new Set<() => void>()
export const getFavorites = () => favs
export const isFavorite = (key: string) => favs.includes(key)
/** Adds or removes `key`; returns whether it is a favourite now (false also when the list is full). */
export function toggleFavorite(key: string): boolean {
  const on = !favs.includes(key)
  if (on && favs.length >= FAV_MAX) return false
  favs = on ? [...favs, key] : favs.filter((k) => k !== key)
  save(FAV_KEY, favs)
  for (const l of favListeners) l()
  return on
}
if (typeof window !== 'undefined')
  addEventListener('storage', (e) => {
    if (e.key !== FAV_KEY) return
    favs = readFavs()
    for (const l of favListeners) l()
  })
export function subscribeFavorites(l: () => void) {
  favListeners.add(l)
  return () => void favListeners.delete(l)
}

/**
 * `char` in the chosen skin tone, when it takes one: the modifier goes right after the one person in it (in place
 * of a following FE0F). Emoji with several people (families) or none stay as they are, they have no single tone.
 */
export function withTone(char: string, t = tone): string {
  const mod = TONES[t]
  if (!mod || HAS_TONE.test(char)) return char
  const cps = [...char]
  const bases = cps.filter((c) => isToneBase(c.codePointAt(0)!))
  if (bases.length !== 1 || !isToneBase(cps[0].codePointAt(0)!)) return char
  return cps[0] + mod + cps.slice(cps[1] === '\uFE0F' ? 2 : 1).join('')
}

// ---------- Recently used ----------

const RECENT_KEY = 'lumen.emoji.recent'
const RECENT_MAX = 32
const DEFAULT_RECENT = ['👍', '❤️', '😂', '🔥', '🎉', '👀', '😭', '🙏']

export function getRecent(): string[] {
  const list = load<string[]>(RECENT_KEY, [])
  return list.length ? list : DEFAULT_RECENT
}

/** Remembered without its skin tone: the list shows the tone chosen now. */
export function pushRecent(toned: string) {
  const char = findEmoji(toned)?.char ?? toned
  const list = load<string[]>(RECENT_KEY, []).filter((c) => c !== char)
  list.unshift(char)
  save(RECENT_KEY, list.slice(0, RECENT_MAX))
}

/** Six quick reactions: recent ones first, padded with defaults. */
export function quickReactions(): string[] {
  const out: string[] = []
  for (const c of [...getRecent(), ...DEFAULT_RECENT]) if (!out.includes(c) && out.length < 6) out.push(c)
  return out.map((c) => withTone(c))
}

// ---------- Text helpers ----------

const PICTO = /\p{Extended_Pictographic}/u
const REGIONAL = /^[\u{1F1E6}-\u{1F1FF}]{2}$/u
const KEYCAP = /^[0-9#*]️?⃣$/u
const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null

/** Number of emoji if the text consists only of emoji (and whitespace), up to `max`; otherwise 0. */
export function emojiOnlyCount(text: string, max = 27): number {
  const t = text.trim()
  if (!t || !segmenter) return 0
  let n = 0
  for (const { segment } of segmenter.segment(t)) {
    if (/^\s+$/.test(segment)) continue
    if (!(PICTO.test(segment) || REGIONAL.test(segment) || KEYCAP.test(segment))) return 0
    if (++n > max) return 0
  }
  return n
}

/** Replaces complete `:shortcode:` occurrences with emoji (e.g. when sending). */
export function replaceShortcodes(text: string): string {
  return text.replace(/:([a-z0-9_+-]{2,}):/gi, (m, code: string) => {
    const e = emojiByCode(code)
    return e ? withTone(e.char) : m
  })
}

/** Detects an in-progress `:query` right before the caret. */
export function shortcodeQuery(beforeCaret: string): string | null {
  const m = /(^|\s):([\w+-]{2,})$/.exec(beforeCaret)
  return m ? m[2] : null
}
