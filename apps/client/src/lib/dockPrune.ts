// Docked panels and floating windows of things that are gone: a deleted channel or thread (a channel's
// threads with it), a server you left, a group you left. They leave the dock as soon as the store drops them, live or with
// the first "ready" after a start (gone while Lumen was closed), instead of staying behind as an empty
// "gibt es nicht mehr" panel.

import { parsePanel, useDock } from './dock'
import type { DockedChat, PanelKind } from './dock'
import type { Space } from './protocol'
import { onFrame } from './connection'
import { useStore } from './store'

function idsOf(spaces: Space[]) {
  const ids = new Set<string>()
  for (const sp of spaces) {
    ids.add(sp.id)
    for (const c of sp.categories) for (const ch of c.channels) ids.add(ch.id)
  }
  return ids
}

function drop(gone: (c: { channelId: string; thread?: boolean }) => boolean) {
  const d = useDock.getState()
  if (!d.chats.some(gone) && !d.pops.some(gone)) return
  useDock.setState({ chats: d.chats.filter((c) => !gone(c)), pops: d.pops.filter((c) => !gone(c)) })
}

/**
 * Drops what the dock points at that the store doesn't know: on the first "ready" after a start, and after
 * a saved layout comes back (lib/dockLayouts). DMs are never dropped from the store, so a missing one is
 * gone too. Threads stay: archived ones are not always loaded.
 */
const LOOSE = new Set<PanelKind>(['friends', 'active', 'quick', 'dms', 'profile', 'sounds', 'image', 'file', 'clip', 'code', 'video', 'notes', 'settings', 'emoji'])

/** What a dock entry is about: a panel's server, channel or DM (a poll's or message's channel), else the chat itself. */
const aboutOf = (key: string) => {
  const panel = parsePanel(key)
  return panel ? (panel.kind === 'poll' || panel.kind === 'msg' ? panel.id.split('~')[0] : panel.id) : key
}

export function dropUnknown() {
  const s = useStore.getState()
  if (!s.me) return
  const known = idsOf(s.spaces)
  for (const id of Object.keys(s.dms)) known.add(id)
  for (const id of Object.keys(s.threads)) known.add(id)
  drop((c: Pick<DockedChat, 'channelId' | 'thread'>) => {
    if (c.thread) return false
    const panel = parsePanel(c.channelId)
    // Not about a server, channel or DM: nothing in the store to miss.
    if (panel && LOOSE.has(panel.kind)) return false
    // A poll or message may sit in an archived thread that is not loaded; its window says so itself. (A deletion
    // while Lumen runs still closes it, below.)
    if (panel && (panel.kind === 'poll' || panel.kind === 'msg')) return false
    return !known.has(aboutOf(c.channelId))
  })
}

useStore.subscribe((s, p) => {
  if (!s.me) return
  if (!p.me) return dropUnknown()
  // An account switch: nothing was deleted.
  if (s.me.id !== p.me.id) return
  if (s.spaces === p.spaces && s.dms === p.dms) return
  const gone = new Set<string>()
  if (s.spaces !== p.spaces) {
    const now = idsOf(s.spaces)
    for (const id of idsOf(p.spaces)) if (!now.has(id)) gone.add(id)
    // The threads of a deleted channel go with it.
    for (const t of Object.values(p.threads)) if (gone.has(t.parent_id)) gone.add(t.id)
  }
  for (const id of Object.keys(p.dms)) if (!s.dms[id]) gone.add(id)
  if (gone.size) drop((c) => gone.has(aboutOf(c.channelId)))
})

// A thread deleted on its own (not just missing from a server update, which leaves out archived ones).
onFrame((f) => {
  if (f.op === 'thread_delete') drop((c) => aboutOf(c.channelId) === f.thread_id)
})
