// Local message search: free words plus `von:name` (or `from:`, also matching the server nickname), `erwähnt:name`
// (or `mentions:`, an @mention of them in the text),
// `hat:bild|video|ton|datei|link|sticker|reaktion|pin|antwort|ort|stern|aufgabe|umfrage|event|weitergeleitet` (Discord's English
// names too: has:image, sound, file, poll …), `#kanal` (or `in:kanal`) and the days
// `am:` / `vor:` / `nach:` (also `during:` / `before:` / `after:`) with heute, gestern, 24.12. or 2026-12-24,
// "an exact phrase" in quotes and -word to leave out messages with that word.
// Everything is compared "folded": lower case, without accents or umlaut dots, ß as ss.

import { mediaType } from './attachments'
import { isBookmarked } from './bookmarks'
import type { Message } from './protocol'
import { hasTask } from './tasks'

/** `hat:` filters that the data on this device can answer. */
export const HAS_FILTERS = ['bild', 'video', 'ton', 'datei', 'link', 'sticker', 'reaktion', 'pin', 'antwort', 'ort', 'stern', 'aufgabe', 'umfrage', 'event', 'weitergeleitet'] as const

const XYZ_BODY = String.raw`xyz(?:\s*:)?\s+(-?\d{1,8})[,\s]+(-?\d{1,4})[,\s]+(-?\d{1,8})(?=\s|$)`

/** Same pattern the chat uses to turn "XYZ 80 64 -30" into a coordinate card; anchored, so it parses one token. */
export const XYZ = new RegExp(`^${XYZ_BODY}`, 'i')

const XYZ_ANYWHERE = new RegExp(XYZ_BODY, 'gi')

/** The coordinate has to start the text or follow whitespace. (A lookbehind would be shorter, but it is a syntax error on Safari < 16.4 and kills the whole bundle.) */
export const startsWord = (text: string, i: number) => i === 0 || /\s/.test(text[i - 1])

/** Whether the text contains a shared coordinate. */
export function hasCoords(text: string): boolean {
  for (const m of text.matchAll(XYZ_ANYWHERE)) if (startsWord(text, m.index ?? 0)) return true
  return false
}

/** Folds text for comparison; `map[i]` is the index in `text` of the character that folded character `i` came from. */
export function fold(text: string): { s: string; map: number[] } {
  let s = ''
  const map: number[] = []
  let at = 0
  for (const ch of text) {
    // ø, ł and đ carry no separate accent mark, so NFD leaves them as they are.
    const f = ch.toLowerCase().replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/đ/g, 'd').normalize('NFD').replace(/\p{M}/gu, '')
    for (let k = 0; k < f.length; k++) map.push(at)
    s += f
    at += ch.length
  }
  return { s, map }
}

export const foldText = (text: string) => fold(text).s

export interface Query {
  /** Folded words and "quoted phrases" that must all appear. */
  words: string[]
  /** Folded -words: messages containing one of them (as a whole word) are left out. */
  not: string[]
  /** `not` as whole-word patterns, built once per query. */
  notRe: RegExp[]
  from: string | null
  /** Messages with an @mention of this (folded) name prefix. */
  mentions: string | null
  has: string[]
  channel: string | null
  /** Only messages from this moment on / before it (unix ms), from the day filters. */
  after: number | null
  before: number | null
}

const DAY_WORDS: Record<string, number> = { heute: 0, today: 0, gestern: -1, yesterday: -1, vorgestern: -2 }

/** Start of the named day (local time), or null. "24.12." without a year is the last one that is not ahead. */
export function dayStart(t: string, now = new Date()): number | null {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  if (Object.hasOwn(DAY_WORDS, t)) return d.setDate(d.getDate() + DAY_WORDS[t])
  let y: number, mo: number, da: number
  let guessYear = false
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t)
  const de = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2}|\d{4})?)?$/.exec(t)
  if (iso) [y, mo, da] = [Number(iso[1]), Number(iso[2]), Number(iso[3])]
  else if (de) {
    ;[da, mo] = [Number(de[1]), Number(de[2])]
    guessYear = !de[3]
    y = !de[3] ? d.getFullYear() : de[3].length === 2 ? 2000 + Number(de[3]) : Number(de[3])
  } else return null
  // Without a year: the latest such day that is not in the future (29.02. may lie up to 8 years back).
  for (let back = 0; back <= (guessYear ? 8 : 0); back++) {
    d.setFullYear(y - back, mo - 1, da)
    if (d.getMonth() !== mo - 1 || d.getDate() !== da) continue
    if (guessYear && d.getTime() > now.getTime()) continue
    return d.getTime()
  }
  return null
}
const nextDay = (start: number) => {
  const d = new Date(start)
  return d.setDate(d.getDate() + 1)
}

