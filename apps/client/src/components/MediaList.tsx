// "Medien": every picture and file of the open chat on one page, from the messages on this device (the server
// keeps a week). Pictures open in the lightbox and can be paged through across the whole chat; every entry has a
// way back to its message.

import { Images, PanelRight, PictureInPicture2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { isImage } from '../lib/attachments'
import type { Attachment, Message } from '../lib/protocol'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { dockChat, panelKey, popChat } from '../lib/dock'
import { isMobile } from '../lib/mobile'
import { openInMain, useButtonDock } from './dockParts'
import { FileCard, ImageTile, LargeFileCard, Lightbox } from './Attachments'
import { stampOf } from './MessageItem'
import { Floating, anchorOf } from './Overlay'
import type { Anchor } from './Overlay'

interface Item {
  a: Attachment
  m: Message
}

export function MediaButton({ channelId }: { channelId: string }) {
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const dockDrag = useButtonDock(panelKey('media', channelId))
  return (
    <>
      <button
        {...dockDrag}
        title="Medien"
        aria-label="Medien"
        aria-haspopup="dialog"
        onClick={(e) => setAnchor(anchor ? null : anchorOf(e.currentTarget))}
        className={`lm-head-btn rounded-lg p-1.5 transition-colors hover:bg-surface-2 hover:text-fg ${anchor ? 'text-fg' : 'text-muted'}`}
      >
        <Images size={20} />
      </button>
      {anchor && <MediaList channelId={channelId} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  )
}

function MediaList({ channelId, anchor, onClose }: { channelId: string; anchor: Anchor; onClose: () => void }) {
  const key = panelKey('media', channelId)
  return (
    <MediaView
      channelId={channelId}
      onPicked={onClose}
      extra={
        !isMobile() && (
          <>
            <button type="button" className="lm-win-btn" title="Rechts andocken" aria-label="Rechts andocken" onClick={() => (onClose(), dockChat(key, 'right'))}>
              <PanelRight size={15} />
            </button>
            <button type="button" className="lm-win-btn" title="Als Fenster öffnen" aria-label="Als Fenster öffnen" onClick={() => (onClose(), popChat(key))}>
              <PictureInPicture2 size={15} />
            </button>
          </>
        )
      }
      frame={(body, viewing) => (
        <Floating anchor={anchor} side="bottom" align="end" onClose={() => !viewing && onClose()}>
          <div role="dialog" aria-label="Medien" className="glass flex max-h-[min(75vh,560px)] w-[380px] max-w-[calc(100vw-32px)] flex-col rounded-xl border border-line bg-elevated text-sm shadow-2xl">
            {body}
          </div>
        </Floating>
      )}
    />
  )
}

/** Pictures and files of a chat docked or in a window (lib/dock panel "media:<channelId>"). */
export function MediaPanel({ channelId }: { channelId: string }) {
  return <MediaView channelId={channelId} frame={(body) => <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface text-sm">{body}</div>} />
}

function MediaView({ channelId, onPicked, extra, frame }: { channelId: string; onPicked?: () => void; extra?: ReactNode; frame: (body: ReactNode, viewing: boolean) => ReactNode }) {
  const messages = useStore(useShallow((s) => s.messages[channelId] ?? []))
  const me = useStore((s) => s.me?.id)
  // Newest first; messages still on their way have no files that work yet.
  const { images, files } = useMemo(() => {
    const images: Item[] = []
    const files: Item[] = []
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]
      if (m.pending || m.failed) continue
      for (const a of m.attachments ?? []) (isImage(a) ? images : files).push({ a, m })
    }
    return { images, files }
  }, [messages])
  // Until a tab is picked, the one with something in it (a docked list may show before the messages load).
  const [picked, setTab] = useState<'images' | 'files' | null>(null)
  const tab = picked ?? (images.length || !files.length ? 'images' : 'files')
  // The open picture by id: a new picture arriving puts itself in front and would shift a plain index.
  const [openId, setOpenId] = useState<string | null>(null)
  const found = openId === null ? -1 : images.findIndex((x) => x.a.id === openId)
  const open = found < 0 ? null : found
  const setOpen = (i: number | null) => setOpenId(i === null ? null : (images[i]?.a.id ?? null))
  const grid = useRef<HTMLDivElement>(null)
  const jump = (m: Message) => {
    onPicked?.()
    // Shown nowhere yet (a docked list of a chat not open): it opens as the main view first.
    const st = useStore.getState()
    if (st.activeChannelId !== m.channel_id && !st.shownChats[m.channel_id]) openInMain({ channelId: m.channel_id })
    useUi.getState().setPendingJump({ channelId: m.channel_id, messageId: m.id })
  }
  const tabBtn = (id: 'images' | 'files', label: string, n: number) => (
    <button
      role="tab"
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${tab === id ? 'bg-accent-soft text-fg' : 'text-muted hover:text-fg'}`}
    >
      {label} <span className="text-faint">{n}</span>
    </button>
  )
  return (
    <>
      {frame(
        <>
          <div className="flex items-center gap-2 border-b border-line px-3 py-2">
            <Images size={16} className="text-faint" />
            <span className="font-semibold">Medien</span>
            <div role="tablist" className="ml-auto flex gap-1">
              {tabBtn('images', 'Bilder', images.length)}
              {tabBtn('files', 'Dateien', files.length)}
            </div>
            {extra}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {(tab === 'images' ? images : files).length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-muted">
                <Images size={26} className="text-faint" />
                <p className="font-semibold text-fg">{tab === 'images' ? 'Noch keine Bilder' : 'Noch keine Dateien'}</p>
                <p>Hier erscheint alles, was in den letzten Tagen in diesem Chat geteilt wurde.</p>
              </div>
            ) : tab === 'images' ? (
              <div ref={grid} className="grid grid-cols-[repeat(auto-fill,minmax(100px,1fr))] gap-1.5">
                {images.map(({ a, m }, i) => (
                  <ImageTile key={a.id} a={a} msg={m} single={false} onOpen={() => setOpen(i)} />
                ))}
              </div>
            ) : (
              <div className="space-y-2">
                {files.map(({ a, m }) => (
                  <div key={a.id}>
                    {a.large ? <LargeFileCard a={a} mine={m.author.id === me} /> : <FileCard a={a} preview={false} />}
                    <button onClick={() => jump(m)} className="mt-0.5 px-1 text-[11px] text-faint hover:text-accent hover:underline">
                      {stampOf(m.created_at)} · Zur Nachricht
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          {tab === 'images' && open === null && images.length > 0 && (
            <p className="border-t border-line px-3 py-1.5 text-[11px] text-faint">Klick öffnet das Bild, mit ← → blätterst du durch alle.</p>
          )}
        </>,
        open !== null,
      )}
      {open !== null && images[open] && (
        <Lightbox
          images={images.map((x) => x.a)}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          tileOf={(i) => {
            const el = grid.current?.children[i]
            return el instanceof HTMLElement && el.classList.contains('lm-att-tile') ? el : null
          }}
        />
      )}
    </>
  )
}
