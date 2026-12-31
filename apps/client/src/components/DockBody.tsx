// What a docked panel or floating window shows: a chat (channel, DM, thread) or one of the lists that
// dock like chats (lib/dock panels: a server's member list, a channel's pinned messages, threads and media, the quick lists, the friends page, a chat's search, the DM list, someone's profile, the soundboard).

import { parsePanel } from '../lib/dock'
import { useStore } from '../lib/store'
import { Badge, DmList } from './DmList'
import { ChatView, SearchPanel } from './ChatView'
import { GroupMemberList, SpaceMemberList } from './MemberList'
import { DmProfilePanel } from './Profile'
import { FriendsPage } from './FriendsPage'
import { MediaPanel } from './MediaList'
import { PinsPanel } from './Pins'
import { QuickPanel } from './QuickLists'
import { isQuickKind } from '../lib/quickList'
import { ThreadsPanel } from './ThreadList'
import { SoundboardPanel } from './voice/Soundboard'

export function DockBody({ chat, folded }: { chat: { channelId: string; thread?: boolean }; folded?: boolean }) {
  const panel = parsePanel(chat.channelId)
  if (!panel) return <ChatView key={chat.channelId} channelId={chat.channelId} thread={chat.thread} docked folded={folded} />
  if (panel.kind === 'search') return <SearchPanel key={chat.channelId} channelId={panel.id} />
  if (panel.kind === 'friends') return <FriendsPage key={chat.channelId} docked />
  if (panel.kind === 'sounds') return <SoundboardPanel key={chat.channelId} />
  if (panel.kind === 'profile') return <DmProfilePanel key={chat.channelId} userId={panel.id} fill />
  if (panel.kind === 'dms')
    return (
      <div key={chat.channelId} className="min-h-0 flex-1 overflow-y-auto bg-sidebar px-2 pb-3">
        <DmList docked />
      </div>
    )
  if (panel.kind === 'pins') return <PinsPanel key={chat.channelId} channelId={panel.id} />
  if (panel.kind === 'quick') return isQuickKind(panel.id) ? <QuickPanel key={chat.channelId} kind={panel.id} /> : null
  if (panel.kind === 'media') return <MediaPanel key={chat.channelId} channelId={panel.id} />
  if (panel.kind === 'threads') return <ThreadsPanel key={chat.channelId} channelId={panel.id} />
  return <MembersPanel key={chat.channelId} id={panel.id} />
}

/** "members:<id>": the member list of a server or a group, or the profile of the other person in a DM. */
function MembersPanel({ id }: { id: string }) {
  const space = useStore((s) => s.spaces.find((x) => x.id === id))
  const dm = useStore((s) => s.dms[id])
  // Right after the start the server list isn't there yet: empty, not "gone".
  const loaded = useStore((s) => !!s.me)
  if (!space && !dm && !loaded) return <div className="flex-1 bg-surface" />
  if (dm) {
    if (dm.kind === 'group_dm') return <GroupMemberList dm={dm} fill />
    return dm.recipients[0] ? <DmProfilePanel key={dm.recipients[0].id} userId={dm.recipients[0].id} fill /> : null
  }
  if (!space) return <p className="flex-1 bg-surface p-6 text-center text-sm text-muted">Das gibt es hier nicht mehr.</p>
  return <SpaceMemberList space={space} fill />
}

/** Unread messages of a docked or floating chat (counted while it is folded), in its title bar. */
export function UnreadBadge({ channelId }: { channelId: string }) {
  const n = useStore((s) => s.unread[channelId] ?? 0)
  return n > 0 ? <Badge count={n} className="shrink-0" /> : null
}
