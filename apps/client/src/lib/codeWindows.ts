// Code blocks opened as a window ("code:<hash>"): the code itself is kept on this device (the last few),
// so the window still shows it after a reload, whichever message it came from.

import { panelKey, popChat } from './dock'
import { load, save } from './storage'

export interface CodeSnippet {
  text: string
  lang?: string
}

const KEY = 'lumen.codeWindows'
const MAX = 12
const stored = load<unknown>(KEY, [])
const snippets = new Map<string, CodeSnippet>(
  (Array.isArray(stored) ? stored : []).filter((e): e is [string, CodeSnippet] => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1]?.text === 'string'),
)

// The same code gives the same window (a second click brings it to the front instead of a copy).
function hash(s: string) {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

/** Keeps the code and gives its dock key. */
export function rememberCode(c: CodeSnippet) {
  const id = hash(`${c.lang ?? ''}\n${c.text}`)
  snippets.delete(id)
  snippets.set(id, c)
  for (const old of [...snippets.keys()].slice(0, -MAX)) snippets.delete(old)
  save(KEY, [...snippets])
  return panelKey('code', id)
}

export const popCode = (c: CodeSnippet) => popChat(rememberCode(c))
export const codeOf = (id: string) => snippets.get(id)

/** The window's name: the language and the first line that says something. */
export function codeName(id: string) {
  const c = snippets.get(id)
  if (!c) return 'Code'
  const first = c.text.split('\n').find((l) => l.trim())?.trim() ?? ''
  const short = first.length > 40 ? `${[...first].slice(0, 40).join('')}…` : first
  return [c.lang ? c.lang.toUpperCase() : 'Code', short].filter(Boolean).join(' · ')
}
