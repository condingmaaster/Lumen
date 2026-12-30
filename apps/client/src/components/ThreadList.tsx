// All threads of the open text channel: the threads button in the chat header and the list behind it. The sidebar
// shows only the threads active in the last week; this list also has the quiet ones, until the purge removes them.

import { MessagesSquare, PanelRight, PictureInPicture2 } from 'lucide-react'
import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { Thread } from '../lib/protocol'
import { useStore } from '../lib/store'
import { isActiveThread, lastActivity, openThread } from '../lib/threads'
import { useUi } from '../lib/ui'
import { dockChat, panelKey, popChat } from '../lib/dock'
import { isMobile } from '../lib/mobile'
import { dockable, useButtonDock } from './dockParts'
import { stampOf } from './MessageItem'
import { Floating, anchorOf } from './Overlay'
import type { Anchor } from './Overlay'

const useChannelThreads = (channelId: string) =>
  useStore(
    useShallow((s) =>
      Object.values(s.threads)
        .filter((t) => t.parent_id === channelId)
        .sort((a, b) => lastActivity(b) - lastActivity(a)),
    ),
  )

export function ThreadsButton({ channelId }: { channelId: string }) {
  const threads = useChannelThreads(channelId)
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const dockDrag = useButtonDock(panelKey('threads', channelId))
  return (
    <>
      <button
        {...dockDrag}
        title={threads.length ? `Threads (${threads.length})` : 'Threads'}
        aria-label={threads.length ? `Threads, ${threads.length}` : 'Threads'}
        aria-haspopup="dialog"
        onClick={(e) => setAnchor(anchor ? null : anchorOf(e.currentTarget))}
        className={`lm-head-btn relative rounded-lg p-1.5 transition-colors hover:bg-surface-2 hover:text-fg ${anchor ? 'text-fg' : 'text-muted'}`}
      >
        <MessagesSquare size={20} />
      </button>
      {anchor && <ThreadList channelId={channelId} threads={threads} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

function ThreadList({ channelId, threads, anchor, onClose }: { channelId: string; threads: Thread[]; anchor: Anchor; onClose: () => void }) {
  const key = panelKey('threads', channelId)
  return (
    <Floating anchor={anchor} side="bottom" align="end" onClose={onClose}>
      <div role="dialog" aria-label="Threads" className="glass flex max-h-[min(70vh,520px)] w-[360px] max-w-[calc(100vw-32px)] flex-col rounded-xl border border-line bg-elevated text-sm shadow-2xl">
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5 font-semibold">
          <MessagesSquare size={16} className="text-faint" />
          <span className="flex-1">Threads</span>
          {!isMobile() && (
            <>
              <button type="button" className="lm-win-btn" title="Rechts andocken" aria-label="Rechts andocken" onClick={() => (onClose(), dockChat(key, 'right'))}>
                <PanelRight size={15} />
              </button>
              <button type="button" className="lm-win-btn" title="Als Fenster öffnen" aria-label="Als Fenster öffnen" onClick={() => (onClose(), popChat(key))}>
                <PictureInPicture2 size={15} />
              </button>
            </>
          )}
        </div>
        <ThreadItems threads={threads} onPicked={onClose} />
      </div>
    </Floating>
  )
}

/** The threads of a channel docked or in a window (lib/dock panel "threads:<channelId>"). */
export function ThreadsPanel({ channelId }: { channelId: string }) {
  const threads = useChannelThreads(channelId)
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface text-sm">
      <ThreadItems threads={threads} />
    </div>
  )
}

function ThreadItems({ threads, onPicked }: { threads: Thread[]; onPicked?: () => void }) {
  const unread = useStore((s) => s.unread)
  const openId = useUi((s) => s.thread)
  const now = Date.now()
  const active = threads.filter((t) => isActiveThread(t, now))
  const older = threads.filter((t) => !isActiveThread(t, now))
  const row = (t: Thread) => (
    <button
      key={t.id}
      onClick={() => {
        onPicked?.()
        openThread(t.id)
      }}
      data-intent-chat={t.id}
      {...dockable(t.id, { thread: true, after: onPicked })}
      className={`lm-card block w-full rounded-xl p-2.5 text-left ${t.id === openId ? 'ring-1 ring-accent' : ''}`}
    >
      <div className="flex items-center gap-2">
        <MessagesSquare size={15} className="shrink-0 text-faint" />
        <span className={`min-w-0 flex-1 truncate ${unread[t.id] ? 'font-semibold text-fg' : ''}`}>{t.name}</span>
        <span className="shrink-0 text-[11px] text-faint">{stampOf(lastActivity(t))}</span>
      </div>
      <p className="mt-1 pl-[23px] text-xs text-muted">
        {t.message_count === 1 ? '1 Antwort' : `${t.message_count} Antworten`}
        {t.root_deleted && ' · Ausgangsnachricht gelöscht'}
      </p>
    </button>
  )
  return (
    <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
      {threads.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-muted">
          <MessagesSquare size={26} className="text-faint" />
          <p className="font-semibold text-fg">Noch keine Threads</p>
          <p>Über das Nachrichtenmenü startest du mit „Thread starten“ ein Nebengespräch zu einer Nachricht.</p>
        </div>
      ) : (
        <>
          {active.map(row)}
          {older.length > 0 && <p className="px-1 pt-2 text-[11px] font-semibold tracking-wide text-faint uppercase">Älter als eine Woche</p>}
          {older.map(row)}
        </>
      )}
    </div>
  )
}
