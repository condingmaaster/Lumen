// Keywords ("Stichwörter"): words that notify and highlight a message like a mention, only on this device.
// A keyword matches as a whole word, case-insensitive ("lumen" hits "Lumen!" but not "Lumens").

import { create } from 'zustand'
import { load, onOtherTab, save } from './storage'

const KEY = 'lumen.keywords'
export const MAX_KEYWORDS = 20

// By characters, not UTF-16 units: an emoji at the end is never cut in half.
const clean = (word: string) => [...word.trim().replace(/\s+/g, ' ')].slice(0, 40).join('')

// Stored words are checked again: trimmed, without doubles (a hand-edited entry must not break the list).
function read() {
  const stored = load<unknown>(KEY, [])
  const words = (Array.isArray(stored) ? stored : []).filter((w): w is string => typeof w === 'string').map(clean)
  return { words: words.filter((w, i) => w && words.findIndex((x) => x.toLowerCase() === w.toLowerCase()) === i).slice(0, MAX_KEYWORDS) }
}
export const useKeywords = create<{ words: string[] }>(read)
onOtherTab(KEY, () => useKeywords.setState(read()))

function put(words: string[]) {
  useKeywords.setState({ words })
  save(KEY, words.length ? words : null)
}

/** Adds a keyword; gives false when it is empty, already there or the list is full. */
export function addKeyword(word: string): boolean {
  const w = clean(word)
  const { words } = useKeywords.getState()
  if (!w || words.length >= MAX_KEYWORDS || words.some((x) => x.toLowerCase() === w.toLowerCase())) return false
  put([...words, w])
  return true
}

export const removeKeyword = (word: string) => put(useKeywords.getState().words.filter((w) => w !== word))

let cache: { words: string[]; re: RegExp | null } = { words: [], re: null }
function pattern(words: string[]) {
  if (cache.words !== words) {
    // A space in a keyword stands for any run of spaces or a line break.
    const alts = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'))
    // Letters, their accents and digits of any script count as word characters, so "Jona" stays out of "Jonas".
    cache = { words, re: alts.length ? new RegExp(`(^|[^\\p{L}\\p{M}\\p{N}_])(${alts.join('|')})(?![\\p{L}\\p{M}\\p{N}_])`, 'iu') : null }
  }
  return cache.re
}

// Tokens, links and code are not what someone wrote: "<sticker:…>", "<t:…:R>", "<:lumen:…>", "https://lumen.example" or `lumen`.
const prose = (text: string) => text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ').replace(/<[^<>\s]+>/g, ' ').replace(/\bhttps?:\/\/\S+/gi, ' ')

/** Whether a message text holds one of the keywords. */
export const hasKeyword = (text: string, words = useKeywords.getState().words) => !!text && !!words.length && !!pattern(words)?.test(prose(text))
