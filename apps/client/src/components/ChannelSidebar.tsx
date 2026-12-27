import { ChevronDown, HeadphoneOff, Hash, MicOff, Users, Video, Volume2 } from 'lucide-react'
import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { Channel, Space, VoiceState } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { useStore, voiceIn } from '../lib/store'
import { useUi } from '../lib/ui'
import { useVoice } from '../lib/voice'
import { UserAvatar } from './Avatar'
import { Badge, DmList } from './DmList'
import { UserBar } from './UserBar'
import { VoicePanel } from './voice/VoicePanel'

function SidebarFrame({ header, children }: { header: React.ReactNode; children: React.ReactNode }) {
  return (
    <aside className="glass flex w-60 shrink-0 flex-col border-r border-line bg-sidebar">
      {header}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">{children}</div>
      <VoicePanel />
      <UserBar />
    </aside>
  )
}

// ---------- Home (DMs) ----------

export function HomeSidebar() {
  const view = useUi((s) => s.view)
  const openHome = useUi((s) => s.openHome)
  const incoming = useStore((s) => Object.values(s.friends).filter((f) => f.kind === 'incoming').length)
  const friendsActive = view.kind === 'home' && view.dmId === null
  return (
    <SidebarFrame
      header={
        <header className="flex h-12 shrink-0 items-center border-b border-line px-2.5 shadow-sm">
          <button
            onClick={() => useUi.getState().setGroupDialog({ mode: 'create' })}
            className="w-full truncate rounded-md bg-app/50 px-2 py-1.5 text-left text-[13px] text-faint transition-colors hover:text-muted"
          >
            Unterhaltung finden oder beginnen
          </button>
        </header>
      }
    >
      <button
        onClick={() => openHome(null)}
        className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-[15px] font-medium transition-colors ${
          friendsActive ? 'bg-accent-soft text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg'
        }`}
      >
        <Users size={22} />
        <span className="flex-1 text-left">Freunde</span>
        {incoming > 0 && <Badge count={incoming} />}
      </button>
      <DmList />
    </SidebarFrame>
  )
}

// ---------- Space ----------

export function SpaceSidebar({ space }: { space: Space }) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const view = useUi((s) => s.view)
  const current = view.kind === 'space' ? view.channelId : null

  return (
    <SidebarFrame
      header={
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4 font-display font-semibold shadow-sm transition-colors hover:bg-surface-2/50">
          <span className="truncate">{space.name}</span>
          <ChevronDown size={18} className="shrink-0 text-muted" />
        </header>
      }
    >
      <div className="space-y-4">
        {[...space.categories]
          .sort((a, b) => a.position - b.position)
          .map((cat) => (
            <section key={cat.id}>
              <button
                onClick={() => setCollapsed((c) => ({ ...c, [cat.id]: !c[cat.id] }))}
                className="mb-1 flex w-full items-center gap-1 px-1 text-[11px] font-bold uppercase tracking-wider text-faint hover:text-muted"
              >
                <ChevronDown size={12} className={`transition-transform ${collapsed[cat.id] ? '-rotate-90' : ''}`} />
                {cat.name}
              </button>
              {[...cat.channels]
                .sort((a, b) => a.position - b.position)
                .map((ch) =>
                  ch.kind === 'text' ? (
                    <TextChannelRow key={ch.id} channel={ch} active={current === ch.id} hidden={!!collapsed[cat.id]} />
                  ) : (
                    <VoiceChannelRow key={ch.id} channel={ch} active={current === ch.id} collapsed={!!collapsed[cat.id]} />
                  ),
                )}
            </section>
          ))}
      </div>
    </SidebarFrame>
  )
}

function TextChannelRow({ channel, active, hidden }: { channel: Channel; active: boolean; hidden: boolean }) {
  const unread = useStore((s) => s.unread[channel.id] ?? 0)
  const openSpace = useUi((s) => s.openSpace)
  // Collapsed categories still show the active or unread channels, like Discord.
  if (hidden && !active && !unread) return null
  return (
    <button
      onClick={() => openSpace(channel.space_id, channel.id)}
      className={`group relative my-px flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[15px] transition-colors ${
        active ? 'bg-accent-soft text-fg' : unread ? 'font-semibold text-fg hover:bg-surface-2' : 'text-muted hover:bg-surface-2 hover:text-fg'
      }`}
    >
      {unread > 0 && !active && <span className="absolute top-1/2 -left-2 h-2 w-1 -translate-y-1/2 rounded-r-full bg-fg" />}
      <Hash size={18} className="shrink-0 text-faint" />
      <span className="min-w-0 flex-1 truncate text-left">{channel.name}</span>
      {unread > 0 && !active && <Badge count={unread} className="opacity-90" />}
    </button>
  )
}

function VoiceChannelRow({ channel, active, collapsed }: { channel: Channel; active: boolean; collapsed: boolean }) {
  const states = useStore(useShallow((s) => voiceIn(s, channel.id)))
  const voice = useVoice()
  const openSpace = useUi((s) => s.openSpace)
  const connected = voice.channelId === channel.id
  const [error, setError] = useState<string | null>(null)

  const onClick = () => {
    openSpace(channel.space_id, channel.id)
    if (!connected) {
      setError(null)
      Promise.resolve(voice.join(channel.id)).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Beitritt fehlgeschlagen'))
    }
  }

  if (collapsed && !active && !states.length) return null
  return (
    <div>
      <button
        onClick={onClick}
        className={`flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[15px] transition-colors ${
          active ? 'bg-accent-soft text-fg' : connected ? 'text-fg hover:bg-surface-2' : 'text-muted hover:bg-surface-2 hover:text-fg'
        }`}
      >
        <Volume2 size={18} className={`shrink-0 ${connected ? 'text-success' : 'text-faint'}`} />
        <span className="min-w-0 flex-1 truncate text-left">{channel.name}</span>
        {states.length > 0 && <span className="text-xs text-faint tabular-nums">{states.length}</span>}
      </button>
      {error && <div className="ml-7 text-xs text-danger">{error}</div>}
      {states.length > 0 && (
        <div className="mt-0.5 mb-1 ml-6 space-y-px">
          {states.map((v) => (
            <VoiceMember key={v.user_id} state={v} />
          ))}
        </div>
      )}
    </div>
  )
}

function VoiceMember({ state: v }: { state: VoiceState }) {
  const user = useStore((s) => s.users[v.user_id])
  const openPopout = useUi((s) => s.openPopout)
  if (!user) return null
  return (
    <button
      onClick={(e) => openPopout(user.id, e.currentTarget)}
      className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-sm text-muted animate-in hover:bg-surface-2 hover:text-fg"
    >
      <UserAvatar user={user} size={22} />
      <span className="min-w-0 flex-1 truncate text-left">{displayName(user)}</span>
      <span className="flex shrink-0 items-center gap-1 text-faint">
        {v.streaming && <span className="rounded bg-danger px-1 text-[10px] font-bold text-white">LIVE</span>}
        {v.video && <Video size={14} />}
        {v.self_mute && <MicOff size={14} className="text-danger/80" />}
        {v.self_deaf && <HeadphoneOff size={14} className="text-danger/80" />}
      </span>
    </button>
  )
}
