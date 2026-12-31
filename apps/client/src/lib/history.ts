// Message history on this device (IndexedDB). The gateway only relays the last 7 days; everything
// older exists only here. One database per account, so switching accounts never mixes histories.

import type { Message } from './protocol'
import { useStore } from './store'

const STORE = 'messages'
/** Newest messages kept per channel; older ones are dropped when a channel grows past this. */
const MAX_PER_CHANNEL = 10_000
const TRIM_STEP = 200

let db: IDBDatabase | null = null
let unsubscribe: (() => void) | null = null
let flushNow: (() => void) | null = null
/** Bumped on every start/stop; a start that was overtaken while awaiting gives up. */
let generation = 0

function open(userId: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(`lumen-history-${userId}`, 1)
      req.onupgradeneeded = () => {
        const s = req.result.createObjectStore(STORE, { keyPath: 'id' })
        s.createIndex('channel', 'channel_id')
      }
      req.onsuccess = () => {
        const d = req.result
        // Another tab clears the history (settings → privacy): step aside, or its delete (and its reload) waits forever.
        d.onversionchange = () => {
          d.close()
          if (db === d) db = null
        }
        resolve(d)
      }
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

function readAll(d: IDBDatabase): Promise<Message[]> {
  return new Promise((resolve) => {
    try {
      const req = d.transaction(STORE, 'readonly').objectStore(STORE).getAll()
      req.onsuccess = () => resolve(req.result as Message[])
      req.onerror = () => resolve([])
    } catch {
      resolve([])
    }
  })
}

/** Only confirmed messages are stored; client-only flags never are. */
const storable = (m: Message) => !m.pending && !m.failed

/**
 * Opens the account's history, loads it into the store and starts mirroring changes.
 * Resolves once loaded, so READY tombstones (applied afterwards) also clean up local copies.
 */
export async function startHistory(userId: string): Promise<void> {
  stopHistory()
  const gen = ++generation
  const d = await open(userId)
  if (!d) return
  if (gen !== generation) return d.close()
  const all = await readAll(d)
  if (gen !== generation) return d.close()
  db = d
  const byChannel: Record<string, Message[]> = {}
  for (const m of all) (byChannel[m.channel_id] ??= []).push(m)
  for (const list of Object.values(byChannel)) list.sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1))
  useStore.getState().loadLocal(byChannel)

  let prev = useStore.getState().messages
  let timer: ReturnType<typeof setTimeout> | undefined
  const puts = new Map<string, Message>()
  const dels = new Set<string>()
  const trims = new Set<string>()
  // Channel length at its last trim: the store keeps growing past the cap, so trim again only every few hundred.
  const trimmedAt = new Map<string, number>()
  const flush = () => {
    timer = undefined
    if (!db || (!puts.size && !dels.size && !trims.size)) return
    try {
      const tx = db.transaction(STORE, 'readwrite')
      tx.onabort = () => console.warn('[history] write failed', tx.error)
      const s = tx.objectStore(STORE)
      for (const id of dels) s.delete(id)
      for (const m of puts.values()) s.put(m)
      for (const channelId of trims) trim(s, channelId)
    } catch (e) {
      console.warn('[history] write failed', e)
    }
    puts.clear()
    dels.clear()
    trims.clear()
  }
  unsubscribe = useStore.subscribe((state) => {
    const next = state.messages
    if (next === prev) return
    for (const [channelId, list] of Object.entries(next)) {
      const old = prev[channelId]
      if (old === list) continue
      const oldById = new Map((old ?? []).map((m) => [m.id, m]))
      for (const m of list) {
        if (oldById.get(m.id) !== m && storable(m)) {
          puts.set(m.id, m)
          dels.delete(m.id)
        }
        oldById.delete(m.id)
      }
      // Gone from the list = deleted (live frame or READY tombstone).
      for (const [id, m] of oldById) {
        if (!storable(m)) continue
        dels.add(id)
        puts.delete(id)
      }
      if (list.length > MAX_PER_CHANNEL && list.length >= (trimmedAt.get(channelId) ?? 0) + TRIM_STEP) {
        trims.add(channelId)
        trimmedAt.set(channelId, list.length)
      }
    }
    // A whole chat gone (DM left, channel or thread deleted): its stored messages go too. An empty store is
    // a sign-out or demo reset, never a deletion.
    if (Object.keys(next).length) {
      for (const [channelId, old] of Object.entries(prev)) {
        if (channelId in next) continue
        for (const m of old) {
          if (!storable(m)) continue
          dels.add(m.id)
          puts.delete(m.id)
        }
        trimmedAt.delete(channelId)
      }
    }
    prev = next
    timer ??= setTimeout(flush, 400)
  })
  flushNow = flush
  addEventListener('pagehide', flush)
}

function trim(s: IDBObjectStore, channelId: string) {
  const req = s.index('channel').getAll(channelId)
  req.onsuccess = () => {
    const list = (req.result as Message[]).sort((a, b) => a.created_at - b.created_at)
    for (const m of list.slice(0, Math.max(list.length - MAX_PER_CHANNEL, 0))) s.delete(m.id)
  }
}

export function stopHistory() {
  generation++
  if (flushNow) {
    flushNow()
    removeEventListener('pagehide', flushNow)
    flushNow = null
  }
  unsubscribe?.()
  unsubscribe = null
  db?.close()
  db = null
}

/** Removes this account's whole local history (settings → privacy). */
export async function clearHistory(userId: string): Promise<void> {
  stopHistory()
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(`lumen-history-${userId}`)
      req.onsuccess = req.onerror = req.onblocked = () => resolve()
    } catch {
      resolve()
    }
  })
}
