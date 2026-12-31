// Threads: side conversations off one message of a space text channel. A thread is a channel of its own
// on the gateway (its messages carry the thread id as channel_id), so the chat machinery works unchanged;
// this module holds the thread actions, lookups and the dialog/panel state.

import { create } from 'zustand'
import { ApiError } from './api'
import { plainText } from './customEmoji'
import { dispatchLocal, isDemoMode, onFrame, rest } from './connection'
import { MAX_THREAD_NAME_LEN, THREAD_NAME_FROM_ROOT_LEN } from './protocol'
import type { Message, Space, Thread } from './protocol'
import { useStore } from './store'
import type { LumenState } from './store'
import { useUi } from './ui'

const enc = encodeURIComponent
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/** The thread hanging off this message, if any. */
export const threadOfRoot = (s: LumenState, messageId: string): Thread | undefined => {
  const id = s.threadByRoot[messageId]
  return id ? s.threads[id] : undefined
}

/** Last activity: newest message, else when it was started. */
export const lastActivity = (t: Thread) => t.last_message_at ?? t.created_at

/** Shown in the sidebar: activity within the last 7 days. */
export const isActiveThread = (t: Thread, now = Date.now()) => lastActivity(t) > now - WEEK_MS

/** Space of a thread id (undefined for anything else). */
export const spaceOfThread = (s: LumenState, channelId: string | null | undefined) => (channelId ? s.threads[channelId]?.space_id : undefined)

/** Threads may be started on messages of space text channels (not in DMs, voice channels or threads). */
export function canStartThread(s: LumenState, m: Message): boolean {
  for (const sp of s.spaces) for (const c of sp.categories) for (const ch of c.channels) if (ch.id === m.channel_id) return ch.kind === 'text'
  return false
}

/** Rename / delete: its creator and the space owner (same rule as the gateway). */
export function canManageThread(t: Thread, meId: string | undefined, spaces: Space[]): boolean {
  if (!meId) return false
  return t.creator_id === meId || spaces.find((sp) => sp.id === t.space_id)?.owner_id === meId
}

/** Default name: the start of the root message's text. */
export function defaultThreadName(m: Message): string {
  const text = plainText(m.content, false).replace(/\s+/g, ' ').trim()
  const short = [...text].slice(0, THREAD_NAME_FROM_ROOT_LEN).join('').trim()
  return short || (m.poll ? [...m.poll.question].slice(0, THREAD_NAME_FROM_ROOT_LEN).join('').trim() : m.event ? [...m.event.title].slice(0, THREAD_NAME_FROM_ROOT_LEN).join('').trim() : '') || 'Thread'
}

const cleanName = (raw: string) => raw.replace(/\s+/g, ' ').trim()

/** Shows the thread in the side panel, next to its parent channel. */
export function openThread(id: string) {
  const t = useStore.getState().threads[id]
  if (!t) return
  const ui = useUi.getState()
  const view = ui.view
  if (view.kind !== 'space' || view.spaceId !== t.space_id || view.channelId !== t.parent_id) ui.openSpace(t.space_id, t.parent_id)
  useUi.setState({ thread: id, mobileMain: true })
}

export const closeThread = () => useUi.getState().setThread(null)

/** Starts a thread on `m` and opens it. An existing one (started meanwhile by someone else) just opens. */
export async function createThread(m: Message, name: string): Promise<Thread> {
  const clean = cleanName(name)
  if ([...clean].length > MAX_THREAD_NAME_LEN) throw new Error(`Höchstens ${MAX_THREAD_NAME_LEN} Zeichen.`)
  const from = useStore.getState().activeChannelId
  let thread: Thread
  if (isDemoMode()) {
    const s = useStore.getState()
    const space = s.spaces.find((sp) => sp.categories.some((c) => c.channels.some((ch) => ch.id === m.channel_id)))
    thread = {
      id: crypto.randomUUID(),
      space_id: space?.id ?? '',
      parent_id: m.channel_id,
      root_message_id: m.id,
      name: clean || defaultThreadName(m),
      creator_id: s.me?.id ?? null,
      created_at: Date.now(),
      message_count: 0,
      last_message_at: null,
    }
    dispatchLocal({ op: 'thread_create', thread })
  } else {
    try {
      thread = await rest<Thread>('POST', `/channels/${enc(m.channel_id)}/messages/${enc(m.id)}/thread`, { name: clean || null })
    } catch (e) {
      // Someone else started it a moment ago: its thread_create may still be on the way.
      let have = threadOfRoot(useStore.getState(), m.id)
      for (let i = 0; !have && e instanceof ApiError && e.code === 'thread_exists' && i < 10; i++) {
        await new Promise((r) => setTimeout(r, 150))
        have = threadOfRoot(useStore.getState(), m.id)
      }
      if (e instanceof ApiError && e.code === 'thread_exists' && have) thread = have
      else throw e
    }
    // Applied right away; the broadcast that follows is idempotent.
    useStore.getState().apply({ op: 'thread_create', thread })
  }
  // Only while still where it was started: a slow answer after the dialog was dismissed must not pull someone who moved on elsewhere.
  if (useStore.getState().activeChannelId === from) openThread(thread.id)
  return thread
}

