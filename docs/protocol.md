# Lumen protocol v1 (source of truth for gateway and clients)

All REST bodies are JSON. Auth: `Authorization: Bearer <access_token>`.
Errors: `{"error":"<snake_code>","message":"<German text>"}`. IDs are UUID v7 strings.
Timestamps are unix **milliseconds** (number). Rust types live in `crates/protocol`,
TypeScript mirrors in `apps/client/src/lib/protocol.ts` — keep both in sync with this file.

## Objects

```ts
type UserStatus = 'online' | 'idle' | 'dnd' | 'offline'      // 'invisible' is sent by clients, shown to others as 'offline'

interface PublicUser {            // what others see
  id: string; username: string; display_name: string | null
  avatar_url: string | null       // absolute path on gateway, e.g. "/media/avatars/<id>.webp?v=3"
  banner_url: string | null
  accent_color: string | null     // "#8b5cf6"
  bio: string | null              // max 190 chars
  created_at: number
  // Profile cosmetics, free for everyone; null = none. Ids come from the allow-lists in crates/protocol.
  avatar_decoration: string | null  // AVATAR_DECORATIONS, animated frame around the avatar
  profile_effect: string | null     // PROFILE_EFFECTS, animated overlay on the profile card
  nameplate: string | null          // NAMEPLATES, background behind the name in member/DM lists
  profile_frame: string | null      // PROFILE_FRAMES, frame around the whole profile card
  name_font: string | null          // NAME_FONTS
  name_effect: string | null        // NAME_EFFECTS: solid | gradient | neon | toon | pop | shimmer | fx-<text effect> (regenbogen, welle, wackeln, huepfen, gluehen, neon, glitzer, feuer, glitch, pixel)
  name_color: string | null         // "#rrggbb"
  name_color2: string | null        // "#rrggbb", second color for gradient/shimmer
  theme_primary: string | null      // "#rrggbb", profile theme (card gradient)
  theme_secondary: string | null    // "#rrggbb"
  pronouns: string | null           // max 40 chars
  bot?: boolean                     // bot account (Discord updates mirror): cannot log in
}
interface Me extends PublicUser {
  email: string
  read_receipts: boolean          // "Lesebestätigungen senden", default true (see Read receipts below)
}

interface Presence { user_id: string; status: UserStatus; custom_status: string | null }  // custom_status max 128

interface Space { id: string; name: string; icon_url: string | null; owner_id: string; categories: Category[]
  members: PublicUser[]          // every verified user; new members arrive via user_update
  nicknames?: Record<string, string>  // user_id → per-space nickname; absent when nobody has one
  threads?: Thread[] }           // threads of its text channels (never in categories); absent when there are none
interface Thread {               // a side conversation off one message of a space text channel
  id: string; space_id: string
  parent_id: string              // the text channel
  root_message_id: string        // the message it hangs off (one thread per message)
  name: string                   // 1–60 chars
  creator_id: string | null; created_at: number
  message_count: number          // its messages still on the server (7-day relay cache)
  last_message_at: number | null // newest message, kept beyond the purge
  root_deleted: boolean          // the root message was deleted or purged; the thread stays readable
}
interface Category { id: string; name: string; position: number; channels: Channel[] }
interface Channel {
  id: string; kind: 'text' | 'voice'; name: string; topic: string | null; position: number
  space_id: string; category_id: string | null
  voice_status?: string | null   // voice channels only: live status text (≤ 60 chars), see PUT /channels/{id}/voice-status
}
interface DmChannel {
  id: string; kind: 'dm' | 'group_dm'
  name: string | null             // group DMs only
  owner_id: string | null         // group DMs only
  recipients: PublicUser[]        // everyone except me
  last_message_at: number | null
}
interface Message {
  id: string; channel_id: string; author: PublicUser
  content: string                 // max 4000
  nonce: string | null            // echoed to the sender only
  reply_to: { id: string; author: PublicUser; content: string } | null   // content truncated to 200
  reactions: Reaction[]
  event?: Event                   // an event card ("Zusagen"); absent on ordinary messages
  poll?: Poll                     // a poll ("Umfrage"); absent on ordinary messages and from older gateways
  attachments: Attachment[]       // may be missing from older gateways; text may be "" when files are attached
  pinned: boolean                 // pinned in its channel; missing (= false) from older gateways
  created_at: number; edited_at: number | null
}
interface Attachment {
  id: string; filename: string; size: number
  content_type: string            // image/png|jpeg|gif|webp (sniffed, shown inline) or application/octet-stream
  width: number | null; height: number | null   // images only, as reported by the uploader
  url: string                     // relative: /attachments/{id}/{filename}
  // Large files only (see "Large files" below); absent on normal attachments:
  large?: true                    // > 100 MB, up to 5 GB; never inline, never collected automatically
  expires_at?: number             // unix ms; the server deletes the file then (24 h after upload)
  gone?: true                     // no longer on the server (expired, deleted by the sender, or everyone has it)
  delivered?: number              // recipients who downloaded it completely (space channels: download count)
  recipients?: number             // DMs/groups: recipients when it was sent ("angekommen bei 2/3")
}
interface Event {
  title: string                   // max 100 characters
  starts_at: number               // unix ms
  place: string | null            // max 100 characters
  rsvp_user_ids: string[]         // who said yes, oldest first; count = length, "I said yes" = contains my id
}
interface Poll {
  question: string                // max 300 characters
  multi: boolean                  // several answers allowed; otherwise a vote replaces my previous one
  closed: boolean                 // closed by its author: no more votes
  options: { text: string; voter_ids: string[] }[]   // 2–10, in order; the index is the option id. Voters oldest first
}                                 // share of an option = its voters / distinct voters of the poll (multi polls may add up to > 100 %)
interface Reaction { emoji: string; user_ids: string[] }   // emoji = unicode emoji (custom emoji later)
interface VoiceState {
  user_id: string; channel_id: string   // a space voice channel OR a dm/group_dm channel (calls)
  self_mute: boolean; self_deaf: boolean; video: boolean; streaming: boolean
  joined_at: number
  bridge?: {                      // only for people the voice bridge carries in (user_id `bridge:dc:<id>` /
    source: 'discord' | 'minecraft'   //   `bridge:mc:<uuid>`, not a Lumen account; mute/deaf/video/streaming false)
    name: string; avatar_url: string | null
  }
}
interface Call {                  // a ringing/active call in a DM or group DM
  channel_id: string; started_by: string; started_at: number
  ringing: string[]               // user ids still being rung
}
interface Friend { user: PublicUser; kind: 'friend' | 'incoming' | 'outgoing' | 'blocked'; since: number }
interface Session { id: string; device_name: string; ip: string; created_at: number; last_used_at: number; current: boolean }
interface ReadState {             // one DM member's progress in one DM / group DM
  channel_id: string; user_id: string
  delivered_id: string | null; delivered_at: number | null   // newest message their client received
  read_id: string | null; read_at: number | null             // newest message they saw; null if either side has receipts off
}
```

