// "Erwähnungen": messages that @mention me or answer me, newest first (Discord's inbox). Kept on this device only:
// notify.ts records each one that arrives while Lumen runs; the list also shows mentions in history loaded later.

import { create } from 'zustand'
import type { Message } from './protocol'
import { displayName } from './protocol'
import { load, save } from './storage'

export interface MentionEntry {
  channelId: string
  messageId: string
  author: string
  text: string
  at: number
}

const MAX = 100

const listOr = (v: unknown): MentionEntry[] =>
  Array.isArray(v) ? v.filter((e): e is MentionEntry => !!e && typeof e.messageId === 'string' && typeof e.channelId === 'string' && typeof e.at === 'number') : []

/** `seenAt`: when the list was last opened; newer entries make the badge. `dismissed`: removed by hand, so loaded history doesn't bring them back. */
export const useMentionsInbox = create<{ items: MentionEntry[]; seenAt: number; dismissed: string[] }>(() => ({
  items: listOr(load<unknown>('lumen.mentionsInbox', [])),
  seenAt: load('lumen.mentionsInbox.seen', 0),
  dismissed: ((v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []))(load<unknown>('lumen.mentionsInbox.dismissed', [])),
}))

useMentionsInbox.subscribe((s) => {
  save('lumen.mentionsInbox', s.items)
  save('lumen.mentionsInbox.seen', s.seenAt)
  save('lumen.mentionsInbox.dismissed', s.dismissed)
})

export const mentionEntry = (m: Message): MentionEntry => ({
  channelId: m.channel_id,
  messageId: m.id,
  author: displayName(m.author),
  text: m.content.trim().replace(/\s+/g, ' ').slice(0, 140) || (m.attachments?.length ? 'Anhang' : ''),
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
export const markMentionsSeen = () => useMentionsInbox.setState((s) => ({ seenAt: Math.max(s.seenAt, ...s.items.map((e) => e.at)) }))
