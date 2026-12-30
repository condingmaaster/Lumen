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
const BY_CODE = new Map<string, Emoji>()
for (const e of ALL_EMOJIS) for (const c of e.codes) if (!BY_CODE.has(c)) BY_CODE.set(c, e)

/** Preferred display shortcode: the first hand-picked alias (e.g. `joy`) or the generated name. */
export const shortName = (e: Emoji) => e.codes[1] ?? e.codes[0]

export const findEmoji = (char: string) => BY_CHAR.get(char) ?? BY_CHAR.get(char.replace(/️/g, ''))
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

// ---------- Recently used ----------

const RECENT_KEY = 'lumen.emoji.recent'
const RECENT_MAX = 32
const DEFAULT_RECENT = ['👍', '❤️', '😂', '🔥', '🎉', '👀', '😭', '🙏']

export function getRecent(): string[] {
  const list = load<string[]>(RECENT_KEY, [])
  return list.length ? list : DEFAULT_RECENT
}

export function pushRecent(char: string) {
  const list = load<string[]>(RECENT_KEY, []).filter((c) => c !== char)
  list.unshift(char)
  save(RECENT_KEY, list.slice(0, RECENT_MAX))
}

/** Six quick reactions: recent ones first, padded with defaults. */
export function quickReactions(): string[] {
  const out: string[] = []
  for (const c of [...getRecent(), ...DEFAULT_RECENT]) if (!out.includes(c) && out.length < 6) out.push(c)
  return out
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
  return text.replace(/:([a-z0-9_+-]{2,}):/gi, (m, code: string) => emojiByCode(code)?.char ?? m)
}

/** Detects an in-progress `:query` right before the caret. */
export function shortcodeQuery(beforeCaret: string): string | null {
  const m = /(^|\s):([\w+-]{2,})$/.exec(beforeCaret)
  return m ? m[2] : null
}
