// "Merken": messages saved on this device only (nothing goes to the server). The snippet is kept with the id,
// because the message itself may later be out of the loaded history.

import { create } from 'zustand'
import type { Message } from './protocol'
import { displayName } from './protocol'
import { load, save } from './storage'

export interface Bookmark {
  channelId: string
  messageId: string
  author: string
  /** A short one-line excerpt of the message. */
  text: string
  /** When the message was written. */
  at: number
  /** When it was saved here; the list shows the newest first. */
  savedAt: number
}

const MAX = 500

/** `pulse` counts saves, so the rail button can answer each one; it is not stored. */
/** Valid JSON of the wrong shape (hand-edited or from an old version) counts as empty. */
const objectOr = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Bookmark>) : {})

export const useBookmarks = create<{ items: Record<string, Bookmark>; pulse: number }>(() => ({
  items: objectOr(load<unknown>('lumen.bookmarks', {})),
  pulse: 0,
}))

export const isBookmarked = (messageId: string) => Object.hasOwn(useBookmarks.getState().items, messageId)

/** Saves or un-saves a message; returns true when it is saved now. */
export function toggleBookmark(m: Message): boolean {
  const { items, pulse } = useBookmarks.getState()
  if (Object.hasOwn(items, m.id)) {
    const next = { ...items }
    delete next[m.id]
    useBookmarks.setState({ items: next })
    return false
  }
  const text = m.content.trim().replace(/\s+/g, ' ').slice(0, 140) || (m.attachments?.length ? 'Anhang' : '')
  const next = { ...items, [m.id]: { channelId: m.channel_id, messageId: m.id, author: displayName(m.author), text, at: m.created_at, savedAt: Date.now() } }
  // Over the limit the oldest saves make room.
  const keys = Object.keys(next)
  if (keys.length > MAX) for (const k of keys.sort((a, b) => next[a].savedAt - next[b].savedAt).slice(0, keys.length - MAX)) delete next[k]
  useBookmarks.setState({ items: next, pulse: pulse + 1 })
  return true
}

export function removeBookmark(messageId: string) {
  const next = { ...useBookmarks.getState().items }
  delete next[messageId]
  useBookmarks.setState({ items: next })
}

useBookmarks.subscribe((s, prev) => {
  if (s.items !== prev.items) save('lumen.bookmarks', s.items)
})
