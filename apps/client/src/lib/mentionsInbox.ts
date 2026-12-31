// "Erwähnungen": messages that @mention me or answer me, newest first (Discord's inbox). Kept on this device only:
// notify.ts records each one that arrives while Lumen runs; the list also shows mentions in history loaded later.

import { create } from 'zustand'
import type { Message } from './protocol'
import { displayName } from './protocol'
import { baseKey, load, save } from './storage'

export interface MentionEntry {
  channelId: string
  messageId: string
  author: string
  text: string
  at: number
}

const MAX = 100

const listOr = (v: unknown): MentionEntry[] =>
  Array.isArray(v) ? v.filter((e): e is MentionEntry => !!e && typeof e.messageId === 'string' && typeof e.channelId === 'string' && typeof e.author === 'string' && typeof e.text === 'string' && typeof e.at === 'number') : []

/** `seenAt`: when the list was last opened; newer entries make the badge. `dismissed`: removed by hand, so loaded history doesn't bring them back. */
const readInbox = () => ({
  items: listOr(load<unknown>('lumen.mentionsInbox', [])),
  seenAt: ((v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0))(load<unknown>('lumen.mentionsInbox.seen', 0)),
  dismissed: ((v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []))(load<unknown>('lumen.mentionsInbox.dismissed', [])),
})
export const useMentionsInbox = create<{ items: MentionEntry[]; seenAt: number; dismissed: string[] }>(readInbox)

useMentionsInbox.subscribe((s) => {
  save('lumen.mentionsInbox', s.items)
  save('lumen.mentionsInbox.seen', s.seenAt)
  save('lumen.mentionsInbox.dismissed', s.dismissed)
})

export const mentionEntry = (m: Message): MentionEntry => ({
  channelId: m.channel_id,
  messageId: m.id,
  author: displayName(m.author),
  text: [...m.content.trim().replace(/\s+/g, ' ')].slice(0, 140).join('') || (m.attachments?.length ? 'Anhang' : ''),
  at: m.created_at,
})

export function recordMention(m: Message) {
  const { items, dismissed } = useMentionsInbox.getState()
  if (dismissed.includes(m.id) || items.some((e) => e.messageId === m.id)) return
  useMentionsInbox.setState({ items: [mentionEntry(m), ...items].sort((a, b) => b.at - a.at).slice(0, MAX) })
}

export const removeMention = (messageId: string) =>
  useMentionsInbox.setState((s) => ({ items: s.items.filter((e) => e.messageId !== messageId), dismissed: [messageId, ...s.dismissed].slice(0, 300) }))

// The newest mention's own (server) time, not this device's clock: a clock running ahead would mark later mentions seen.
// Up to which mention (its server time) each chat has been read here: the red numbers on servers count only newer ones.
const readUpTo = () => ({
  upTo: ((v): Record<string, number> => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, t]) => typeof t === 'number')) : {}))(load<unknown>('lumen.mentionsRead', {})),
})
export const useMentionsRead = create<{ upTo: Record<string, number> }>(readUpTo)
useMentionsRead.subscribe((s) => save('lumen.mentionsRead', s.upTo))

// Changed in another tab (opened, removed, read there): this one follows instead of writing its old list back.
if (typeof window !== 'undefined')
  addEventListener('storage', (e) => {
    const key = baseKey(e.key)
    if (key === null || key.startsWith('lumen.mentionsInbox')) useMentionsInbox.setState(readInbox())
    if (key === null || key === 'lumen.mentionsRead') useMentionsRead.setState(readUpTo())
  })

/** Chats with nothing unread: their mentions so far count as read. */
export function settleMentionsRead(unread: Record<string, number>) {
  const { upTo } = useMentionsRead.getState()
  const { items } = useMentionsInbox.getState()
  // Only chats still in the inbox need a mark (ServerRail counts entries against it): deleted ones drop out.
  const live = new Set(items.map((e) => e.channelId))
  let next: Record<string, number> | null = Object.keys(upTo).some((id) => !live.has(id)) ? Object.fromEntries(Object.entries(upTo).filter(([id]) => live.has(id))) : null
  for (const e of items)
    if (!(unread[e.channelId] > 0) && e.at > ((next ?? upTo)[e.channelId] ?? 0)) (next ??= { ...upTo })[e.channelId] = e.at
  if (next) useMentionsRead.setState({ upTo: next })
}

export const markMentionsSeen = () => useMentionsInbox.setState((s) => ({ seenAt: Math.max(s.seenAt, ...s.items.map((e) => e.at)) }))
