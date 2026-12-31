// "Merken": messages saved on this device only (nothing goes to the server). The snippet is kept with the id,
// because the message itself may later be out of the loaded history.
// "Später erinnern" saves the message too, with a time: then a notice (and a desktop notification when Lumen is in
// the background) brings it back, as long as Lumen is open then or opened later.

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
  /** "Später erinnern": when to bring it back (gone once it did). */
  remindAt?: number
}

const MAX = 500

/** `pulse` counts saves, so the rail button can answer each one; it is not stored. */
/** Valid JSON of the wrong shape (hand-edited or from an old version) counts as empty. */
const objectOr = (v: unknown): Record<string, Bookmark> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const out: Record<string, Bookmark> = {}
  for (const [id, b] of Object.entries(v as Record<string, unknown>)) {
    if (!b || typeof b !== 'object' || typeof (b as Bookmark).messageId !== 'string') continue
    const { remindAt, ...rest } = b as Bookmark
    out[id] = typeof remindAt === 'number' && Number.isFinite(remindAt) ? { ...rest, remindAt } : rest
  }
  return out
}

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
  const text = [...m.content.trim().replace(/\s+/g, ' ')].slice(0, 140).join('') || (m.attachments?.length ? 'Anhang' : '')
  const next = { ...items, [m.id]: { channelId: m.channel_id, messageId: m.id, author: displayName(m.author), text, at: m.created_at, savedAt: Date.now() } }
  // Over the limit the oldest saves make room.
  const keys = Object.keys(next)
  if (keys.length > MAX) for (const k of keys.sort((a, b) => next[a].savedAt - next[b].savedAt).slice(0, keys.length - MAX)) delete next[k]
  useBookmarks.setState({ items: next, pulse: pulse + 1 })
  return true
}

/** Saves the message (if it isn't yet) with a reminder in `ms` milliseconds. */
export function remindLater(m: Message, ms: number) {
  if (!isBookmarked(m.id)) toggleBookmark(m)
  const { items } = useBookmarks.getState()
  const b = items[m.id]
  if (b) useBookmarks.setState({ items: { ...items, [m.id]: { ...b, remindAt: Date.now() + ms } } })
}

export function cancelReminder(messageId: string) {
  const { items } = useBookmarks.getState()
  const b = items[messageId]
  if (!b?.remindAt) return
  const { remindAt: _, ...rest } = b
  useBookmarks.setState({ items: { ...items, [messageId]: rest } })
}

/** Called when a reminder is due (set by the app: notice, notification, jump). */
let onDue: ((b: Bookmark, more: number) => void) | null = null
export const onReminder = (fn: ((b: Bookmark, more: number) => void) | null) => {
  onDue = fn
  due()
}

let timer: ReturnType<typeof setTimeout> | undefined
function due() {
  if (!onDue) return
  const now = Date.now()
  const { items } = useBookmarks.getState()
  const ready = Object.values(items).filter((b) => b.remindAt !== undefined && b.remindAt <= now)
  if (ready.length) {
    const next = { ...items }
    for (const b of ready) {
      const { remindAt: _, ...rest } = b
      next[b.messageId] = rest
    }
    useBookmarks.setState({ items: next })
  }
  clearTimeout(timer)
  const soonest = Math.min(...Object.values(useBookmarks.getState().items).map((b) => b.remindAt ?? Infinity))
  // setTimeout holds at most ~24.8 days; a later reminder is checked again then.
  if (Number.isFinite(soonest)) timer = setTimeout(due, Math.min(Math.max(soonest - Date.now(), 1000), 2 ** 31 - 1))
  // Several at once (the app was closed meanwhile): one notice for the latest, not one sound each.
  if (ready.length) onDue(ready.reduce((a, b) => ((b.remindAt ?? 0) > (a.remindAt ?? 0) ? b : a)), ready.length - 1)
}

export function removeBookmark(messageId: string) {
  const next = { ...useBookmarks.getState().items }
  delete next[messageId]
  useBookmarks.setState({ items: next })
}

useBookmarks.subscribe((s, prev) => {
  if (s.items === prev.items) return
  save('lumen.bookmarks', s.items)
  due()
})
