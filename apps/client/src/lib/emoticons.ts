// Emoticons to emoji on sending (as Discord's "Emoticons automatisch in Emojis umwandeln"): ":)" becomes 🙂.
// Only free-standing ones (between spaces or at the ends), never inside code, links or words. On by default,
// switchable on this device.

import { create } from 'zustand'
import { load, onOtherTab, save } from './storage'

const KEY = 'lumen.emoticons'

const read = () => ({ on: load<unknown>(KEY, true) !== false })
export const useEmoticons = create<{ on: boolean }>(read)
onOtherTab(KEY, () => useEmoticons.setState(read()))
export const setEmoticons = (on: boolean) => {
  useEmoticons.setState({ on })
  save(KEY, on)
}

const MAP: Record<string, string> = {
  ':)': '🙂', ':-)': '🙂', '(:': '🙂',
  ':(': '🙁', ':-(': '🙁',
  ':D': '😄', ':-D': '😄',
  ';)': '😉', ';-)': '😉',
  ':P': '😛', ':p': '😛', ':-P': '😛', ':-p': '😛',
  ':O': '😮', ':o': '😮', ':-O': '😮',
  ":'(": '😢',
  ':|': '😐',
  ':/': '😕', ':-/': '😕',
  ':*': '😘',
  'xD': '😆', 'XD': '😆',
  // Not "B)" / "8)": those start list items ("8) Eier", "Teil B)").
  'B-)': '😎', '8-)': '😎',
  '>:(': '😠',
  '<3': '❤️', '</3': '💔',
}

/** The text with free-standing emoticons turned into emoji, code spans and blocks left as they are. */
export function convertEmoticons(text: string): string {
  if (!useEmoticons.getState().on) return text
  // Odd parts are code (```block``` or `span`), untouched.
  return text
    .split(/(```[\s\S]*?```|`[^`]+`)/)
    .map((part, i) => (i % 2 ? part : part.replace(/(^|\s)(\S+)(?=\s|$)/g, (m, pre: string, tok: string) => (Object.hasOwn(MAP, tok) ? pre + MAP[tok] : m))))
    .join('')
}
