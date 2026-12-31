// Central client state, fed by the gateway WebSocket (see connection.ts) and REST calls.
// UI reads slices with `useStore(s => …)`; only connection.ts and REST helpers write.

import { forgetAttachments } from './attachments'
import { create } from 'zustand'
import { isIgnored } from './ignored'
import type {
  Call,
  DmChannel,
  Friend,
  Me,
  Message,
  Presence,
  PublicUser,
  ReadState,
  ServerFrame,
  Space,
  Thread,
  VoiceState,
} from './protocol'

export type ConnState = 'connecting' | 'online' | 'offline'

const TYPING_MS = 8000

export interface LumenState {
  conn: ConnState
  me: Me | null
  spaces: Space[]
  dms: Record<string, DmChannel>
  friends: Record<string, Friend>
  users: Record<string, PublicUser>
  presences: Record<string, Presence>
  /** Messages per channel, ascending by created_at. */
  messages: Record<string, Message[]>
  /** channel_id → user_id → typing-until timestamp */
  typing: Record<string, Record<string, number>>
  /** Voice states by user id (a user is in at most one voice channel). */
  voice: Record<string, VoiceState>
  calls: Record<string, Call>
  /** Channels whose cached history was already fetched. */
  historyLoaded: Record<string, boolean>
  unread: Record<string, number>
  /** DM channel_id → member user_id → their delivered/read marker (other members only). */
  readStates: Record<string, Record<string, ReadState>>
  /** channel_id → its pinned messages, newest pin first; missing until fetched (again, see lib/pins.ts). */
  pins: Record<string, Message[]>
  activeChannelId: string | null
  /** Threads by id (from `Space.threads` and the thread frames). */
  threads: Record<string, Thread>
  /** Root message id → thread id. */
  threadByRoot: Record<string, string>
  /** The thread open in the side panel (counts as read like the active channel). */
  activeThreadId: string | null
  /** Chats shown docked or as a window (lib/dock), with how many views show them: read like the active one. */
  shownChats: Record<string, number>

  setConn: (c: ConnState) => void
  apply: (frame: ServerFrame) => void
  addOptimistic: (m: Message) => void
  /** Mark an optimistic message (by nonce) as not delivered. */
  markFailed: (channelId: string, nonce: string) => void
  /** Remove a client-only message (failed send) by id. */
  dropLocal: (channelId: string, id: string) => void
  setHistory: (channelId: string, msgs: Message[]) => void
  setPins: (channelId: string, msgs: Message[]) => void
  /** Merge the device's stored history (doesn't mark channels as loaded from the gateway). */
  loadLocal: (byChannel: Record<string, Message[]>) => void
  setActiveChannel: (id: string | null) => void
  setActiveThread: (id: string | null) => void
  /** A docked or floating chat view appears (true) or goes (false). */
  showChat: (id: string, on: boolean) => void
  upsertDm: (dm: DmChannel) => void
  upsertFriend: (f: Friend) => void
  removeFriend: (userId: string) => void
  setMe: (me: Me) => void
  reset: () => void
}

const empty = {
  conn: 'offline' as ConnState,
  me: null,
  spaces: [],
  dms: {},
  friends: {},
  users: {},
  presences: {},
  messages: {},
  typing: {},
  voice: {},
  calls: {},
  historyLoaded: {},
  unread: {},
  readStates: {},
  pins: {},
  activeChannelId: null,
  threads: {},
  threadByRoot: {},
  activeThreadId: null,
  shownChats: {},
}

function rememberUsers(users: Record<string, PublicUser>, list: PublicUser[]) {
  const next = { ...users }
  for (const u of list) next[u.id] = u
  return next
}

/** Ids deleted via live frames; a history snapshot fetched earlier must not bring them back. */
const deletedIds = new Set<string>()

/** Recent live message ids already counted as unread: a replay into a chat whose history isn't loaded must not count twice. */
const countedIds = new Set<string>()
const countOnce = (id: string) => {
  if (countedIds.has(id)) return false
  countedIds.add(id)
  if (countedIds.size > 2000) countedIds.delete(countedIds.values().next().value!)
  return true
}

