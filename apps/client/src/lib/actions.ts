// User actions: REST calls against the gateway, with local fallbacks in demo mode.
// The gateway echoes changes as WS frames; responses are applied right away too so the UI feels instant.

import { rethrowUpload } from './uploadError'
import { dispatchLocal, isDemoMode, rest, send } from './connection'
import type { Cosmetics } from './cosmetics'
import { pulsePin } from './pins'
import { usePrefs } from './prefs'
import type { Channel, CustomEmoji, DmChannel, Friend, Me, Message, OwnStatus, Poll, PublicUser, Reaction, Space, Sticker } from './protocol'
import { useStore } from './store'
import { useReading } from './reading'
import { isIgnored } from './ignored'

const enc = encodeURIComponent

export async function editMessage(m: Message, content: string) {
  if (isDemoMode()) {
    dispatchLocal({ op: 'message_update', message: { ...m, content, edited_at: Date.now() } })
    return
  }
  const res = await rest<Message>('PATCH', `/channels/${m.channel_id}/messages/${m.id}`, { content })
  useStore.getState().apply({ op: 'message_update', message: res })
}

export async function deleteMessage(m: Message) {
  if (!isDemoMode()) await rest<void>('DELETE', `/channels/${m.channel_id}/messages/${m.id}`)
  dispatchLocal({ op: 'message_delete', channel_id: m.channel_id, message_id: m.id })
}

/** Sets my own membership (and super flag) on one emoji of a reaction list, leaving everyone else's as is. */
function setMine(reactions: Reaction[], emoji: string, meId: string, has: boolean, burst: boolean): Reaction[] {
  const list = reactions
    .map((r) => {
      if (r.emoji !== emoji) return r
      const others = r.user_ids.filter((u) => u !== meId)
      const othersBurst = (r.burst_user_ids ?? []).filter((u) => u !== meId)
      return { ...r, user_ids: has ? [...others, meId] : others, burst_user_ids: has && burst ? [...othersBurst, meId] : othersBurst }
    })
    .filter((r) => r.user_ids.length > 0)
  if (has && !list.some((r) => r.emoji === emoji)) list.push({ emoji, user_ids: [meId], burst_user_ids: burst ? [meId] : [] })
  return list
}

/**
 * Toggles my reaction. With `burst` (super reaction): a plain reaction of mine becomes a super one,
 * a super one is removed again. A plain press always removes my reaction, super or not.
 */
export async function toggleReaction(m: Message, emoji: string, burst = false) {
  const me = useStore.getState().me
  if (!me) return
  const current = useStore.getState().messages[m.channel_id]?.find((x) => x.id === m.id) ?? m
  const mineNow = current.reactions.find((r) => r.emoji === emoji)
  const had = !!mineNow?.user_ids.includes(me.id)
  const wasBurst = !!mineNow?.burst_user_ids?.includes(me.id)
  const upgrade = burst && had && !wasBurst
  const has = !had || upgrade
  // Optimistic update; the gateway's reaction_update frame is authoritative.
  const apply = (reactions: Reaction[]) =>
    useStore.getState().apply({ op: 'reaction_update', channel_id: m.channel_id, message_id: m.id, reactions })
  apply(setMine(current.reactions, emoji, me.id, has, has && burst))
  if (isDemoMode()) return
  try {
    await rest<void>(has ? 'PUT' : 'DELETE', `/channels/${m.channel_id}/messages/${m.id}/reactions/${enc(emoji)}${has && burst ? '?burst=true' : ''}`)
  } catch (e) {
    // Undo only our own toggle on the latest state, so concurrent reaction updates survive.
    const latest = useStore.getState().messages[m.channel_id]?.find((x) => x.id === m.id)
    if (latest) apply(setMine(latest.reactions, emoji, me.id, had, wasBurst))
    throw e
  }
}

/**
 * Toggles my "Zusagen" on an event card; resolves to whether I said yes now. Optimistic: the
 * gateway's rsvp_update frame is authoritative.
 */