const PINNED = /^(?:pinned|angeheftet):(true|ja|yes|wahr|false|nein|no|falsch)?$/
const PIN_YES = /^(true|ja|yes|wahr)$/

const wholeWord = (w: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^\\p{L}\\p{N}])`, 'u')

export function parseQuery(query: string, withChannels: boolean): Query {
  const q: Query = { words: [], not: [], notRe: [], from: null, mentions: null, has: [], channel: null, after: null, before: null }
  // "a phrase" stays one piece, also after an operator or minus (von:"Max M", -"gute nacht"); an unclosed quote
  // runs to the end while it is being typed.
  for (const [, lead, phrase, plain] of query.matchAll(/([^\s"]*)"([^"]*)"?|(\S+)/g)) {
    const t = phrase !== undefined ? foldText(`${lead}${phrase}`).trim().replace(/\s+/g, ' ') : foldText(plain)
    // A lone "-" (or -" being typed) filters nothing yet.
    if (!t || t === '-') continue
    // A quoted phrase alone is just text: "-30 grad" or "am: Montag" is searched for as written.
    if (phrase !== undefined && !lead) {
      q.words.push(t)
      continue
    }
    if (t.startsWith('-')) {
      q.not.push(t.slice(1))
      q.notRe.push(wholeWord(t.slice(1)))
      continue
    }
    // Discord's "pinned:true" is "hat:pin" here ("pinned:false" filters nothing, like an empty operator).
    const pinned = PINNED.exec(t)
    if (pinned) {
      if (PIN_YES.test(pinned[1] ?? '')) q.has.push('pin')
      continue
    }
    const op = /^(von|from|erwahnt|erwaehnt|mentions|hat|has|am|during|on|vor|before|nach|after):(.*)$/.exec(t)
    if (op) {
      // A half-typed operator ("von:") filters nothing yet.
      if (!op[2]) continue
      const day = /^(am|during|on|vor|before|nach|after)$/.test(op[1]) ? dayStart(op[2]) : undefined
      if (day === null) continue
      if (day !== undefined) {
        if (op[1] === 'vor' || op[1] === 'before') q.before = day
        else if (op[1] === 'nach' || op[1] === 'after') q.after = nextDay(day)
        else {
          q.after = day
          q.before = nextDay(day)
        }
      } else if (op[1] === 'von' || op[1] === 'from') q.from = op[2].replace(/^@/, '')
      else if (op[1] === 'erwahnt' || op[1] === 'erwaehnt' || op[1] === 'mentions') q.mentions = op[2].replace(/^@/, '')
      else q.has.push(Object.hasOwn(HAS_ALIAS, op[2]) ? HAS_ALIAS[op[2]] : op[2])
    } else if (withChannels && (t.startsWith('#') || /^in:/.test(t))) {
      // Discord's "in:kanal" (also "in:#kanal") is the same as "#kanal".
      const name = t.replace(/^in:/, '').replace(/^#/, '')
      if (name) q.channel = name
    } else q.words.push(t)
  }
  return q
}

/** Discord's English `has:` names (and a few plurals) for the filters above. */
const HAS_ALIAS: Record<string, string> = {
  image: 'bild', images: 'bild', bilder: 'bild', videos: 'video', sound: 'ton', audio: 'ton', file: 'datei', dateien: 'datei',
  links: 'link', forward: 'weitergeleitet', forwarded: 'weitergeleitet', poll: 'umfrage', reaction: 'reaktion', pinned: 'pin', reply: 'antwort', task: 'aufgabe',
}

/** The filter a single `hat:` / `has:` word stands for (aliases resolved), or null for any other word. */
export function hasFilterOf(token: string): string | null {
  const pinned = PINNED.exec(foldText(token))
  if (pinned) return PIN_YES.test(pinned[1] ?? '') ? 'pin' : null
  const m = /^(?:hat|has):(.+)$/.exec(foldText(token))
  return m ? (Object.hasOwn(HAS_ALIAS, m[1]) ? HAS_ALIAS[m[1]] : m[1]) : null
}

const HAS_TEST: Record<string, (m: Message) => boolean> = {
  bild: (m) => !!m.attachments?.some((a) => a.content_type.startsWith('image/')),
  video: (m) => !!m.attachments?.some((a) => a.content_type.startsWith('video/') || mediaType(a.filename).startsWith('video/')),
  ton: (m) => !!m.attachments?.some((a) => a.content_type.startsWith('audio/') || mediaType(a.filename).startsWith('audio/')),
  datei: (m) => !!m.attachments?.length,
  sticker: (m) => /^<sticker:[^>]+>$/.test(m.content.trim()),
  link: (m) => /https?:\/\/\S/.test(m.content),
  reaktion: (m) => m.reactions.some((r) => r.user_ids.length > 0),
  pin: (m) => !!m.pinned,
  antwort: (m) => m.reply_to != null,
  ort: (m) => hasCoords(m.content),
  stern: (m) => isBookmarked(m.id),
  aufgabe: (m) => hasTask(m.content),
  umfrage: (m) => !!m.poll,
  event: (m) => !!m.event,
  // The source line ForwardDialog puts under every forwarded message.
  weitergeleitet: (m) => /(?:^|\n)-# Weitergeleitet von .+ aus \S+\s*$/.test(m.content),
}

/** The (folded) names @mentioned in a text, without code spans or e-mail addresses. */
const mentionsIn = (text: string) =>
  [...foldText(text.replace(/`[^`]*`/g, ' ')).matchAll(/(?:^|[^\w.@])@([\w.-]+)/g)].map((x) => x[1])