## REST

| Method | Path | Body → Response |
|---|---|---|
| GET | `/me` | → `Me` |
| PATCH | `/me` | `{display_name?, bio?, accent_color?, pronouns?, <cosmetics>?, read_receipts?: boolean}` (null clears) → `Me` |
| PUT | `/me/avatar` / `/me/banner` | raw body, `content-type: image/png|jpeg|gif|webp`, max 8 MB (avatar) / 10 MB (banner) → `Me`. Animated GIF allowed. |
| DELETE | `/me/avatar` / `/me/banner` | → `Me` |
| POST | `/me/password` | `{current_password, new_password}` → 204; revokes other sessions; sends `password_changed` mail |
| GET | `/me/sessions` | → `Session[]` |
| DELETE | `/me/sessions/{id}` | → 204 (`/me/sessions` without id = all except current) |
| GET | `/users/{id}` | → `PublicUser` |
| GET | `/users/search?q=` | → `PublicUser[]` (prefix match on username, max 20, excludes blocked) |
| GET | `/media/{kind}/{file}` | serves avatars/banners (public, cacheable) |
| GET | `/friends` | → `Friend[]` |
| POST | `/friends` | `{username}` → `Friend` (outgoing; if they already requested me it becomes `friend`) |
| PUT | `/friends/{user_id}` | accept incoming → `Friend` |
| DELETE | `/friends/{user_id}` | remove friend / cancel / decline → 204 |
| PUT | `/blocks/{user_id}` / DELETE | block / unblock → 204 (block also removes friendship) |
| GET | `/dms` | → `DmChannel[]` (sorted by last_message_at desc) |
| POST | `/dms` | `{user_ids: string[]}` → `DmChannel`. 1 id = 1:1 DM (returns existing). 2–9 ids = new group DM (max 10 members incl. me). Blocked users rejected. |
| PATCH | `/dms/{id}` | `{name}` (group only) → `DmChannel` |
| PUT/DELETE | `/dms/{id}/recipients/{user_id}` | add/remove group member (owner removes others; anyone may remove self = leave) |
| GET | `/spaces` | → `Space[]` (the default space "CousinSMP" is seeded on first start with the categories/channels from `apps/client/src/lib/space.ts`; every verified user is a member) |
| POST | `/spaces/{id}/channels` | `{name, kind, category_id, topic?}` → 201 `Space` (owner only; text names become lowercase-with-dashes) |
| PATCH | `/spaces/{id}/channels/{cid}` | `{name?, topic?}` (`topic: ""` clears) → `Space` (owner only) |
| PUT | `/spaces/{id}/members/{uid}/nickname` | `{nickname: string \| null}` → `{user_id, nickname}`. `uid` may be `@me`. Own nickname: any member; others: owner only (403 `forbidden`). Control chars dropped, whitespace trimmed/collapsed; blank or `null` removes it; > 32 chars → 400 `invalid_nickname`. 404 `space_not_found` / `member_not_found` (not a verified user). Broadcasts `nickname_update` when it changed |
| DELETE | `/spaces/{id}/channels/{cid}` | → `Space` (owner only; drops cached messages; never the last text channel, never an occupied voice channel) |
| PUT | `/channels/{id}/voice-status` | `{status}` → `{channel_id, status}`. Space voice channels only. Control characters dropped, trimmed; ≤ 60 chars (else 400 `invalid_voice_status`); empty/null clears. Only Lumen users connected to that channel (voice state, not a bridge member) may set it (else 403 `not_in_voice`); the space owner may also clear it without being connected. Live state in memory like voice states: cleared automatically when the last Lumen user leaves (bridge members don't count) and by a restart. Changes broadcast `voice_status_update`; the current value is in `Channel.voice_status` of every space snapshot (READY, `GET /spaces`, `space_update`). |
| DELETE | `/channels/{id}/voice-status` | clears it, same rules → `{channel_id, status: null}` |
| GET | `/channels/{id}/messages?before=&after=&limit=50` | → `Message[]` ascending, from the relay cache only (≤ 7 days) |
| POST | `/channels/{id}/attachments` | raw file body (≤ 100 MB), headers `X-Filename` (percent-encoded), optional `X-Width`/`X-Height` → 201 `Attachment` (pending: must be sent within 1 h, max 30 pending per user) |
| GET | `/attachments/{id}/{filename}` | the file (no auth, ids are random); images inline, everything else as download; 404 once expired. Large files need `?d=<token>` (see below) |
| POST | `/channels/{id}/uploads` | large file: `{filename, size}` → 201 `{id, size, chunk_size, received}`; errors `large_count_limit` 409 (`max_files`), `large_daily_limit` 429 (`retry_at`: unix ms or null), `file_too_large` 413, `server_full` 507 |
| GET | `/uploads/{id}` | → `{id, size, chunk_size, received}` (where to resume); 404 `upload_not_found` once dropped |
| PUT | `/uploads/{id}?offset=N` | raw chunk (`chunk_size` bytes, the last one shorter), header `X-Chunk-Sha256` (hex) → `{received}`. 409 `wrong_offset` (with `received`), 400 `chunk_corrupt`/`bad_chunk`, 409 `upload_busy`, 507 `server_full` |
| POST | `/uploads/{id}/finish` | → 201 `Attachment` (large, pending like a normal upload); 409 `upload_incomplete`, 422 `upload_corrupt` (upload dropped) |
| DELETE | `/uploads/{id}` | cancel an upload in progress → 204 |
| GET | `/attachments/large` | → `{files: {attachment, channel_id, message_id, created_at, delivered_to_all}[], uploads_in_progress, max_files}`: my large files on the server now |
| DELETE | `/attachments/{id}` | my large file: delete it from the server now → 204 (the message gets a `message_update` with `gone: true`) |
| POST | `/attachments/{id}/download` | large file I can read → `{url, expires_at}`: relative download link with a personal token, valid until the file expires; 404 once gone |
| POST | `/channels/{id}/messages` | `{content, nonce?, reply_to?, attachments?: string[], event?: {title, starts_at, place?}, poll?: {question, options: string[], multi?}}` → `Message` (same as WS send; used by bots later) |
| PATCH | `/channels/{id}/messages/{mid}` | `{content}` → `Message` (author only) |
| DELETE | `/channels/{id}/messages/{mid}` | → 204 (author, or space admin) |
| PUT/DELETE | `/channels/{id}/messages/{mid}/reactions/{emoji}` | (url-encoded emoji) → 204 |
| GET | `/channels/{id}/pins` | → `Message[]`: the channel's pinned messages, newest pin first (max 50) |
| PUT/DELETE | `/channels/{id}/pins/{mid}` | pin / unpin → 204 (DMs: any member; space channels: author or space owner). `400 pin_limit` when 50 are pinned |
| PUT/DELETE | `/channels/{id}/messages/{mid}/poll/votes/{option}` | vote / unvote (idempotent; `option` = index) → 204. Single choice: a vote replaces my other one. 404 `poll_not_found` / `poll_option_not_found`, 400 `poll_closed` |
| POST | `/channels/{id}/messages/{mid}/poll/close` | close the poll (author only, idempotent) → 204 |
| POST | `/channels/{id}/messages/{mid}/thread` | `{name?}` → 201 `Thread` (start a thread on that message; anyone who may write there). Blank name → first 40 chars of the root (else "Thread"); > 60 chars → 400 `invalid_name`. 409 `thread_exists` (one per message), 400 `threads_unsupported` in DMs, voice channels and threads, 404 for an unknown message. Broadcasts `thread_create` |
| GET | `/threads/{id}` | → `{thread: Thread, root: Message \| null}` (`root` null once deleted/purged); 404 `thread_not_found` |
| PATCH | `/threads/{id}` | `{name}` → `Thread` (creator or space owner, else 403). Broadcasts `thread_update` |
| DELETE | `/threads/{id}` | → 204 (creator or space owner). Its messages are deleted with tombstones. Broadcasts `thread_delete` |
| PUT/DELETE | `/channels/{id}/messages/{mid}/rsvp` | say yes / withdraw (idempotent) → 204; 404 `event_not_found` if the message has no event |
| GET | `/spaces/{id}/sounds` | → `Sound[]` (soundboard, max 48 per space) |
| POST | `/spaces/{id}/sounds?name=&emoji=&volume=&duration_ms=` | raw MP3/OGG/WAV body (≤ 512 KB, ≤ 5200 ms, magic bytes checked) → 201 `Sound[]` (owner only) |
| PATCH | `/spaces/{id}/sounds/{sid}` | `{name?, emoji?, volume?}` → `Sound[]` (owner only) |
| DELETE | `/spaces/{id}/sounds/{sid}` | → `Sound[]` (owner only; clears join sounds pointing at it) |
| GET | `/sounds/{id}.{ext}` | the audio file (no auth, ids are random) |
| GET/PUT | `/me/join-sound` | `{join_sound: string\|null}` — a `Sound` id or built-in `default:<key>` |
| PUT/DELETE | `/channels/{id}/messages/{mid}/reactions/{emoji}` | (url-encoded emoji, or `c:<emoji id>` for a custom emoji) → 204. `PUT …?burst=true` makes it a super reaction (upgrades an existing plain one, never downgrades; 10 per minute per user) |
| GET/POST | `/spaces/{id}/emojis` | list; POST (space owner): raw PNG/GIF/WebP ≤ 256 KB body, `?name=[a-z0-9_]{2,32}` (unique per space, max 100) → 201 `CustomEmoji` |
| PATCH/DELETE | `/spaces/{id}/emojis/{eid}` | `{name}` / delete (space owner) → the space's `CustomEmoji[]` |
| GET/POST | `/spaces/{id}/stickers` | list; POST (space owner): raw PNG/APNG/GIF/WebP ≤ 512 KB body, `?name=…&emoji=<optional unicode emoji>` (max 60) → 201 `Sticker` |
| PATCH/DELETE | `/spaces/{id}/stickers/{sid}` | `{name?, emoji?}` / delete (space owner) → the space's `Sticker[]` |
| GET | `/media/emojis/{file}`, `/media/stickers/{file}` | the image (`url` of the objects), immutable |

Custom emoji are written `<:name:id>` / `<a:name:id>` (animated) in message text and usable in every space and DM.
A sticker is a message whose whole content is `<sticker:id>` (checked against the stickers table when sent).
`Reaction.burst_user_ids` lists the users (subset of `user_ids`) whose reaction is a super reaction.
| POST | `/voice/token` | `{room}` → `{url, token}` — room = space voice channel id or a dm/group_dm id the caller is a member of; 403 otherwise |
| POST | `/bridge/voice` | voice bridge hub only (`Authorization: Bearer <LUMEN_BRIDGE_TOKEN>`, 404 when unset): `{channel_id, members: [{id, name, source, avatar_url}]}` → 204. Replaces the bridge members of that space voice channel (max 100); they expire 90 s after the last report. See integrations/voice-bridge/PROTOCOL.md |

Permissions (Phase 1, simple): every verified user is a member of the default space; the space owner
(first registered user) is admin. Full roles come later.

## Relay cache (privacy model, see PLAN.md 2.3)
- Messages are kept server-side **max 7 days** (purged hourly), then only clients have them.
- Attachments follow their message: deleted with it, and after 7 days at the latest. Unsent uploads are dropped after 1 hour. Clients keep their own copy (Cache API).

## Large files (> 100 MB, up to 5 GB)
- Uploaded in chunks of `chunk_size` (8 MB, far below the reverse proxy's body limit): `POST /channels/{id}/uploads`,
  then `PUT /uploads/{id}?offset=…` in order, then `POST /uploads/{id}/finish`. Each chunk is checked against its
  `X-Chunk-Sha256` and written straight to disk; `finish` re-reads the whole file, checks its size and every chunk
  hash, and stores the file's SHA-256. After a network drop the client asks `GET /uploads/{id}` for `received` and
  continues there (a half-written chunk is discarded). Sessions without progress for 1 hour are dropped.
- Stored **24 hours** at most (`expires_at`). A sweep runs every 5 minutes; serving and sending refuse expired files
  on their own, so the limit holds even between sweeps. Deleting the message deletes the file right away, and so does
  the sender with `DELETE /attachments/{id}`.
- Not collected automatically (`/attachments/waiting` leaves them out): recipients download on demand through
  `POST /attachments/{id}/download`. The link carries a personal token (stored hashed, valid until expiry), supports
  `Range` (resume) and sends `Content-Length`. A response that delivered the file's last byte counts as delivered
  for that user (not for the sender); once every recipient has it the file is deleted, as with normal attachments.
  Every delivery sends a `message_update` so the sender sees "angekommen bei 2/3" (DMs/groups) or a download count
  (space channels, which have no member list).
- Limits per user, configurable on the gateway (defaults): `LUMEN_LARGE_MAX_FILES` (3) large files on the server at
  once, uploads in progress included — deleting one frees its slot, and the client then offers the "delete some?"
  dialog; `LUMEN_LARGE_DAILY_MB` (10240) bytes per rolling 24 h — deleting does **not** refund this;
  `LUMEN_LARGE_MAX_FILE_MB` (5120) per file. Globally, uploads are refused (`server_full`) when the media disk would
  fall below `LUMEN_LARGE_DISK_RESERVE_MB` (5120) free, counting what running uploads will still write; checked at
  start and per chunk. `LUMEN_LARGE_TTL_HOURS` (24) sets the lifetime.
- Large files have their own limits and never count against the 1 GB / 100 waiting files quota of normal attachments.
- Edits replace the cached copy; deletes remove it and leave a tombstone `{channel_id, message_id, deleted_at}` kept 30 days.
- `GET …/messages` returns cached messages; `READY` includes tombstones since `since` if the client sends it.

## WebSocket `/ws`

Client → server:
```ts
{op:'hello', protocol:1, token, since?: number}       // since = newest created_at the client has locally (for tombstones)
{op:'ping'}
{op:'send_message', channel_id, nonce, content, reply_to?: string, attachments?: string[], event?: {title, starts_at, place?}, poll?: {question, options: string[], multi?}}   // ids of own pending uploads in this channel, max 10
{op:'typing', channel_id}
{op:'set_presence', status: 'online'|'idle'|'dnd'|'invisible', custom_status?: string|null}
{op:'voice_join', channel_id, self_mute, self_deaf}   // also used to join/start a DM call
{op:'voice_update', self_mute?, self_deaf?, video?, streaming?}
{op:'voice_leave'}
{op:'call_ring', channel_id}                           // start ringing the other members (caller must voice_join too)
{op:'call_decline', channel_id}                        // stop ringing me
{op:'soundboard_play', channel_id, sound_id}            // play a sound for everyone in my voice channel (1 per 1.5 s)
{op:'mark_delivered', channel_id, message_id}           // DMs only: this message arrived on my client
{op:'mark_read', channel_id, message_id}                // DMs only: this message was in view in a focused window
```

Server → client:
```ts
{op:'ready', protocol, session_id, user: Me, spaces: Space[], dms: DmChannel[], friends: Friend[],
  presences: Presence[], voice_states: VoiceState[], calls: Call[], tombstones: Tombstone[],
  author_purges: AuthorPurge[], read_states: ReadState[]}   // read_states: the other members' markers in my DMs
{op:'pong'}
{op:'error', code, message}
{op:'message_create', message}
{op:'message_update', message}
{op:'message_delete', channel_id, message_id}
{op:'reaction_update', channel_id, message_id, reactions: Reaction[]}
{op:'pin_update', channel_id, message_id, pinned: boolean}   // pinned or unpinned (message_delete also means unpinned)
{op:'rsvp_update', channel_id, message_id, rsvp_user_ids: string[]}   // event "Zusagen" changed (full list)
{op:'poll_update', channel_id, message_id, poll: Poll}   // someone voted / unvoted or the poll was closed (full poll)
{op:'typing', channel_id, user_id}
{op:'presence_update', presence}
{op:'user_update', user: PublicUser}                   // profile changed
{op:'space_update', space: Space}                      // channels changed (full snapshot; carries emojis and stickers)
{op:'emoji_update', space_id, emojis: CustomEmoji[]}   // full list of that space
{op:'sticker_update', space_id, stickers: Sticker[]}   // full list of that space
{op:'nickname_update', space_id, user_id, nickname: string | null}  // null = removed
{op:'thread_create', thread: Thread}                   // a thread was started
{op:'thread_update', thread: Thread}                   // renamed, got/lost a message, or its root was deleted (full thread)
{op:'thread_delete', thread_id, parent_id, space_id}   // the thread and its messages are gone
{op:'dm_create' | 'dm_update', dm: DmChannel}
{op:'dm_delete', channel_id}                           // left/removed
{op:'friend_update', friend}                           // created/changed
{op:'friend_remove', user_id}
{op:'voice_state_update', state: VoiceState}
{op:'voice_state_remove', user_id, channel_id}
{op:'voice_status_update', channel_id, status: string | null, user_id: string | null}   // voice channel status changed; user_id null = cleared because the channel emptied
{op:'call_update', call}                               // ringing list changed
{op:'call_end', channel_id}                            // nobody left in the call
{op:'soundboard_update', space_id, sounds: Sound[]}    // soundboard changed (full list)
{op:'soundboard_play', channel_id, sound_id, user_id}  // play locally; also a joiner's join sound (not sent to the joiner)
{op:'read_state', channel_id, user_id, delivered_id, delivered_at, read_id, read_at}   // a ReadState, flat
```

Delivery rules: space events go to all space members; DM events only to its members; presence and
profile updates go to users who share a space, a DM or a friendship. A user is `online` while at least one
socket is connected (status from `set_presence`, default online), `offline` when the last one closes.
A user can be in **one** voice channel at a time (joining another leaves the first). Closing the socket
removes the voice state after a 15 s grace period (a reconnecting client keeps it by re-sending `voice_join`). A call ends when the last voice
state in that DM leaves; ringing times out after 45 s.

## Gateway implementation notes (v1 details the tables above leave open)

- **Ids.** Default space `0190a000-0000-7000-8000-000000000100`, categories `…000000000101`–`…103`;
  channel ids as in `apps/client/src/lib/space.ts`. Seeded on every start if missing.
  `owner_id` = first verified user (`""` while there is none). `members` = all verified users, oldest
  first; when a user verifies their email, `user_update` with their profile goes to everyone connected, so
  clients add unknown `user_update` users to the member list.
- **Status codes.** Successful `POST /friends`, `POST /dms`, `PUT /friends/{id}`, `PUT /dms/{id}/recipients/{uid}`
  return `200` with the object. `DELETE /me/sessions` (no id) revokes all sessions except the current one.
  Revoking sessions (logout, session delete, password change/reset) also closes their WebSockets, and
  `hello` with an access token whose session is revoked gets `error unauthorized`.
- **Messages.** `before`/`after` are **message ids** (UUID v7 sort by time); `limit` default 50, clamped to
  1–100. Without `after` you get the newest messages (before `before`), with `after` the oldest after it;
  always ascending. `reply_to` must be a message still in the relay cache **in the same channel**, otherwise
  `400 invalid_reply`. Empty/whitespace-only content → `400 empty_message`; > 4000 chars →
  `400 message_too_long`. Nonce max 64 chars. Messages cannot be sent to voice channels. Sends are rate-limited
  to 10 per 10 s per user (`429 rate_limited` / WS `error rate_limited`); edits/deletes/reactions share 30 per 10 s.
  In DMs only the author may delete; in space channels the author or the space owner.
- **Reactions.** Emoji = 1–16 chars, at least one non-ASCII char, no whitespace; max 20 distinct emojis per message.
  `reaction_update` always carries the full reaction list of the message.
- **Pins.** At most 50 per channel (`400 pin_limit`, checked in the same statement as the insert). In DMs and group
  DMs every member may pin and unpin; in space channels the message's author or the space owner, the same people who
  may delete it (no roles yet). Pinning needs write access (a blocked 1:1 DM answers `403 user_blocked`), unpinning
  only access. Pinning a pinned message or unpinning one that isn't pinned is a `204` without a frame; otherwise
  `pin_update` goes to the channel's audience. A pin lives as long as its message: deleting it, "delete all my
  messages", deleting the channel or group and the 7-day purge drop it without a `pin_update`, so clients treat
  `message_delete` and `messages_purged` as unpinned too. Edits keep the pin.
- **Events.** `send_message` / `POST …/messages` take an optional `event` `{title, starts_at, place?}` (title 1–100 and
  place ≤ 100 characters after trimming, `starts_at` in 2000–2100; `400 invalid_event`); the text may then be empty. One event
  per message; it and its RSVPs are deleted with the message. Anyone who can write in the channel can say yes
  (`rsvp_update` always carries the full list); withdrawing only needs membership.
- **Polls.** `send_message` / `POST …/messages` take an optional `poll` `{question, options, multi?}` (question 1–300,
  2–10 options of 1–80 characters after trimming; `400 invalid_poll`, also when `event` is sent too); the text may then be
  empty. One poll per message; it, its options and votes are deleted with the message. Anyone who can write in the channel
  can vote; unvoting only needs membership. The author can close it (`POST …/poll/close`), after which votes and unvotes
  fail with `400 poll_closed`. Every change sends `poll_update` with the full poll to the channel's audience.
- **Threads.** A thread is a channel of its own (`channels` row with kind `thread`, `parent_id`, `root_message_id`), so
  every channel operation works with the thread id as `channel_id`: messages, edits, deletes, reactions, pins, polls,
  events, attachments, typing, tombstones. Access is the parent channel's. Threads never appear in `categories` (clients
  that don't know threads simply don't see them) and are not channels for `/spaces/{id}/channels/{cid}` (404) nor for the
  100-channel cap. Every new or deleted message in a thread also sends `thread_update` (after `message_create` /
  `message_delete`), as does deleting its root message (`root_deleted: true`). Deleting the parent channel deletes its
  threads (clients see them gone in the `space_update`). The purge removes a thread once all its messages and its root are
  gone and it saw no activity for 7 days; clients notice on the next READY (no frame). Clients show threads with activity
  in the last 7 days in the sidebar.
- **Blocks.** A block in either direction stops friend requests, creating/adding to DMs with that user, and in an
  existing 1:1 DM: sending, reacting, typing, voice/calls and voice tokens (`403 user_blocked`).
- **DMs.** `dm_create` is sent to every member when a DM/group is created (also 1:1), and to a newly added
  member; the others get `dm_update`. If the owner leaves a group, the longest-standing member becomes owner;
  when the last member leaves, the group and its cached messages are deleted. DM ids of channels you are not
  a member of answer `404` (not 403).
- **Profiles.** `PATCH /me`: absent field = unchanged, `null` or empty string = cleared. `display_name` max 32
  chars, `bio` max 190, `accent_color` `#rrggbb` (stored lowercase), `pronouns` max 40. Cosmetic ids must be in
  their allow-list (`400 invalid_avatar_decoration` / `invalid_profile_effect` / `invalid_nameplate` /
  `invalid_profile_frame` / `invalid_name_font` / `invalid_name_effect`), the name and theme colors are `#rrggbb`
  (`400 invalid_name_color` / `invalid_theme_color`). Changes are broadcast as `user_update`.
  `GET /users/{id}` only returns verified users.
- **Media.** `content-type` must be one of the four image types (`415 unsupported_media_type` otherwise), but the
  stored type is decided by the magic bytes (`400 invalid_image` if they are not PNG/JPEG/GIF/WebP);
  too large → `413 file_too_large`. Files are served from `/media/{avatars|banners}/<user_id>.<ext>` with
  `Cache-Control: public, max-age=31536000, immutable`; the `?v=` in the URL changes on every upload/delete.
- **Presence.** `set_presence.custom_status`: absent = keep, `null` = clear (max 128 chars). The last status
  survives reconnects (in memory only). READY `presences` lists everyone online except invisible users.
  Since every verified user shares the default space, presence/profile updates go to all connected users.
- **Voice/calls.** `voice_join` into a DM creates a `Call` (with empty `ringing`) if none exists and removes
  the joiner from `ringing` (= answering). `call_ring` sets `ringing` to all DM members not in the call's
  voice; after 45 s ringing is cleared (and the call ends if nobody is in voice). `call_decline` ending the last
  ringing with nobody in voice also ends the call. The 15 s grace starts when the user's **last** socket closes;
  only a `voice_join` (re-announce) within it keeps the voice state — a plain new `hello` does not, so a
  restarted client that doesn't rejoin leaves no ghost behind.
- **Voice token.** Identity (`sub`) = **user id** (no longer the username); `name` = display name or username;
  `metadata` = JSON string `{username, avatar_url, accent_color}`. The unauthenticated dev path
  (`LUMEN_DEV=1` + `LUMEN_INSECURE_DEV_TOKENS=1`, body `{room, identity}`) is unchanged and skips room checks.
- **Tombstones in READY:** only with `since` (deleted_at > since); without `since` the list is empty.
- **Read receipts (DMs and group DMs only).** The server keeps one marker per member and DM (`delivered_id`,
  `read_id` + times), never per message; it goes away when the member leaves. Clients send `mark_delivered`
  for messages that arrived over the socket (and the newest one after loading history) and `mark_read` for the
  newest message in view while the window is focused; `mark_read` also moves `delivered`. Markers only move
  forward (UUID v7 ids compare as strings); a `message_id` that is not a cached message of that channel is
  ignored. Non-members get `not_found`, space channels `invalid_request`, blocked 1:1 DMs `forbidden`;
  60 marks per 10 s per user. `read_state` goes to the DM's other members (never back to the marker's owner),
  at most once per second per member and DM: the first change at once, later ones coalesced into one trailing
  frame with the newest state. A message of mine is *delivered* when one recipient's `delivered_id >= id`, *read*
  when every recipient's `read_id >= id`. Reciprocal privacy: with `read_receipts: false` a user's reads are not
  stored (turning it off clears them, so the others see delivered again) and they get every `ReadState` with
  `read_id`/`read_at` null; turning it on or off resends all markers of their DMs to their own sockets.
  Delivered works either way.
- **WS error codes.** `bad_frame`, `not_identified`, `protocol_mismatch`, `message_too_long`, `unauthorized`,
  `forbidden`, `not_found`, `invalid_request`, `rate_limited`, `internal`. The `message` is German text.
- **CORS.** Any origin (incl. `null` from Electron `file://`), any method and header, no credentials.
