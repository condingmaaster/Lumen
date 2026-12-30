// Docked panels and floating windows of things that are gone: a deleted channel, a server you left, a group
// you left. They leave the dock as soon as the store drops them (live or with the next "ready"), instead
// of staying behind as an empty "gibt es nicht mehr" panel. Only removals are acted on, so a docked chat
// never disappears just because the app is still starting. Threads are left alone: archived ones are not
// always in the store.

import { parsePanel, useDock } from './dock'
import type { Space } from './protocol'
import { useStore } from './store'

function idsOf(spaces: Space[]) {
  const ids = new Set<string>()
  for (const sp of spaces) {
    ids.add(sp.id)
    for (const c of sp.categories) for (const ch of c.channels) ids.add(ch.id)
  }
  return ids
}

useStore.subscribe((s, p) => {
  // A logout or an account switch empties the store: nothing was deleted.
  if (!s.me || !p.me || s.me.id !== p.me.id) return
  if (s.spaces === p.spaces && s.dms === p.dms) return
  const gone = new Set<string>()
  if (s.spaces !== p.spaces) {
    const now = idsOf(s.spaces)
    for (const id of idsOf(p.spaces)) if (!now.has(id)) gone.add(id)
  }
  // A closed DM can be opened again; a group you left is gone.
  for (const [id, d] of Object.entries(p.dms)) if (d.kind === 'group_dm' && !s.dms[id]) gone.add(id)
  if (!gone.size) return
  const keep = (c: { channelId: string }) => !gone.has(parsePanel(c.channelId)?.id ?? c.channelId)
  const d = useDock.getState()
  if (d.chats.every(keep) && d.pops.every(keep)) return
  useDock.setState({ chats: d.chats.filter(keep), pops: d.pops.filter(keep) })
})