export async function renameThread(t: Thread, name: string) {
  const clean = cleanName(name)
  if (!clean) throw new Error('Der Thread braucht einen Namen.')
  if ([...clean].length > MAX_THREAD_NAME_LEN) throw new Error(`Höchstens ${MAX_THREAD_NAME_LEN} Zeichen.`)
  if (isDemoMode()) return dispatchLocal({ op: 'thread_update', thread: { ...t, name: clean } })
  const thread = await rest<Thread>('PATCH', `/threads/${enc(t.id)}`, { name: clean })
  useStore.getState().apply({ op: 'thread_update', thread })
}

export async function deleteThread(t: Thread) {
  if (!isDemoMode()) await rest<void>('DELETE', `/threads/${enc(t.id)}`)
  dispatchLocal({ op: 'thread_delete', thread_id: t.id, parent_id: t.parent_id, space_id: t.space_id })
}

// ---------- root messages for the panel ----------

/** Root messages fetched for threads whose parent history isn't loaded here (null = gone). */
export const useThreadRoots = create<{ roots: Record<string, Message | null> }>(() => ({ roots: {} }))
const fetching = new Set<string>()
/** A failed fetch waits a minute: every message in the thread asks again otherwise. */
const failedAt = new Map<string, number>()

// A fetched root follows its edits and deletion; after a reconnect a failed fetch may try again right away.
// (Another account reloads the page: lib/storage.)
onFrame((f) => {
  if (f.op === 'ready') {
    failedAt.clear()
    return
  }
  const id = f.op === 'message_update' ? f.message.id : f.op === 'message_delete' ? f.message_id : null
  if (!id) return
  const roots = useThreadRoots.getState().roots
  const hit = Object.entries(roots).find(([, r]) => r?.id === id)
  // A late, older edit never replaces a newer one (as in the store).
  const old = hit?.[1]
  if (f.op === 'message_update' && old && (f.message.edited_at ?? 0) < (old.edited_at ?? 0)) return
  if (hit) useThreadRoots.setState({ roots: { ...roots, [hit[0]]: f.op === 'message_update' ? f.message : null } })
})

/** Fetches the root message once, when the parent channel's messages don't have it. */
export function ensureRoot(t: Thread) {
  if (isDemoMode() || t.root_deleted || fetching.has(t.id) || t.id in useThreadRoots.getState().roots) return
  if (Date.now() - (failedAt.get(t.id) ?? 0) < 60_000) return
  fetching.add(t.id)
  rest<{ thread: Thread; root: Message | null }>('GET', `/threads/${enc(t.id)}`)
    .then(
      (res) => {
        useThreadRoots.setState((s) => ({ roots: { ...s.roots, [t.id]: res.root } }))
        useStore.getState().apply({ op: 'thread_update', thread: res.thread })
      },
      () => void failedAt.set(t.id, Date.now()),
    )
    .finally(() => fetching.delete(t.id))
}

// ---------- dialogs ----------

export type ThreadDialog = { mode: 'create'; message: Message } | { mode: 'rename'; threadId: string } | { mode: 'delete'; threadId: string }

/** Which thread dialog is open (menus close before it opens). */
export const useThreadDialog = create<{ dialog: ThreadDialog | null }>(() => ({ dialog: null }))
export const openThreadDialog = (dialog: ThreadDialog | null) => useThreadDialog.setState({ dialog })

/** "Thread starten" from a message: opens the existing thread, else the dialog with the name. */
export function startThreadFrom(m: Message) {
  const have = threadOfRoot(useStore.getState(), m.id)
  if (have) openThread(have.id)
  else openThreadDialog({ mode: 'create', message: m })
}
