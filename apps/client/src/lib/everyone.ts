// "@everyone" and "@here" (Discord): a message that means the whole chat counts as a mention for each reader.
// Lumen has no roles, so in a server only the owner's count (anyone else could ping the whole server); in a group
// DM anyone's. Per server, on this device, "@everyone und @here unterdrücken" (server menu) keeps them quiet.

import { create } from 'zustand'
import { spaceOfChannel } from './nicknames'
import type { Message } from './protocol'
import { load, onOtherTab, save } from './storage'
import { useStore } from './store'

// Not after a "/" either: "https://x.com/@everyone" is a link, not a ping; "\@everyone" is written out, as in Discord.
const PING = /(^|[^\w.@/\\]|\\\\)@(everyone|here)(?![\w-]|\.\w)/i

/** Whether the text holds @everyone or @here (outside ```blocks``` and `code`). */
export const hasPingAll = (text: string) => text.includes('@') && PING.test(text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' '))

const read = () => ((v) => ({ spaces: Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [] }))(load<unknown>('lumen.suppressEveryone', []))
export const useSuppressEveryone = create<{ spaces: string[] }>(read)
onOtherTab('lumen.suppressEveryone', () => useSuppressEveryone.setState(read()))
export const toggleSuppressEveryone = (spaceId: string) =>
  useSuppressEveryone.setState((s) => ({ spaces: s.spaces.includes(spaceId) ? s.spaces.filter((x) => x !== spaceId) : [...s.spaces, spaceId] }))
useSuppressEveryone.subscribe((s) => save('lumen.suppressEveryone', s.spaces))

/** Whether the message pings everyone in its chat, me included (the caller checks that it isn't mine). */
export function pingsAll(m: Pick<Message, 'content' | 'channel_id' | 'author'>, suppressed = useSuppressEveryone.getState().spaces): boolean {
  if (!hasPingAll(m.content)) return false
  const s = useStore.getState()
  const dm = s.dms[m.channel_id]
  if (dm) return dm.kind === 'group_dm'
  const spaceId = spaceOfChannel(s.spaces, m.channel_id)
  const space = s.spaces.find((sp) => sp.id === spaceId)
  return !!space && space.owner_id === m.author.id && !suppressed.includes(space.id)
}