/** Drops everything `userId` wrote up to `upTo` ("delete all my messages"), locally and in its attachments. */
function purgeAuthor(messages: Record<string, Message[]>, userId: string, upTo: number): Record<string, Message[]> {
  const next = { ...messages }
  const files: string[] = []
  for (const [channelId, list] of Object.entries(messages)) {
    const gone = list.filter((m) => m.author.id === userId && m.created_at <= upTo && !m.pending)
    const quotes = (m: Message) => m.reply_to?.author.id === userId && m.created_at <= upTo
    const quoting = list.some(quotes)
    if (!gone.length && !quoting) continue
    for (const m of gone) {
      deletedIds.add(m.id)
      m.attachments?.forEach((a) => files.push(a.id))
    }
    // Replies stay, but without the quote of the deleted text (like the server sends them).
    next[channelId] = list
      .filter((m) => !gone.includes(m))
      .map((m) => (quotes(m) ? { ...m, reply_to: null } : m))
  }
  if (files.length) void forgetAttachments(files)
  return next
}

/** Channels gone from a space update were deleted, with their threads: their local messages (and files) go too. */
function dropDeletedChannels(s: LumenState, space: Space): Pick<LumenState, 'messages'> | null {
  const old = s.spaces.find((x) => x.id === space.id)
  if (!old) return null
  const now = new Set(space.categories.flatMap((c) => c.channels.map((ch) => ch.id)))
  const gone = new Set(old.categories.flatMap((c) => c.channels.map((ch) => ch.id)).filter((id) => !now.has(id)))
  if (!gone.size) return null
  for (const t of Object.values(s.threads)) if (gone.has(t.parent_id)) gone.add(t.id)
  const messages = { ...s.messages }
  const files: string[] = []
  for (const id of gone) {
    for (const m of messages[id] ?? []) {
      deletedIds.add(m.id)
      m.attachments?.forEach((a) => files.push(a.id))
    }
    delete messages[id]
  }
  if (files.length) void forgetAttachments(files)
  return { messages }
}

/** Applies `pin_update` to a channel's pin list. A new pin whose message isn't here drops the list, so it is fetched again. */
function pinsAfter(pins: LumenState['pins'], messages: Message[] | undefined, f: { channel_id: string; message_id: string; pinned: boolean }): LumenState['pins'] {
  const list = pins[f.channel_id]
  if (!list) return pins
  const rest = list.filter((m) => m.id !== f.message_id)
  if (!f.pinned) return rest.length === list.length ? pins : { ...pins, [f.channel_id]: rest }
  if (rest.length < list.length) return pins
  const m = messages?.find((x) => x.id === f.message_id)
  const next = { ...pins }
  if (m) next[f.channel_id] = [{ ...m, pinned: true }, ...rest]
  else delete next[f.channel_id]
  return next
}

/**
 * Merges a marker frame. Ids only move forward (a trailing frame never carries less than an earlier one, but stay safe),
 * except that a null read is taken as is: read receipts were turned off on one side.
 */
function mergeReadState(all: LumenState['readStates'], r: ReadState): LumenState['readStates'] {
  const old = all[r.channel_id]?.[r.user_id]
  const ahead = (a: string | null, b: string | null | undefined) => !!a && (!b || a > b)
  const next: ReadState = {
    ...r,
    delivered_id: old && !ahead(r.delivered_id, old.delivered_id) ? old.delivered_id : r.delivered_id,
    delivered_at: old && !ahead(r.delivered_id, old.delivered_id) ? old.delivered_at : r.delivered_at,
    read_id: r.read_id && old && !ahead(r.read_id, old.read_id) ? old.read_id : r.read_id,
    read_at: r.read_id && old && !ahead(r.read_id, old.read_id) ? old.read_at : r.read_at,
  }
  return { ...all, [r.channel_id]: { ...all[r.channel_id], [r.user_id]: next } }
}

/** Threads and the root index from a list of spaces (READY). */
function threadsOf(spaces: Space[]): Pick<LumenState, 'threads' | 'threadByRoot'> {
  const threads: Record<string, Thread> = {}
  const threadByRoot: Record<string, string> = {}
  for (const sp of spaces)
    for (const t of sp.threads ?? []) {
      threads[t.id] = t
      threadByRoot[t.root_message_id] = t.id
    }
  return { threads, threadByRoot }
}