export async function toggleRsvp(m: Message): Promise<boolean> {
  const me = useStore.getState().me
  const current = useStore.getState().messages[m.channel_id]?.find((x) => x.id === m.id) ?? m
  if (!me || !current.event) return false
  const had = current.event.rsvp_user_ids.includes(me.id)
  const apply = (ids: string[]) => useStore.getState().apply({ op: 'rsvp_update', channel_id: m.channel_id, message_id: m.id, rsvp_user_ids: ids })
  const without = (ids: string[]) => ids.filter((u) => u !== me.id)
  apply(had ? without(current.event.rsvp_user_ids) : [...current.event.rsvp_user_ids, me.id])
  if (isDemoMode()) return !had
  try {
    await rest<void>(had ? 'DELETE' : 'PUT', `/channels/${m.channel_id}/messages/${m.id}/rsvp`)
  } catch (e) {
    // Undo only our own toggle on the latest state, so concurrent updates survive.
    const latest = useStore.getState().messages[m.channel_id]?.find((x) => x.id === m.id)?.event
    if (latest) apply(had ? [...without(latest.rsvp_user_ids), me.id] : without(latest.rsvp_user_ids))
    throw e
  }
  return !had
}

/**
 * Votes for / takes back my vote on a poll option; resolves to whether I voted it now. In a
 * single-choice poll a vote replaces my previous one. Optimistic: the gateway's poll_update frame
 * is authoritative.
 */
export async function togglePollVote(m: Message, option: number): Promise<boolean> {
  const seq = (voteSeq.get(m.id) ?? 0) + 1
  voteSeq.set(m.id, seq)
  const me = useStore.getState().me
  const find = () => useStore.getState().messages[m.channel_id]?.find((x) => x.id === m.id)?.poll
  const poll = find() ?? m.poll
  if (!me || !poll || poll.closed || !poll.options[option]) return false
  const had = poll.options[option].voter_ids.includes(me.id)
  const apply = (p: Poll) => useStore.getState().apply({ op: 'poll_update', channel_id: m.channel_id, message_id: m.id, poll: p })
  const without = (ids: string[]) => ids.filter((u) => u !== me.id)
  apply({
    ...poll,
    options: poll.options.map((o, i) =>
      i === option ? { ...o, voter_ids: had ? without(o.voter_ids) : [...o.voter_ids, me.id] } : poll.multi || had ? o : { ...o, voter_ids: without(o.voter_ids) },
    ),
  })
  if (isDemoMode()) return !had
  try {
    await rest<void>(had ? 'DELETE' : 'PUT', `/channels/${m.channel_id}/messages/${m.id}/poll/votes/${option}`)
  } catch (e) {
    // Put back my vote(s) as they were before, on the latest state, so other people's votes survive.
    // A newer click on the same poll meanwhile owns my vote now: undoing this one would wipe that one.
    const latest = voteSeq.get(m.id) === seq ? find() : undefined
    if (latest)
      apply({
        ...latest,
        options: latest.options.map((o, i) => {
          // Multiple choice only touched this option; other in-flight votes must stay.
          if (poll.multi && i !== option) return o
          const mineBefore = poll.options[i]?.voter_ids.includes(me.id)
          const others = without(o.voter_ids)
          return { ...o, voter_ids: mineBefore ? [...others, me.id] : others }
        }),
      })
    throw e
  }
  return !had
}

/** The latest vote click per poll message (see the rollback in togglePollVote). */
const voteSeq = new Map<string, number>()

/** Closes my poll: no more votes (the gateway answers with poll_update). */
export async function closePoll(m: Message) {
  if (isDemoMode()) {
    if (m.poll) dispatchLocal({ op: 'poll_update', channel_id: m.channel_id, message_id: m.id, poll: { ...m.poll, closed: true } })
    return
  }
  await rest<void>('POST', `/channels/${m.channel_id}/messages/${m.id}/poll/close`)
}

const lastTyping: Record<string, number> = {}
/** Sends a typing frame at most every 5 s per channel. */
export function notifyTyping(channelId: string) {
  if (!useReading.getState().typing) return
  const now = Date.now()
  if (now - (lastTyping[channelId] ?? 0) < 5000) return
  lastTyping[channelId] = now
  send({ op: 'typing', channel_id: channelId })
}
export function resetTyping(channelId: string) {
  lastTyping[channelId] = 0
}

// ---------- Presence ----------

export function setOwnPresence(status: OwnStatus, customStatus: string | null = usePrefs.getState().customStatus) {
  // A new choice starts without an end; "Online" never has one.
  usePrefs.getState().set(customStatus ? { status, customStatus, statusUntil: null } : { status, customStatus, customStatusUntil: null, statusUntil: null })
  applyOwnPresence()
}

