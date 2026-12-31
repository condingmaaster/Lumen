// Keywords ("Stichwörter"): words that notify and highlight a message like a mention, only on this device.
// A keyword matches as a whole word, case-insensitive ("lumen" hits "Lumen!" but not "Lumens").

import { create } from 'zustand'
import { load, save } from './storage'

const KEY = 'lumen.keywords'
export const MAX_KEYWORDS = 20

const stored = load<unknown>(KEY, [])
export const useKeywords = create<{ words: string[] }>(() => ({
  words: Array.isArray(stored) ? stored.filter((w): w is string => typeof w === 'string' && !!w.trim()).slice(0, MAX_KEYWORDS) : [],
}))

function put(words: string[]) {
  useKeywords.setState({ words })
  save(KEY, words.length ? words : null)
}

/** Adds a keyword; gives false when it is empty, already there or the list is full. */
export function addKeyword(word: string): boolean {
  const w = word.trim().replace(/\s+/g, ' ').slice(0, 40)
  const { words } = useKeywords.getState()
  if (!w || words.length >= MAX_KEYWORDS || words.some((x) => x.toLowerCase() === w.toLowerCase())) return false
  put([...words, w])
  return true
}

export const removeKeyword = (word: string) => put(useKeywords.getState().words.filter((w) => w !== word))

let cache: { words: string[]; re: RegExp | null } = { words: [], re: null }
function pattern(words: string[]) {
  if (cache.words !== words) {
    const alts = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    // Letters and digits of any script count as word characters, so "Jona" stays out of "Jonas".
    cache = { words, re: alts.length ? new RegExp(`(^|[^\\p{L}\\p{N}_])(${alts.join('|')})(?![\\p{L}\\p{N}_])`, 'iu') : null }
  }
  return cache.re
}

/** Whether a message text holds one of the keywords. */
export const hasKeyword = (text: string, words = useKeywords.getState().words) => !!text && !!pattern(words)?.test(text)
