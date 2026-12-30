// Local message search: free words plus `von:name` (or `from:`, also matching the server nickname),
// `hat:bild|video|datei|link|reaktion|pin|antwort|ort|stern|aufgabe|umfrage|event` and `#kanal`.
// Everything is compared "folded": lower case, without accents or umlaut dots, ß as ss.

import { isBookmarked } from './bookmarks'
import type { Message } from './protocol'
import { hasTask } from './tasks'

/** `hat:` filters that the data on this device can answer. */
export const HAS_FILTERS = ['bild', 'video', 'datei', 'link', 'reaktion', 'pin', 'antwort', 'ort', 'stern', 'aufgabe', 'umfrage', 'event'] as const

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
    const f = ch.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}/gu, '')
    for (let k = 0; k < f.length; k++) map.push(at)
    s += f
    at += ch.length
  }
  return { s, map }
}

export const foldText = (text: string) => fold(text).s

export interface Query {
  words: string[]
  from: string | null
  has: string[]
  channel: string | null
}

export function parseQuery(query: string, withChannels: boolean): Query {
  const q: Query = { words: [], from: null, has: [], channel: null }
  for (const raw of query.split(/\s+/)) {
    const t = foldText(raw)
    if (!t) continue
    const op = /^(von|from|hat|has):(.*)$/.exec(t)
    if (op) {
      // A half-typed operator ("von:") filters nothing yet.
      if (!op[2]) continue
      if (op[1] === 'von' || op[1] === 'from') q.from = op[2].replace(/^@/, '')
      else q.has.push(op[2])
    } else if (withChannels && t.startsWith('#')) {
      if (t.length > 1) q.channel = t.slice(1)
    } else q.words.push(t)
  }
  return q
}

const HAS_TEST: Record<string, (m: Message) => boolean> = {
  bild: (m) => !!m.attachments?.some((a) => a.content_type.startsWith('image/')),
  video: (m) => !!m.attachments?.some((a) => a.content_type.startsWith('video/')),
  datei: (m) => !!m.attachments?.length,
  link: (m) => /https?:\/\/\S/.test(m.content),
  reaktion: (m) => m.reactions.some((r) => r.user_ids.length > 0),
  pin: (m) => !!m.pinned,
  antwort: (m) => m.reply_to != null,
  ort: (m) => hasCoords(m.content),
  stern: (m) => isBookmarked(m.id),
  aufgabe: (m) => hasTask(m.content),
  umfrage: (m) => !!m.poll,
  event: (m) => !!m.event,
}

/** Whether a message passes every condition. The channel is the caller's business. `nameOf` gives the name shown
 *  for the author here (the server nickname), which `von:` matches as well. */
export function matches(m: Message, q: Query, nameOf?: (u: Message['author']) => string): boolean {
  if (
    q.from &&
    !foldText(m.author.username).startsWith(q.from) &&
    !foldText(m.author.display_name ?? '').startsWith(q.from) &&
    !(nameOf && foldText(nameOf(m.author)).startsWith(q.from))
  )
    return false
  if (!q.has.every((h) => Object.hasOwn(HAS_TEST, h) && HAS_TEST[h](m))) return false
  if (!q.words.length) return true
  const hay = foldText([m.content, ...(m.attachments ?? []).map((a) => a.filename)].join(' '))
  return q.words.every((w) => hay.includes(w))
}

/** Character ranges of `text` that match one of the (already folded) words. */
export function highlightRanges(text: string, words: string[]): [number, number][] {
  if (!words.length) return []
  const { s, map } = fold(text)
  const re = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
  const out: [number, number][] = []
  for (const m of s.matchAll(re)) {
    if (!m[0]) continue
    const a = m.index ?? 0
    const last = map[a + m[0].length - 1]
    out.push([map[a], last + (text.codePointAt(last)! > 0xffff ? 2 : 1)])
  }
  return out
}
