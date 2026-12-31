// TypeScript mirror of docs/protocol.md – keep in sync.

import { friendNickOf } from './friendNicks'

export type UserStatus = 'online' | 'idle' | 'dnd' | 'offline'
export type OwnStatus = 'online' | 'idle' | 'dnd' | 'invisible'

export interface PublicUser {
  id: string
  username: string
  display_name: string | null
  avatar_url: string | null
  banner_url: string | null
  accent_color: string | null
  bio: string | null
  created_at: number
  // Profile cosmetics (free for everyone, ids in lib/cosmetics.ts). Optional: older gateways, demo
  // users and message authors cached before they existed simply lack them.
  avatar_decoration?: string | null
  profile_effect?: string | null
  nameplate?: string | null
  profile_frame?: string | null
  name_font?: string | null
  name_effect?: string | null
  name_color?: string | null
  name_color2?: string | null
  theme_primary?: string | null
  theme_secondary?: string | null
  /** Max 40 characters. */
  pronouns?: string | null
  /** Bot account (Discord updates mirror): cannot log in; shown with a "BOT" badge. */
  bot?: boolean
}
export interface Me extends PublicUser {
  email: string
  /** False for accounts created through Discord until a password is set via reset. */
  has_password?: boolean
  discord_username?: string | null
  /** "Lesebestätigungen senden"; missing from older gateways (= on). */
  read_receipts?: boolean
}
export interface Presence {
  user_id: string
  status: UserStatus
  custom_status: string | null
}
export interface Channel {
  id: string
  kind: 'text' | 'voice'
  name: string
  topic: string | null
  position: number
  space_id: string
  category_id: string | null
  /** Voice channels only: live status text ("Bauen am Spawn"); missing from older gateways. */
  voice_status?: string | null
}
/** Longest voice channel status, in characters (same as the gateway). */
export const MAX_VOICE_STATUS_LEN = 60
export interface Category {
  id: string
  name: string
  position: number
  channels: Channel[]
}
export interface Space {
  id: string
  name: string
  icon_url: string | null
  owner_id: string
  categories: Category[]
  /** All members (every verified user). */
  members?: PublicUser[]
  /** Missing from older gateways. */
  emojis?: CustomEmoji[]
  stickers?: Sticker[]
  /** user_id → per-space nickname (1–32 chars); absent when nobody has one (and from older gateways). */
  nicknames?: Record<string, string>
  /** Threads of its text channels (never in `categories`); absent when there are none (and from older gateways). */
  threads?: Thread[]
}
/** Longest thread name, in characters (same as the gateway). */
export const MAX_THREAD_NAME_LEN = 60
/** Default thread name: this many characters of the root message. */
export const THREAD_NAME_FROM_ROOT_LEN = 40
/** A side conversation off one message of a space text channel; its messages use the thread id as channel id. */
export interface Thread {
  id: string
  space_id: string
  /** The text channel. */
  parent_id: string
  /** The message it hangs off (one thread per message). */
  root_message_id: string
  name: string
  creator_id: string | null
  created_at: number
  /** Messages still on the server (7-day relay cache). */
  message_count: number
  last_message_at: number | null
  /** The root message was deleted (or purged); the thread stays readable. */
  root_deleted?: boolean
}
export interface DmChannel {
  id: string
  kind: 'dm' | 'group_dm'
  name: string | null
  owner_id: string | null
  recipients: PublicUser[]
  last_message_at: number | null
}
export interface Reaction {
  /** A unicode emoji, or `c:<emoji id>` for a custom emoji. */
  emoji: string
  user_ids: string[]
  /** The subset of `user_ids` that are super reactions (burst). */
  burst_user_ids?: string[]
}
/** A file sent with a message; `url` is gateway-relative (or a blob: url in demo mode). */
export interface Attachment {
  id: string
  filename: string
  content_type: string
  size: number
  width: number | null
  height: number | null
  url: string
  /** Large file (above 100 MB, up to 5 GB): downloaded on demand, deleted from the server after 24 h. */
  large?: boolean
  /** Large files: when the server deletes the file (unix ms). */
  expires_at?: number
  /** Large files: no longer on the server (expired, deleted by the sender, or everyone has it). */
  gone?: boolean
  /** Large files: recipients who downloaded it completely (a download count in space channels). */
  delivered?: number
  /** Large files in DMs/groups: number of recipients ("angekommen bei 2/3"). */
  recipients?: number
}

