// What a docked panel or floating window shows: a chat (channel, DM, thread) or one of the lists that
// dock like chats (lib/dock panels: a server's member list, a channel's pinned messages, threads and media, the quick lists, the friends page and its "Gerade aktiv" column, a chat's search, the DM list, someone's profile, the soundboard, who is in a voice channel, a picture, a text file, a code block, a YouTube video, the notepad, the settings, the emoji picker, a server's events or channels, a poll).

import { parsePanel } from '../lib/dock'
import { useStore, voiceIn } from '../lib/store'
import { Badge, DmList } from './DmList'
import { ChatView, SearchPanel, findChannel } from './ChatView'
import { GroupMemberList, SpaceMemberList } from './MemberList'
import { DmProfilePanel } from './Profile'
import { ActiveNow, FriendsPage } from './FriendsPage'
import { MediaPanel } from './MediaList'
import { PinsPanel } from './Pins'
import { QuickPanel } from './QuickLists'
import { isQuickKind } from '../lib/quickList'
import { ThreadsPanel } from './ThreadList'
import { SoundboardPanel } from './voice/Soundboard'
import { ClipWindow, ImageWindow, TextFileWindow } from './Attachments'
import { VideoWindow } from './VideoEmbed'
import { NotesPanel } from './NotesPanel'
import { SettingsWindow } from './SettingsModal'
import { EmojiWindow } from './StickerPicker'
import { EventsPanel } from './EventCard'
import { PollWindow } from './PollCard'
import { MessageWindow } from './MessageWindow'
import { BridgedMember, ChannelsPanel, VoiceMember } from './ChannelSidebar'
import { bridgedOfState, useBridged, useVoice } from '../lib/voice'
import { useShallow } from 'zustand/react/shallow'
import { CodeWindow } from './Markdown'

export function DockBody({ chat, folded }: { chat: { channelId: string; thread?: boolean }; folded?: boolean }) {
  const panel = parsePanel(chat.channelId)
  if (!panel) return <ChatView key={chat.channelId} channelId={chat.channelId} thread={chat.thread} docked folded={folded} />
  if (panel.kind === 'search') return <SearchPanel key={chat.channelId} channelId={panel.id} />
  if (panel.kind === 'friends') return <FriendsPage key={chat.channelId} docked />
  if (panel.kind === 'active') return <ActiveNow key={chat.channelId} docked />
  if (panel.kind === 'channels') return <ChannelsPanel key={chat.channelId} spaceId={panel.id} />
  if (panel.kind === 'events') return <EventsPanel key={chat.channelId} spaceId={panel.id} />
  if (panel.kind === 'emoji') return <EmojiWindow key={chat.channelId} />
  if (panel.kind === 'settings') return <SettingsWindow key={chat.channelId} start={panel.id} />
  if (panel.kind === 'notes') return <NotesPanel key={chat.channelId} id={panel.id} />
  if (panel.kind === 'poll') return <PollWindow key={chat.channelId} id={panel.id} />
  if (panel.kind === 'msg') return <MessageWindow key={chat.channelId} id={panel.id} />
  if (panel.kind === 'video') return <VideoWindow key={chat.channelId} id={panel.id} />
  if (panel.kind === 'image') return <ImageWindow key={chat.channelId} id={panel.id} />
  if (panel.kind === 'code') return <CodeWindow key={chat.channelId} id={panel.id} />
  if (panel.kind === 'file') return <TextFileWindow key={chat.channelId} id={panel.id} />
  if (panel.kind === 'clip') return <ClipWindow key={chat.channelId} id={panel.id} />
  if (panel.kind === 'voice') return <VoicePeoplePanel key={chat.channelId} channelId={panel.id} />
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

/** "voice:<channel>": who is in a voice channel right now, also without being in it; a click on "Beitreten" joins. */
function VoicePeoplePanel({ channelId }: { channelId: string }) {
  const channel = useStore((s) => findChannel(s.spaces, channelId))
  const states = useStore(useShallow((s) => voiceIn(s, channelId)))
  // re-render when a bridged person's LiveKit name arrives (bridgedOfState reads it)
  useBridged()
  const voice = useVoice()
  if (!channel) return <p className="flex-1 bg-surface p-6 text-center text-sm text-muted">Das gibt es hier nicht mehr.</p>
  const inside = voice.channelId === channelId
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-sidebar p-2">
      <div className="mb-2 flex items-center gap-2 px-1.5">
        <span className="min-w-0 flex-1 truncate text-xs text-faint">{states.length === 0 ? 'Niemand drin' : states.length === 1 ? '1 Person drin' : `${states.length} Leute drin`}</span>
        {!inside && (
          <button type="button" onClick={() => void voice.join(channelId)} className="rounded-lg bg-success px-2.5 py-1 text-xs font-semibold text-white hover:brightness-110">
            Beitreten
          </button>
        )}
      </div>
      <div className="space-y-px">
        {states.map((v) => {
          const b = bridgedOfState(v)
          return b ? <BridgedMember key={v.user_id} p={b} /> : <VoiceMember key={v.user_id} state={v} />
        })}
      </div>
    </div>
  )
}

/** Unread messages of a docked or floating chat (counted while it is folded), in its title bar. */
export function UnreadBadge({ channelId }: { channelId: string }) {
  const n = useStore((s) => s.unread[channelId] ?? 0)
  return n > 0 ? <Badge count={n} className="shrink-0" /> : null
}