/** Back to "Online" by itself at `until` (unix ms), as Discord's "Für 1 Stunde …"; null keeps the status. */
export function setStatusUntil(until: number | null) {
  if (usePrefs.getState().status === 'online') return
  usePrefs.getState().set({ statusUntil: until })
}

// The clock for the status end, like the one for "Löschen nach" below.
let presenceTimer: ReturnType<typeof setTimeout> | undefined
function watchPresenceEnd() {
  clearTimeout(presenceTimer)
  const { status, statusUntil: until } = usePrefs.getState()
  if (status === 'online' || until === null) return
  const left = until - Date.now()
  if (left <= 0) setOwnPresence('online')
  else presenceTimer = setTimeout(watchPresenceEnd, Math.min(left, 2 ** 31 - 1))
}
if (usePrefs.getState().statusUntil !== null && usePrefs.getState().statusUntil! <= Date.now()) usePrefs.getState().set({ status: 'online', statusUntil: null })
usePrefs.subscribe((s, prev) => {
  if (s.statusUntil !== prev.statusUntil || s.status !== prev.status) watchPresenceEnd()
})
watchPresenceEnd()

/** The custom status text, cleared again at `until` (unix ms) or kept when null ("Löschen nach …"). */
export function setCustomStatus(text: string | null, until: number | null) {
  usePrefs.getState().set({ customStatus: text, customStatusUntil: text ? until : null })
  applyOwnPresence()
}

// The clock for "Löschen nach": runs out while the app is open, or is found run out on the next start (then it
// is gone before the presence goes to the server at all).
let statusTimer: ReturnType<typeof setTimeout> | undefined
function watchStatusEnd() {
  clearTimeout(statusTimer)
  const { customStatus, customStatusUntil: until } = usePrefs.getState()
  if (!customStatus || until === null) return
  const left = until - Date.now()
  if (left <= 0) setCustomStatus(null, null)
  // setTimeout holds at most ~24.8 days; a later end is checked again then.
  else statusTimer = setTimeout(watchStatusEnd, Math.min(left, 2 ** 31 - 1))
}
if (usePrefs.getState().customStatusUntil !== null && usePrefs.getState().customStatusUntil! <= Date.now())
  usePrefs.getState().set({ customStatus: null, customStatusUntil: null })
usePrefs.subscribe((s, prev) => {
  if (s.customStatusUntil !== prev.customStatusUntil || s.customStatus !== prev.customStatus) watchStatusEnd()
})
watchStatusEnd()

/** Sends the stored presence to the gateway and mirrors it locally (the server may not echo it to me). */
// Set by lib/autoIdle.ts after a while without input: "Online" goes out as "Abwesend" until the next move.
let autoIdle = false
export function setAutoIdle(idle: boolean) {
  if (idle === autoIdle) return
  autoIdle = idle
  if (usePrefs.getState().status === 'online') applyOwnPresence()
}

export function applyOwnPresence() {
  // Woken from sleep: the "Löschen nach" timer may not have fired yet, but the status is over.
  const end = usePrefs.getState().customStatusUntil
  if (end !== null && end <= Date.now()) usePrefs.getState().set({ customStatus: null, customStatusUntil: null })
  const back = usePrefs.getState().statusUntil
  if (back !== null && back <= Date.now()) usePrefs.getState().set({ status: 'online', statusUntil: null })
  const { status: chosen, customStatus } = usePrefs.getState()
  const status = chosen === 'online' && autoIdle ? 'idle' : chosen
  const me = useStore.getState().me
  send({ op: 'set_presence', status, custom_status: customStatus })
  if (me)
    useStore.getState().apply({
      op: 'presence_update',
      presence: { user_id: me.id, status: status === 'invisible' ? 'offline' : status, custom_status: customStatus },
    })
}

// ---------- DMs ----------