/** Replaces one space's threads (a `space_update` snapshot carries them all). */
function threadsAfterSpace(s: LumenState, space: Space): Pick<LumenState, 'threads' | 'threadByRoot'> {
  const threads = Object.fromEntries(Object.entries(s.threads).filter(([, t]) => t.space_id !== space.id))
  const threadByRoot = Object.fromEntries(Object.entries(s.threadByRoot).filter(([, id]) => threads[id]))
  for (const t of space.threads ?? []) {
    threads[t.id] = t
    threadByRoot[t.root_message_id] = t.id
  }
  return { threads, threadByRoot }
}

function upsertMessage(list: Message[] = [], m: Message): Message[] {
  // A failed row too: the confirmation can come after the send timed out, and must not leave a second copy.
  const byNonce = m.nonce ? list.findIndex((x) => (x.pending || x.failed) && x.nonce === m.nonce) : -1
  const byId = list.findIndex((x) => x.id === m.id)
  const i = byNonce >= 0 ? byNonce : byId
  if (i >= 0) {
    const copy = list.slice()
    const moved = copy[i].created_at !== m.created_at
    copy[i] = m
    // The confirmation carries the server's time instead of this device's clock: it may belong further up.
    if (moved) copy.sort((a, b) => a.created_at - b.created_at)
    return copy
  }
  const copy = [...list, m]
  // Keep ascending order even if frames arrive out of order.
  if (copy.length > 1 && copy[copy.length - 2].created_at > m.created_at) copy.sort((a, b) => a.created_at - b.created_at)
  return copy
}

