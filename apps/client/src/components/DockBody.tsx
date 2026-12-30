// What a docked panel or floating window shows: a chat (channel, DM, thread) or one of the lists that
// dock like chats (lib/dock panels: a server's member list, a channel's pinned messages, threads and media, the quick lists).

import { parsePanel } from '../lib/dock'
import { useStore } from '../lib/store'
import { ChatView } from './ChatView'
import { SpaceMemberList } from './MemberList'
import { MediaPanel } from './MediaList'
import { PinsPanel } from './Pins'
import { QuickPanel } from './QuickLists'
import { isQuickKind } from '../lib/quickList'
import { ThreadsPanel } from './ThreadList'

export function DockBody({ chat }: { chat: { channelId: string; thread?: boolean } }) {
  const panel = parsePanel(chat.channelId)
  if (!panel) return <ChatView key={chat.channelId} channelId={chat.channelId} thread={chat.thread} docked />
  if (panel.kind === 'pins') return <PinsPanel key={chat.channelId} channelId={panel.id} />
  if (panel.kind === 'quick') return isQuickKind(panel.id) ? <QuickPanel key={chat.channelId} kind={panel.id} /> : null
  if (panel.kind === 'media') return <MediaPanel key={chat.channelId} channelId={panel.id} />
  if (panel.kind === 'threads') return <ThreadsPanel key={chat.channelId} channelId={panel.id} />
  return <MembersPanel key={chat.channelId} spaceId={panel.id} />
}

function MembersPanel({ spaceId }: { spaceId: string }) {
  const space = useStore((s) => s.spaces.find((x) => x.id === spaceId))
  // Right after the start the server list isn't there yet: empty, not "gone".
  const loaded = useStore((s) => s.spaces.length > 0)
  if (!space && !loaded) return <div className="flex-1 bg-surface" />
  if (!space) return <p className="flex-1 bg-surface p-6 text-center text-sm text-muted">Diesen Server gibt es hier nicht mehr.</p>
  return <SpaceMemberList space={space} fill />
}