/** An event on a message: when, where and who said yes (count = length). */
export interface EventCard {
  title: string
  /** Unix ms. */
  starts_at: number
  place: string | null
  rsvp_user_ids: string[]
}
/** What the composer sends to attach an event to a new message. */
export type NewEvent = Pick<EventCard, 'title' | 'starts_at'> & { place?: string | null }

/** One answer of a poll and who voted for it (oldest first). */
export interface PollOption {
  text: string
  voter_ids: string[]
}
/** A poll ("Umfrage") on a message. The option index is its id. */
export interface Poll {
  question: string
  /** Several answers allowed; otherwise a vote replaces the previous one. */
  multi: boolean
  /** Closed by its author: no more votes. */
  closed: boolean
  options: PollOption[]
}
/** What the composer sends to attach a poll to a new message. */
export interface NewPoll {
  question: string
  options: string[]
  multi: boolean
}

export interface Message {
  id: string
  channel_id: string
  author: PublicUser
  content: string
  nonce: string | null
  reply_to: { id: string; author: PublicUser; content: string } | null
  reactions: Reaction[]
  /** Missing from older gateways. */
  attachments?: Attachment[]
  /** Pinned in its channel. Missing from older gateways. */
  pinned?: boolean
  /** An event card ("Zusagen"); absent on ordinary messages. */
  event?: EventCard
  /** A poll ("Umfrage"); absent on ordinary messages and from older gateways. */
  poll?: Poll
  created_at: number
  edited_at: number | null
  /** Client-only: optimistic message not yet confirmed by the gateway. */
  pending?: boolean
  /** Client-only: the gateway never confirmed this optimistic message. */
  failed?: boolean
}
export interface VoiceState {
  user_id: string
  channel_id: string
  self_mute: boolean
  self_deaf: boolean
  video: boolean
  streaming: boolean
  joined_at: number
  /** Set for people the voice bridge carries in from Discord/Minecraft: `user_id` is then
   * `bridge:dc:<id>` / `bridge:mc:<uuid>` (also their LiveKit identity), not a Lumen account. */
  bridge?: BridgeMember
}
export interface BridgeMember {
  source: 'discord' | 'minecraft'
  name: string
  avatar_url: string | null
}
export interface Call {
  channel_id: string
  started_by: string
  started_at: number
  ringing: string[]
}
export interface Friend {
  user: PublicUser
  kind: 'friend' | 'incoming' | 'outgoing' | 'blocked'
  since: number
}
export interface Session {
  id: string
  device_name: string
  ip: string
  created_at: number
  last_used_at: number
  current: boolean
}
export interface Tombstone {
  channel_id: string
  message_id: string
  deleted_at: number
}
/**
 * One member's progress in a DM or group DM: the newest message their client received and the newest one they saw.
 * Ids are UUID v7, so a message is delivered/read when `id <= delivered_id / read_id`. `read_*` is null when the
 * member or I have read receipts turned off.
 */
export interface ReadState {
  channel_id: string
  user_id: string
  delivered_id: string | null
  delivered_at: number | null
  read_id: string | null
  read_at: number | null
}
/** Someone deleted all their messages up to `purged_at`. */
export interface AuthorPurge {
  user_id: string
  purged_at: number
}

export type ClientFrame =
  | { op: 'hello'; protocol: number; token: string; since?: number }
  | { op: 'ping' }
  | { op: 'send_message'; channel_id: string; nonce: string; content: string; reply_to?: string; attachments?: string[]; event?: NewEvent; poll?: NewPoll }
  | { op: 'typing'; channel_id: string }
  | { op: 'set_presence'; status: OwnStatus; custom_status?: string | null }
  | { op: 'voice_join'; channel_id: string; self_mute: boolean; self_deaf: boolean }
  | { op: 'voice_update'; self_mute?: boolean; self_deaf?: boolean; video?: boolean; streaming?: boolean }
  | { op: 'voice_leave' }
  | { op: 'call_ring'; channel_id: string }
  | { op: 'call_decline'; channel_id: string }
  | { op: 'soundboard_play'; channel_id: string; sound_id: string }
  | { op: 'mark_delivered'; channel_id: string; message_id: string }
  | { op: 'mark_read'; channel_id: string; message_id: string }

