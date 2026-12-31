// Per-space nicknames: shown instead of the display name wherever a space is the context
// (space channels, its voice channels, its member list). DMs and global places keep displayName.

import { useCallback } from 'react'
import { useFriendNicks } from './friendNicks'
import { dispatchLocal, isDemoMode, rest } from './connection'
import { displayName, publicName, type PublicUser, type Space } from './protocol'
import { useStore } from './store'
import { useUi } from './ui'

export const MAX_NICKNAME_LEN = 32

type Named = Pick<PublicUser, 'id' | 'username' | 'display_name'>

/** The member's nickname in that space, if any. */
export function nicknameIn(spaces: Space[], spaceId: string | null | undefined, userId: string): string | undefined {
  if (!spaceId) return undefined
  return spaces.find((s) => s.id === spaceId)?.nicknames?.[userId] || undefined
}

/** Nickname in `spaceId` ?? display name. Pass no space id outside spaces (DMs, friends, …). */
export function memberName(spaceId: string | null | undefined, user: Named, spaces = useStore.getState().spaces): string {
  return nicknameIn(spaces, spaceId, user.id) ?? displayName(user)
}

/** As `memberName`, without your private nickname: for text others will read. */
export function publicMemberName(spaceId: string | null | undefined, user: Named, spaces = useStore.getState().spaces): string {
  return nicknameIn(spaces, spaceId, user.id) ?? publicName(user)
}

/** Reactive `memberName`. */
export function useMemberName(spaceId: string | null | undefined, user: Named | null | undefined): string | undefined {
  const nick = useStore((s) => (user ? nicknameIn(s.spaces, spaceId, user.id) : undefined))
  useFriendNicks((f) => (user ? f.nicks[user.id] : undefined))
  return user ? (nick ?? displayName(user)) : undefined
}

/** A function resolving names in one space; re-renders when that space's nicknames change. */
export function useMemberNamer(spaceId: string | null | undefined): (user: Named) => string {
  const nicknames = useStore((s) => (spaceId ? s.spaces.find((x) => x.id === spaceId)?.nicknames : undefined))
  const friendNicks = useFriendNicks((f) => f.nicks)
  // friendNicks in the deps: a changed private nickname gives a new namer, so users of it re-render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback((user: Named) => nicknames?.[user.id] || displayName(user), [nicknames, friendNicks])
}

/** Space id of a channel (undefined for DMs and unknown channels). */
export function spaceOfChannel(spaces: Space[], channelId: string | null | undefined): string | undefined {
  if (!channelId) return undefined
  for (const sp of spaces) if (sp.categories.some((c) => c.channels.some((ch) => ch.id === channelId))) return sp.id
  // Threads aren't in the categories, but belong to their parent's space.
  return useStore.getState().threads[channelId]?.space_id
}

/** Space of the channel, reactive. */
export function useChannelSpaceId(channelId: string | null | undefined): string | undefined {
  return useStore((s) => spaceOfChannel(s.spaces, channelId))
}

/** Name of someone in voice: their nickname in the space of the voice channel they are in (DM calls: display name). */
export function useVoiceMemberName(userId: string, user: Named | null | undefined): string | undefined {
  const spaceId = useStore((s) => spaceOfChannel(s.spaces, s.voice[userId]?.channel_id))
  return useMemberName(spaceId, user)
}

/** The space currently open in the main view (undefined in DMs, friends, …). */
export function useViewSpaceId(): string | undefined {
  return useUi((u) => (u.view.kind === 'space' ? u.view.spaceId : undefined))
}

/** Own nickname: any member; somebody else's: space owner only (the gateway checks). */
export function canEditNickname(space: Space | undefined, meId: string | undefined, userId: string): boolean {
  return !!space && !!meId && (userId === meId || space.owner_id === meId)
}

/** Sets (or with blank / null removes) a nickname; resolves to an error message or null. */
export async function setNickname(spaceId: string, userId: string, nickname: string | null): Promise<string | null> {
  const clean = (nickname ?? '').split(/\s+/).filter(Boolean).join(' ')
  if ([...clean].length > MAX_NICKNAME_LEN) return `Höchstens ${MAX_NICKNAME_LEN} Zeichen.`
  if (isDemoMode()) {
    dispatchLocal({ op: 'nickname_update', space_id: spaceId, user_id: userId, nickname: clean || null })
    return null
  }
  try {
    const res = await rest<{ user_id: string; nickname: string | null }>(
      'PUT',
      `/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(userId)}/nickname`,
      { nickname: clean || null },
    )
    // Apply right away; the broadcast that follows is idempotent.
    useStore.getState().apply({ op: 'nickname_update', space_id: spaceId, user_id: res.user_id, nickname: res.nickname })
    return null
  } catch (e) {
    return e instanceof Error && e.message ? e.message : 'Das hat nicht geklappt.'
  }
}