export async function openDm(userIds: string[]): Promise<DmChannel> {
  if (isDemoMode()) {
    const s = useStore.getState()
    const existing = userIds.length === 1 ? Object.values(s.dms).find((d) => d.kind === 'dm' && d.recipients[0]?.id === userIds[0]) : undefined
    if (existing) return existing
    const dm: DmChannel = {
      id: crypto.randomUUID(),
      kind: userIds.length === 1 ? 'dm' : 'group_dm',
      name: null,
      owner_id: s.me?.id ?? null,
      recipients: userIds.map((id) => s.users[id]).filter(Boolean),
      last_message_at: Date.now(),
    }
    dispatchLocal({ op: 'dm_create', dm })
    return dm
  }
  const dm = await rest<DmChannel>('POST', '/dms', { user_ids: userIds })
  useStore.getState().upsertDm(dm)
  return dm
}

export async function renameGroup(dmId: string, name: string) {
  if (isDemoMode()) {
    const dm = useStore.getState().dms[dmId]
    if (dm) dispatchLocal({ op: 'dm_update', dm: { ...dm, name: name || null } })
    return
  }
  useStore.getState().upsertDm(await rest<DmChannel>('PATCH', `/dms/${dmId}`, { name }))
}

export async function addGroupMember(dmId: string, userId: string) {
  if (isDemoMode()) {
    const s = useStore.getState()
    const dm = s.dms[dmId]
    const u = s.users[userId]
    if (dm && u) dispatchLocal({ op: 'dm_update', dm: { ...dm, recipients: [...dm.recipients, u] } })
    return
  }
  const res = await rest<DmChannel | undefined>('PUT', `/dms/${dmId}/recipients/${userId}`)
  if (res && typeof res === 'object' && 'id' in res) useStore.getState().upsertDm(res)
}

export async function removeGroupMember(dmId: string, userId: string) {
  const s = useStore.getState()
  if (!isDemoMode()) await rest<void>('DELETE', `/dms/${dmId}/recipients/${userId}`)
  if (userId === s.me?.id) dispatchLocal({ op: 'dm_delete', channel_id: dmId })
  else {
    const dm = useStore.getState().dms[dmId]
    if (dm) dispatchLocal({ op: 'dm_update', dm: { ...dm, recipients: dm.recipients.filter((r) => r.id !== userId) } })
  }
}

// ---------- Friends ----------

export async function addFriend(username: string): Promise<Friend> {
  if (isDemoMode()) throw new Error('Im Vorschau-Modus nicht verfügbar.')
  const f = await rest<Friend>('POST', '/friends', { username })
  useStore.getState().upsertFriend(f)
  return f
}
export async function acceptFriend(userId: string) {
  if (isDemoMode()) {
    const f = useStore.getState().friends[userId]
    if (f) useStore.getState().upsertFriend({ ...f, kind: 'friend', since: Date.now() })
    return
  }
  useStore.getState().upsertFriend(await rest<Friend>('PUT', `/friends/${userId}`))
}
export async function removeFriend(userId: string) {
  if (!isDemoMode()) await rest<void>('DELETE', `/friends/${userId}`)
  useStore.getState().removeFriend(userId)
}
export async function blockUser(user: PublicUser) {
  if (!isDemoMode()) await rest<void>('PUT', `/blocks/${user.id}`)
  useStore.getState().upsertFriend({ user, kind: 'blocked', since: Date.now() })
}
export async function unblockUser(userId: string) {
  if (!isDemoMode()) await rest<void>('DELETE', `/blocks/${userId}`)
  useStore.getState().removeFriend(userId)
}

// ---------- Users / profile ----------

const fetching = new Set<string>()
/** Makes sure a user's public profile is in the store (fetches unknown ids once). */
export function ensureUser(id: string) {
  const s = useStore.getState()
  if (s.users[id] || fetching.has(id) || isDemoMode()) return
  fetching.add(id)
  rest<PublicUser>('GET', `/users/${id}`)
    .then((u) => useStore.getState().apply({ op: 'user_update', user: u }))
    .catch(() => {})
    .finally(() => fetching.delete(id))
}

export async function updateProfile(patch: { display_name?: string | null; bio?: string | null; accent_color?: string | null; read_receipts?: boolean } & Partial<Cosmetics>) {
  const s = useStore.getState()
  if (isDemoMode()) {
    if (s.me) s.setMe({ ...s.me, ...patch })
    return
  }
  s.setMe(await rest<Me>('PATCH', '/me', patch))
}