export type ServerFrame =
  | {
      op: 'ready'
      protocol: number
      session_id: string
      user: Me
      spaces: Space[]
      dms: DmChannel[]
      friends: Friend[]
      presences: Presence[]
      voice_states: VoiceState[]
      calls: Call[]
      tombstones: Tombstone[]
      author_purges?: AuthorPurge[]
      /** The other members' markers in my DMs; missing from older gateways. */
      read_states?: ReadState[]
    }
  | { op: 'pong' }
  | { op: 'error'; code: string; message: string }
  | { op: 'message_create'; message: Message }
  | { op: 'message_update'; message: Message }
  | { op: 'message_delete'; channel_id: string; message_id: string }
  | { op: 'messages_purged'; user_id: string; purged_at: number }
  | { op: 'reaction_update'; channel_id: string; message_id: string; reactions: Reaction[] }
  /** A deleted or purged message is unpinned without this frame. */
  | { op: 'pin_update'; channel_id: string; message_id: string; pinned: boolean }
  | { op: 'rsvp_update'; channel_id: string; message_id: string; rsvp_user_ids: string[] }
  | { op: 'poll_update'; channel_id: string; message_id: string; poll: Poll }
  | { op: 'typing'; channel_id: string; user_id: string }
  | { op: 'presence_update'; presence: Presence }
  | { op: 'user_update'; user: PublicUser }
  | { op: 'space_update'; space: Space }
  | { op: 'dm_create'; dm: DmChannel }
  | { op: 'dm_update'; dm: DmChannel }
  | { op: 'dm_delete'; channel_id: string }
  | { op: 'friend_update'; friend: Friend }
  | { op: 'friend_remove'; user_id: string }
  | { op: 'voice_state_update'; state: VoiceState }
  | { op: 'voice_state_remove'; user_id: string; channel_id: string }
  /** `user_id` null: cleared because the channel emptied. */
  | { op: 'voice_status_update'; channel_id: string; status: string | null; user_id: string | null }
  | { op: 'call_update'; call: Call }
  | { op: 'call_end'; channel_id: string }
  | { op: 'soundboard_update'; space_id: string; sounds: Sound[] }
  | { op: 'soundboard_play'; channel_id: string; sound_id: string; user_id: string }
  | { op: 'emoji_update'; space_id: string; emojis: CustomEmoji[] }
  | { op: 'sticker_update'; space_id: string; stickers: Sticker[] }
  | { op: 'nickname_update'; space_id: string; user_id: string; nickname: string | null }
  | { op: 'thread_create'; thread: Thread }
  | { op: 'thread_update'; thread: Thread }
  | { op: 'thread_delete'; thread_id: string; parent_id: string; space_id: string }
  | ({ op: 'read_state' } & ReadState)

/** The name everyone sees: display name, else user name. Use it for anything sent to others. */
export const publicName = (u: Pick<PublicUser, 'username' | 'display_name'>) => u.display_name || u.username
/** Your private nickname for them (lib/friendNicks), else their public name. Only for showing on this device. */
export const displayName = (u: Pick<PublicUser, 'username' | 'display_name'> & { id?: string }) => friendNickOf(u.id) || publicName(u)

/** Custom emoji: `<:name:id>` / `<a:name:id>` in message text, `c:<id>` as a reaction. `url` is gateway-relative. */
export interface CustomEmoji {
  id: string
  space_id: string
  name: string
  animated: boolean
  url: string
}
/** Sent as a message whose whole content is `<sticker:id>`. */
export interface Sticker {
  id: string
  space_id: string
  name: string
  emoji: string | null
  animated: boolean
  url: string
}

export const MAX_EMOJI_BYTES = 256 * 1024
export const MAX_EMOJIS_PER_SPACE = 100
export const MAX_STICKER_BYTES = 512 * 1024
export const MAX_STICKERS_PER_SPACE = 60

/** A custom soundboard sound of a space; `url` is relative to the gateway. */
export interface Sound {
  id: string
  space_id: string
  name: string
  emoji: string | null
  /** 0–100 */
  volume: number
  duration_ms: number
  url: string
  created_by: string | null
  created_at: number
}

export const MAX_SOUND_BYTES = 512 * 1024
export const MAX_SOUND_MS = 5200
export const MAX_SOUND_NAME_LEN = 32
export const MAX_SOUNDS_PER_SPACE = 48
