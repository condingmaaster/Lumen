// "Merken": messages saved on this device only (nothing goes to the server). The snippet is kept with the id,
// because the message itself may later be out of the loaded history.
// "Später erinnern" saves the message too, with a time: then a notice (and a desktop notification when Lumen is in
// the background) brings it back, as long as Lumen is open then or opened later.

import { create } from 'zustand'
import type { Message } from './protocol'
import { displayName } from './protocol'
import { baseKey, load, save } from './storage'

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
    const x = b as Bookmark
    if (!x || typeof x !== 'object' || typeof x.messageId !== 'string' || typeof x.channelId !== 'string') continue
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
    const rest = { channelId: x.channelId, messageId: x.messageId, author: typeof x.author === 'string' ? x.author : '', text: typeof x.text === 'string' ? x.text : '', at: num(x.at), savedAt: num(x.savedAt) }
    out[id] = typeof x.remindAt === 'number' && Number.isFinite(x.remindAt) ? { ...rest, remindAt: x.remindAt } : rest
  }
  return out
}

const KEY = 'lumen.bookmarks'
export const useBookmarks = create<{ items: Record<string, Bookmark>; pulse: number }>(() => ({
  items: objectOr(load<unknown>(KEY, {})),
  pulse: 0,
}))

// Changed in another tab: this one follows, so it never writes its old list back over it.
if (typeof window !== 'undefined')
  addEventListener('storage', (e) => {
    const key = baseKey(e.key)
    if (key === KEY || key === null) useBookmarks.setState({ items: objectOr(load<unknown>(KEY, {})) })
  })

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
  const next: Record<string, Bookmark> = { ...items, [m.id]: { channelId: m.channel_id, messageId: m.id, author: displayName(m.author), text, at: m.created_at, savedAt: Date.now() } }
  // Over the limit the oldest saves make room; one still waiting to remind goes last.
  const keys = Object.keys(next)
  const waits = (k: string) => (next[k].remindAt ? 1 : 0)
  // Never the one just saved: with 500 reminders waiting it would go at once, though "Gemerkt" was shown.
  if (keys.length > MAX) for (const k of keys.filter((k) => k !== m.id).sort((a, b) => waits(a) - waits(b) || next[a].savedAt - next[b].savedAt).slice(0, keys.length - MAX)) delete next[k]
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
  const over = Object.values(items).filter((b) => b.remindAt !== undefined && b.remindAt <= now)
  // Another tab may have just brought it (its storage event not here yet): storage then holds it without the time.
  // All due ones leave the waiting list here either way; only the others are shown.
  const stored = over.length ? objectOr(load<unknown>(KEY, {})) : {}
  const ready = over.filter((b) => !stored[b.messageId] || stored[b.messageId].remindAt === b.remindAt)
  if (over.length) {
    const next = { ...items }
    for (const b of over) {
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
  save(KEY, s.items)
  due()
})
