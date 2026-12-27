// Demo mode (no gateway): fills the store with a fake READY built from the static space layout in space.ts.

import { dispatchLocal, setDemoMode } from './connection'
import type { DmChannel, Friend, Me, Message, Presence, PublicUser, Space } from './protocol'
import { SPACE } from './space'
import { useStore } from './store'

const uid = (n: number) => `0190b000-0000-7000-8000-${n.toString().padStart(12, '0')}`
const now = Date.now()

function user(n: number, username: string, display: string | null, accent: string, bio: string | null = null): PublicUser {
  return { id: uid(n), username, display_name: display, avatar_url: null, banner_url: null, accent_color: accent, bio, created_at: now - n * 86_400_000 * 30 }
}

const FRIENDS = [
  user(2, 'lena', 'Lena', '#ec4899', 'Baut die schönsten Häuser auf dem SMP 🏡'),
  user(3, 'max', 'Max', '#22c55e', 'Redstone-Nerd ⚙️'),
  user(4, 'tim', null, '#3b82f6'),
  user(5, 'sophie', 'Sophie', '#f59e0b', 'Immer auf der Suche nach Diamanten 💎'),
  user(6, 'paul', 'Paul', '#06b6d4'),
]

export function startDemo(username: string) {
  setDemoMode(true)
  const me: Me = {
    ...user(1, username.toLowerCase(), username, '#8b5cf6', 'Willkommen im Vorschau-Modus von Lumen ✨'),
    email: 'demo@lumen.local',
  }
  const spaceId = uid(100)
  const space: Space = {
    id: spaceId,
    name: SPACE.name,
    icon_url: null,
    owner_id: me.id,
    categories: SPACE.categories.map((c, ci) => ({
      id: `cat-${ci}`,
      name: c.name,
      position: ci,
      channels: c.channels.map((ch, i) => ({
        id: ch.id,
        kind: ch.kind,
        name: ch.name,
        topic: ch.topic ?? null,
        position: i,
        space_id: spaceId,
        category_id: `cat-${ci}`,
      })),
    })),
  }
  const [lena, max, tim, sophie, paul] = FRIENDS
  const dms: DmChannel[] = [
    { id: uid(200), kind: 'dm', name: null, owner_id: null, recipients: [lena], last_message_at: now - 120_000 },
    { id: uid(201), kind: 'group_dm', name: 'Bau-Crew', owner_id: me.id, recipients: [max, sophie, tim], last_message_at: now - 3_600_000 },
    { id: uid(202), kind: 'dm', name: null, owner_id: null, recipients: [paul], last_message_at: now - 86_400_000 },
  ]
  const friends: Friend[] = [
    ...[lena, max, tim, sophie].map((u) => ({ user: u, kind: 'friend' as const, since: now - 9e8 })),
    { user: paul, kind: 'incoming', since: now - 3e6 },
  ]
  const presences: Presence[] = [
    { user_id: me.id, status: 'online', custom_status: null },
    { user_id: lena.id, status: 'online', custom_status: 'Baut gerade 🏰' },
    { user_id: max.id, status: 'idle', custom_status: null },
    { user_id: sophie.id, status: 'dnd', custom_status: 'Prüfungsphase' },
    { user_id: tim.id, status: 'offline', custom_status: null },
    { user_id: paul.id, status: 'online', custom_status: null },
  ]
  dispatchLocal({
    op: 'ready',
    protocol: 1,
    session_id: 'demo',
    user: me,
    spaces: [space],
    dms,
    friends,
    presences,
    voice_states: [],
    calls: [],
    tombstones: [],
  })

  const chat = SPACE.categories[0].channels[1].id
  let t = now - 50 * 60_000
  const msg = (author: PublicUser, content: string, channel = chat, extra: Partial<Message> = {}): Message => {
    t += 47_000 + Math.round(Math.random() * 90_000)
    return { id: crypto.randomUUID(), channel_id: channel, author, content, nonce: null, reply_to: null, reactions: [], created_at: t, edited_at: null, ...extra }
  }
  const first = msg(lena, 'Hey Leute! Wer ist heute Abend auf dem Server? 👋')
  const list: Message[] = [
    first,
    msg(max, 'Ich bin ab 19 Uhr da, muss noch meine **Redstone-Farm** fertig machen', chat, { reactions: [{ emoji: '⚙️', user_ids: [lena.id] }] }),
    msg(max, 'Die Koordinaten stehen in #koordinaten'),
    msg(sophie, '🔥🔥🔥'),
    msg(lena, `@${me.username} kommst du auch?`, chat, {
      reply_to: { id: first.id, author: lena, content: first.content },
      reactions: [{ emoji: '👍', user_ids: [max.id, sophie.id] }, { emoji: '😂', user_ids: [me.id] }],
    }),
    msg(tim, 'Hat jemand Diamanten übrig? Brauche noch drei für eine Spitzhacke ⛏️', chat, { edited_at: t + 60_000 }),
  ]
  useStore.getState().setHistory(chat, list)
  useStore.getState().setHistory(dms[0].id, [
    msg(lena, 'Hast du mein neues Haus schon gesehen? 🏡', dms[0].id),
    msg(me, 'Noch nicht, zeig mal!', dms[0].id),
    msg(lena, 'Komm heute Abend vorbei 😄', dms[0].id),
  ])
  useStore.setState({ conn: 'online', unread: { [dms[1].id]: 3, [SPACE.categories[1].channels[0].id]: 2 } })
}

export function stopDemo() {
  setDemoMode(false)
  useStore.getState().reset()
}