export const useStore = create<LumenState>((set, get) => ({
  ...empty,

  setConn: (conn) => set({ conn }),

  apply: (f) => {
    const s = get()
    switch (f.op) {
      case 'ready': {
        let users = rememberUsers({}, [f.user])
        f.dms.forEach((d) => (users = rememberUsers(users, d.recipients)))
        f.spaces.forEach((sp) => (users = rememberUsers(users, sp.members ?? [])))
        users = rememberUsers(
          users,
          f.friends.map((x) => x.user),
        )
        let messages = { ...s.messages }
        for (const p of f.author_purges ?? []) messages = purgeAuthor(messages, p.user_id, p.purged_at)
        for (const t of f.tombstones) {
          if (messages[t.channel_id]) messages[t.channel_id] = messages[t.channel_id].filter((m) => m.id !== t.message_id)
        }
        set({
          me: f.user,
          spaces: f.spaces,
          dms: Object.fromEntries(f.dms.map((d) => [d.id, d])),
          friends: Object.fromEntries(f.friends.map((x) => [x.user.id, x])),
          presences: Object.fromEntries(f.presences.map((p) => [p.user_id, p])),
          voice: Object.fromEntries(f.voice_states.map((v) => [v.user_id, v])),
          calls: Object.fromEntries(f.calls.map((c) => [c.channel_id, c])),
          users,
          messages,
          ...threadsOf(f.spaces),
          historyLoaded: {},
          readStates: (f.read_states ?? []).reduce(mergeReadState, {}),
          // Pins may have changed while offline: fetched again when shown.
          pins: {},
        })
        break
      }
      case 'read_state': {
        const { op: _op, ...r } = f
        set({ readStates: mergeReadState(s.readStates, r) })
        break
      }
      case 'message_create': {
        const m = f.message
        const isActive = s.activeChannelId === m.channel_id || s.activeThreadId === m.channel_id || !!s.shownChats[m.channel_id]
        const mine = m.author.id === s.me?.id
        // Sent again (a second connection, a replay after reconnecting): already counted.
        const known = !countOnce(m.id) || !!s.messages[m.channel_id]?.some((x) => x.id === m.id)
        const dm = s.dms[m.channel_id]
        set({
          messages: { ...s.messages, [m.channel_id]: upsertMessage(s.messages[m.channel_id], m) },
          users: rememberUsers(s.users, [m.author]),
          // Blocked and ignored people's messages stay collapsed and quiet (ChatView, notify.ts): no unread count either.
          unread: isActive || mine || known || s.friends[m.author.id]?.kind === 'blocked' || isIgnored(m.author.id) ? s.unread : { ...s.unread, [m.channel_id]: (s.unread[m.channel_id] ?? 0) + 1 },
          typing: { ...s.typing, [m.channel_id]: { ...s.typing[m.channel_id], [m.author.id]: 0 } },
          dms: dm ? { ...s.dms, [dm.id]: { ...dm, last_message_at: m.created_at } } : s.dms,
        })
        break
      }
      case 'message_update': {
        // A late answer to an edit must not bring back a deleted message or undo a newer edit.
        if (deletedIds.has(f.message.id)) break
        const have = s.messages[f.message.channel_id]?.find((m) => m.id === f.message.id)
        if (have && (have.edited_at ?? 0) > (f.message.edited_at ?? 0)) break
        const pins = s.pins[f.message.channel_id]
        set({
          messages: { ...s.messages, [f.message.channel_id]: upsertMessage(s.messages[f.message.channel_id], f.message) },
          pins: pins?.some((m) => m.id === f.message.id) ? { ...s.pins, [f.message.channel_id]: pins.map((m) => (m.id === f.message.id ? f.message : m)) } : s.pins,
        })
        break
      }
      case 'message_delete': {
        deletedIds.add(f.message_id)
        const gone = (s.messages[f.channel_id] ?? []).find((m) => m.id === f.message_id)
        if (gone?.attachments?.length) void forgetAttachments(gone.attachments.map((a) => a.id))
        set({
          messages: {
            ...s.messages,
            // Replies keep no quote of it (as the server sends them, and as purgeAuthor does).
            [f.channel_id]: (s.messages[f.channel_id] ?? []).filter((m) => m.id !== f.message_id).map((m) => (m.reply_to?.id === f.message_id ? { ...m, reply_to: null } : m)),
          },
          // A deleted message is unpinned too (the gateway sends no pin_update for it).
          pins: pinsAfter(s.pins, undefined, { channel_id: f.channel_id, message_id: f.message_id, pinned: false }),
        })
        break
      }
      case 'messages_purged':
        set({ messages: purgeAuthor(s.messages, f.user_id, f.purged_at), pins: purgeAuthor(s.pins, f.user_id, f.purged_at) })
        break
      case 'rsvp_update':
        set({
          messages: {
            ...s.messages,
            [f.channel_id]: (s.messages[f.channel_id] ?? []).map((m) =>
              m.id === f.message_id && m.event ? { ...m, event: { ...m.event, rsvp_user_ids: f.rsvp_user_ids } } : m,
            ),
          },
        })
        break
      case 'poll_update':
        set({
          messages: {
            ...s.messages,
            [f.channel_id]: (s.messages[f.channel_id] ?? []).map((m) => (m.id === f.message_id && m.poll ? { ...m, poll: f.poll } : m)),
          },
        })
        break
      case 'reaction_update':
        set({
          messages: {
            ...s.messages,
            [f.channel_id]: (s.messages[f.channel_id] ?? []).map((m) =>
              m.id === f.message_id ? { ...m, reactions: f.reactions } : m,
            ),
          },
        })
        break
      case 'pin_update':
        set({
          messages: {
            ...s.messages,
            [f.channel_id]: (s.messages[f.channel_id] ?? []).map((m) => (m.id === f.message_id ? { ...m, pinned: f.pinned } : m)),
          },
          pins: pinsAfter(s.pins, s.messages[f.channel_id], f),
        })
        break
      case 'typing':
        // Blocked people stay quiet here too (as for their unread count).
        if (f.user_id === s.me?.id || s.friends[f.user_id]?.kind === 'blocked') break
        set({ typing: { ...s.typing, [f.channel_id]: { ...s.typing[f.channel_id], [f.user_id]: Date.now() + TYPING_MS } } })
        break
      case 'presence_update':
        set({ presences: { ...s.presences, [f.presence.user_id]: f.presence } })
        break
      case 'user_update':
        set({ users: rememberUsers(s.users, [f.user]), me: s.me?.id === f.user.id ? { ...s.me, ...f.user } : s.me })
        break
      case 'space_update': {
        const exists = s.spaces.some((x) => x.id === f.space.id)
        set({
          spaces: exists ? s.spaces.map((x) => (x.id === f.space.id ? f.space : x)) : [...s.spaces, f.space],
          users: rememberUsers(s.users, f.space.members ?? []),
          ...threadsAfterSpace(s, f.space),
          ...dropDeletedChannels(s, f.space),
        })
        break
      }
      case 'thread_create':
      case 'thread_update':
        // An update (e.g. a REST reply arriving late) must not bring back a thread deleted meanwhile.
        if (f.op === 'thread_update' && !s.threads[f.thread.id]) break
        set({
          threads: { ...s.threads, [f.thread.id]: f.thread },
          threadByRoot: { ...s.threadByRoot, [f.thread.root_message_id]: f.thread.id },
        })
        break
      case 'thread_delete': {
        const gone = s.threads[f.thread_id]
        const threads = { ...s.threads }
        delete threads[f.thread_id]
        const threadByRoot = { ...s.threadByRoot }
        if (gone && threadByRoot[gone.root_message_id] === f.thread_id) delete threadByRoot[gone.root_message_id]
        const messages = { ...s.messages }
        const files = (messages[f.thread_id] ?? []).flatMap((m) => m.attachments?.map((a) => a.id) ?? [])
        for (const m of messages[f.thread_id] ?? []) deletedIds.add(m.id)
        if (files.length) void forgetAttachments(files)
        delete messages[f.thread_id]
        const unread = { ...s.unread }
        delete unread[f.thread_id]
        set({ threads, threadByRoot, messages, unread, activeThreadId: s.activeThreadId === f.thread_id ? null : s.activeThreadId })
        break
      }
      case 'emoji_update':
        set({ spaces: s.spaces.map((x) => (x.id === f.space_id ? { ...x, emojis: f.emojis } : x)) })
        break
      case 'sticker_update':
        set({ spaces: s.spaces.map((x) => (x.id === f.space_id ? { ...x, stickers: f.stickers } : x)) })
        break
      case 'nickname_update':
        set({
          spaces: s.spaces.map((x) => {
            if (x.id !== f.space_id) return x
            const { [f.user_id]: _old, ...rest } = x.nicknames ?? {}
            return { ...x, nicknames: f.nickname ? { ...rest, [f.user_id]: f.nickname } : rest }
          }),
        })
        break
      case 'dm_create':
      case 'dm_update':
        get().upsertDm(f.dm)
        break
      case 'dm_delete': {
        // Left or removed: nothing of it stays behind, so being added again later shows no old count or messages.
        const dms = { ...s.dms }
        delete dms[f.channel_id]
        const unread = { ...s.unread }
        delete unread[f.channel_id]
        const messages = { ...s.messages }
        delete messages[f.channel_id]
        const historyLoaded = { ...s.historyLoaded }
        delete historyLoaded[f.channel_id]
        set({ dms, unread, messages, historyLoaded })
        break
      }
      case 'friend_update':
        get().upsertFriend(f.friend)
        break
      case 'friend_remove':
        get().removeFriend(f.user_id)
        break
      case 'voice_state_update':
        set({ voice: { ...s.voice, [f.state.user_id]: f.state } })
        break
      case 'voice_state_remove': {
        const voice = { ...s.voice }
        if (voice[f.user_id]?.channel_id === f.channel_id) delete voice[f.user_id]
        set({ voice })
        break
      }
      case 'voice_status_update':
        set({
          spaces: s.spaces.map((sp) =>
            sp.categories.some((c) => c.channels.some((ch) => ch.id === f.channel_id))
              ? {
                  ...sp,
                  categories: sp.categories.map((c) => ({
                    ...c,
                    channels: c.channels.map((ch) => (ch.id === f.channel_id ? { ...ch, voice_status: f.status } : ch)),
                  })),
                }
              : sp,
          ),
        })
        break
      case 'call_update':
        set({ calls: { ...s.calls, [f.call.channel_id]: f.call } })
        break
      case 'call_end': {
        const calls = { ...s.calls }
        delete calls[f.channel_id]
        set({ calls })
        break
      }
      case 'pong':
        break
      case 'error':
        console.warn('[gateway]', f.code, f.message)
        break
    }
  },

  addOptimistic: (m) => {
    const s = get()
    set({ messages: { ...s.messages, [m.channel_id]: [...(s.messages[m.channel_id] ?? []), m] } })
  },

  markFailed: (channelId, nonce) => {
    const s = get()
    const list = s.messages[channelId]
    if (!list?.some((m) => m.pending && m.nonce === nonce)) return
    set({
      messages: {
        ...s.messages,
        [channelId]: list.map((m) => (m.pending && m.nonce === nonce ? { ...m, pending: false, failed: true } : m)),
      },
    })
  },

  dropLocal: (channelId, id) => {
    const s = get()
    set({ messages: { ...s.messages, [channelId]: (s.messages[channelId] ?? []).filter((m) => m.id !== id) } })
  },

  setHistory: (channelId, msgs) => {
    const s = get()
    let list = s.messages[channelId] ?? []
    for (const m of msgs) {
      // Never resurrect a live-deleted message; only take the snapshot's copy if it was edited later
      // than ours (so a reload after reconnect picks up offline edits, but can't undo a newer live edit).
      if (deletedIds.has(m.id)) continue
      const have = list.find((x) => x.id === m.id)
      const keepLocal = have && !have.pending && (m.edited_at ?? 0) <= (have.edited_at ?? 0)
      // Reactions, pins, RSVPs, poll votes and the quote (its message deleted or edited) don't touch edited_at, so always take them from the snapshot.
      list = upsertMessage(list, keepLocal ? { ...have, reactions: m.reactions, pinned: m.pinned, event: m.event, poll: m.poll, reply_to: m.reply_to } : m)
    }
    set({
      messages: { ...s.messages, [channelId]: list },
      historyLoaded: { ...s.historyLoaded, [channelId]: true },
      users: rememberUsers(
        s.users,
        msgs.map((m) => m.author),
      ),
    })
  },

  setPins: (channelId, msgs) => {
    const s = get()
    // The list is the truth: local copies (stored history, pins purged after 7 days or changed while offline) follow it.
    const ids = new Set(msgs.map((m) => m.id))
    const list = s.messages[channelId]
    const stale = list?.some((m) => !m.pending && !!m.pinned !== ids.has(m.id))
    set({
      pins: { ...s.pins, [channelId]: msgs.filter((m) => !deletedIds.has(m.id)) },
      messages: stale ? { ...s.messages, [channelId]: list!.map((m) => (!m.pending && !!m.pinned !== ids.has(m.id) ? { ...m, pinned: ids.has(m.id) } : m)) } : s.messages,
      users: rememberUsers(s.users, msgs.map((m) => m.author)),
    })
  },

  loadLocal: (byChannel) => {
    const s = get()
    const messages = { ...s.messages }
    let users = s.users
    for (const [channelId, stored] of Object.entries(byChannel)) {
      const have = messages[channelId] ?? []
      const known = new Set(have.map((m) => m.id))
      const merged = [...stored.filter((m) => !known.has(m.id) && !deletedIds.has(m.id)), ...have]
      merged.sort((a, b) => a.created_at - b.created_at)
      messages[channelId] = merged
      users = rememberUsers(
        users,
        stored.slice(-50).map((m) => m.author),
      )
    }
    // Live user data wins over the copies stored with old messages.
    set({ messages, users: { ...users, ...s.users } })
  },

  setActiveChannel: (id) => {
    const s = get()
    set({ activeChannelId: id, unread: id ? { ...s.unread, [id]: 0 } : s.unread })
  },
  setActiveThread: (id) => {
    const s = get()
    set({ activeThreadId: id, unread: id ? { ...s.unread, [id]: 0 } : s.unread })
  },
  showChat: (id, on) => {
    const s = get()
    const n = (s.shownChats[id] ?? 0) + (on ? 1 : -1)
    const shownChats = { ...s.shownChats }
    if (n > 0) shownChats[id] = n
    else delete shownChats[id]
    set(on ? { shownChats, unread: { ...s.unread, [id]: 0 } } : { shownChats })
  },

  upsertDm: (dm) => {
    const s = get()
    set({ dms: { ...s.dms, [dm.id]: dm }, users: rememberUsers(s.users, dm.recipients) })
  },
  upsertFriend: (f) => {
    const s = get()
    set({ friends: { ...s.friends, [f.user.id]: f }, users: rememberUsers(s.users, [f.user]) })
  },
  removeFriend: (userId) => {
    const friends = { ...get().friends }
    delete friends[userId]
    set({ friends })
  },
  setMe: (me) => set((s) => ({ me, users: rememberUsers(s.users, [me]) })),
  reset: () => set({ ...empty }),
}))

/** Users currently typing in a channel (excluding me). */
export function typingIn(s: LumenState, channelId: string): PublicUser[] {
  const now = Date.now()
  return Object.entries(s.typing[channelId] ?? {})
    .filter(([id, until]) => until > now && !isIgnored(id))
    .map(([id]) => s.users[id])
    .filter(Boolean)
}

/** Voice states of everyone in a given voice channel or call. */
export function voiceIn(s: LumenState, channelId: string): VoiceState[] {
  return Object.values(s.voice)
    .filter((v) => v.channel_id === channelId)
    .sort((a, b) => a.joined_at - b.joined_at)
}