export async function uploadImage(kind: 'avatar' | 'banner', file: File | null) {
  const s = useStore.getState()
  if (isDemoMode()) {
    if (s.me) s.setMe({ ...s.me, [`${kind}_url`]: file ? URL.createObjectURL(file) : null })
    return
  }
  const me = file ? await rest<Me>('PUT', `/me/${kind}`, file, file.type).catch(rethrowUpload) : await rest<Me>('DELETE', `/me/${kind}`)
  s.setMe(me)
}

// ---------- channel management (space owner) ----------

const textName = (raw: string) => raw.trim().toLowerCase().split(/\s+/).join('-').replace(/^#+/, '')

/** Demo mode: apply a channel change to the local space snapshot. */
function editSpaceLocally(spaceId: string, edit: (sp: Space) => Space) {
  const sp = useStore.getState().spaces.find((x) => x.id === spaceId)
  if (sp) dispatchLocal({ op: 'space_update', space: edit(sp) })
}

export async function createChannel(spaceId: string, categoryId: string, kind: Channel['kind'], name: string, topic?: string) {
  if (isDemoMode()) {
    const id = crypto.randomUUID()
    editSpaceLocally(spaceId, (sp) => ({
      ...sp,
      categories: sp.categories.map((c) =>
        c.id === categoryId
          ? {
              ...c,
              channels: [
                ...c.channels,
                { id, kind, name: kind === 'text' ? textName(name) : name.trim(), topic: topic?.trim() || null, position: c.channels.length, space_id: spaceId, category_id: categoryId },
              ],
            }
          : c,
      ),
    }))
    return id
  }
  const before = new Set(useStore.getState().spaces.flatMap((s) => s.categories.flatMap((c) => c.channels.map((ch) => ch.id))))
  const space = await rest<Space>('POST', `/spaces/${spaceId}/channels`, { name, kind, category_id: categoryId, topic })
  useStore.getState().apply({ op: 'space_update', space })
  return space.categories.flatMap((c) => c.channels).find((ch) => !before.has(ch.id))?.id
}

export async function updateChannel(ch: Channel, patch: { name?: string; topic?: string }) {
  if (isDemoMode()) {
    editSpaceLocally(ch.space_id, (sp) => ({
      ...sp,
      categories: sp.categories.map((c) => ({
        ...c,
        channels: c.channels.map((x) =>
          x.id === ch.id
            ? {
                ...x,
                name: patch.name === undefined ? x.name : x.kind === 'text' ? textName(patch.name) : patch.name.trim(),
                topic: patch.topic === undefined ? x.topic : patch.topic.trim() || null,
              }
            : x,
        ),
      })),
    }))
    return
  }
  const space = await rest<Space>('PATCH', `/spaces/${ch.space_id}/channels/${ch.id}`, patch)
  useStore.getState().apply({ op: 'space_update', space })
}

export async function deleteChannel(ch: Channel) {
  if (isDemoMode()) {
    editSpaceLocally(ch.space_id, (sp) => ({
      ...sp,
      categories: sp.categories.map((c) => ({ ...c, channels: c.channels.filter((x) => x.id !== ch.id) })),
    }))
    return
  }
  const space = await rest<Space>('DELETE', `/spaces/${ch.space_id}/channels/${ch.id}`)
  useStore.getState().apply({ op: 'space_update', space })
}

/** Sets (or with an empty text clears) the status of the voice channel I'm connected to. */
export async function setVoiceStatus(channelId: string, status: string) {
  const clean = status.trim()
  if (isDemoMode()) {
    dispatchLocal({ op: 'voice_status_update', channel_id: channelId, status: clean || null, user_id: useStore.getState().me?.id ?? null })
    return
  }
  const res = await rest<{ channel_id: string; status: string | null }>('PUT', `/channels/${enc(channelId)}/voice-status`, { status: clean })
  useStore.getState().apply({ op: 'voice_status_update', channel_id: channelId, status: res.status, user_id: useStore.getState().me?.id ?? null })
}

/** Clears the unread badge of a channel without opening it. */
export const markRead = (channelId: string) => useStore.setState((s) => ({ unread: { ...s.unread, [channelId]: 0 } }))

/** Gives a channel an unread badge again (local only). The open channel can't be unread: it is read the moment it is shown. */
export const markUnread = (channelId: string) =>
  useStore.setState((s) => (s.activeChannelId === channelId || s.shownChats[channelId] || s.unread[channelId] ? {} : { unread: { ...s.unread, [channelId]: 1 } }))

/** "Ab hier ungelesen": everything from `m` on counts as unread again (local only). The open chat moves its
 *  "Neu" divider there at once; the badge shows once the chat is left. */
export function markUnreadFrom(m: Message) {
  const list = useStore.getState().messages[m.channel_id] ?? []
  const i = list.findIndex((x) => x.id === m.id)
  if (i < 0) return
  // Counted like live messages (store.ts): not my own, not from blocked or ignored people.
  const { me, friends } = useStore.getState()
  const count = list.slice(i).filter((x) => x.author.id !== me?.id && friends[x.author.id]?.kind !== 'blocked' && !isIgnored(x.author.id)).length
  useStore.setState((s) => ({ unread: { ...s.unread, [m.channel_id]: Math.max(1, count) } }))
  dispatchEvent(new CustomEvent('lm-unread-from', { detail: { channelId: m.channel_id, messageId: m.id } }))
}

// ---------- custom emoji and stickers (space owner) ----------

const noDemo = () => {
  if (isDemoMode()) throw new Error('Im Vorschau-Modus nicht verfügbar.')
}

const byName = <T extends { name: string }>(list: T[]) => [...list].sort((a, b) => a.name.localeCompare(b.name))

export async function uploadEmoji(spaceId: string, name: string, file: File) {
  noDemo()
  const created = await rest<CustomEmoji>('POST', `/spaces/${spaceId}/emojis?name=${enc(name)}`, file, file.type || 'image/png').catch(rethrowUpload)
  const have = useStore.getState().spaces.find((x) => x.id === spaceId)?.emojis ?? []
  useStore.getState().apply({ op: 'emoji_update', space_id: spaceId, emojis: byName([...have.filter((e) => e.id !== created.id), created]) })
}

export async function renameEmoji(e: CustomEmoji, name: string) {
  noDemo()
  const emojis = await rest<CustomEmoji[]>('PATCH', `/spaces/${e.space_id}/emojis/${e.id}`, { name })
  useStore.getState().apply({ op: 'emoji_update', space_id: e.space_id, emojis })
}

export async function deleteEmoji(e: CustomEmoji) {
  noDemo()
  const emojis = await rest<CustomEmoji[]>('DELETE', `/spaces/${e.space_id}/emojis/${e.id}`)
  useStore.getState().apply({ op: 'emoji_update', space_id: e.space_id, emojis })
}

export async function uploadSticker(spaceId: string, name: string, emoji: string, file: File) {
  noDemo()
  const q = `name=${enc(name)}${emoji ? `&emoji=${enc(emoji)}` : ''}`
  const created = await rest<Sticker>('POST', `/spaces/${spaceId}/stickers?${q}`, file, file.type || 'image/png').catch(rethrowUpload)
  const have = useStore.getState().spaces.find((x) => x.id === spaceId)?.stickers ?? []
  useStore.getState().apply({ op: 'sticker_update', space_id: spaceId, stickers: byName([...have.filter((x) => x.id !== created.id), created]) })
}

export async function updateSticker(s: Sticker, patch: { name?: string; emoji?: string }) {
  noDemo()
  const stickers = await rest<Sticker[]>('PATCH', `/spaces/${s.space_id}/stickers/${s.id}`, patch)
  useStore.getState().apply({ op: 'sticker_update', space_id: s.space_id, stickers })
}

export async function deleteSticker(s: Sticker) {
  noDemo()
  const stickers = await rest<Sticker[]>('DELETE', `/spaces/${s.space_id}/stickers/${s.id}`)
  useStore.getState().apply({ op: 'sticker_update', space_id: s.space_id, stickers })
}

/** Pins or unpins a message for the whole channel. Optimistic; the gateway's pin_update frame is authoritative. */
export async function togglePin(m: Message) {
  const current = useStore.getState().messages[m.channel_id]?.find((x) => x.id === m.id) ?? m
  const pinned = !current.pinned
  const apply = (on: boolean) => dispatchLocal({ op: 'pin_update', channel_id: m.channel_id, message_id: m.id, pinned: on })
  apply(pinned)
  pulsePin(m.channel_id, pinned)
  if (isDemoMode()) return
  try {
    await rest<void>(pinned ? 'PUT' : 'DELETE', `/channels/${m.channel_id}/pins/${m.id}`)
  } catch (e) {
    apply(!pinned)
    throw e
  }
}