/** Whether a message passes every condition. The channel is the caller's business. `nameOf` gives the name shown
 *  for the author here (the server nickname), which `von:` matches as well. */
export function matches(m: Message, q: Query, nameOf?: (u: Message['author']) => string): boolean {
  // Any word of a shown name counts: "von:müller" finds "Max Müller".
  const from = q.from
  const named = (name: string) => {
    const f = foldText(name)
    return f.startsWith(from!) || f.split(/\s+/).some((w) => w.startsWith(from!))
  }
  if (from && !foldText(m.author.username).startsWith(from) && !named(m.author.display_name ?? '') && !(nameOf && named(nameOf(m.author)))) return false
  if (q.mentions && !mentionsIn(m.content).some((n) => n.startsWith(q.mentions!))) return false
  if ((q.after !== null && m.created_at < q.after) || (q.before !== null && m.created_at >= q.before)) return false
  if (!q.has.every((h) => Object.hasOwn(HAS_TEST, h) && HAS_TEST[h](m))) return false
  if (!q.words.length && !q.not.length) return true
  const hay = foldText([m.content, ...(m.attachments ?? []).map((a) => a.filename)].join(' ')).replace(/\s+/g, ' ')
  // Left out are whole words only: "-an" must not drop every message with "dann" in it.
  return q.words.every((w) => hay.includes(w)) && !q.notRe.some((re) => re.test(hay))
}


/** Character ranges of `text` that match one of the (already folded) words. */
export function highlightRanges(text: string, words: string[]): [number, number][] {
  if (!words.length) return []
  const { s, map } = fold(text)
  // Longest first: with "ab" and "abc" all of "abc" lights up.
  const re = new RegExp([...words].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|'), 'g')
  const out: [number, number][] = []
  for (const m of s.matchAll(re)) {
    if (!m[0]) continue
    const a = m.index ?? 0
    const last = map[a + m[0].length - 1]
    let end = last + (text.codePointAt(last)! > 0xffff ? 2 : 1)
    // A separate accent after the last letter ("e" + U+0301) belongs to it.
    while (end < text.length && /\p{M}/u.test(text[end])) end++
    out.push([map[a], end])
  }
  return out
}
