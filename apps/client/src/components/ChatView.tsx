import { ArrowDown, AtSign, Check, CheckCheck, Hash, LogOut, MoreHorizontal, Pencil, Search, UserPlus, Users, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { removeGroupMember, renameGroup } from '../lib/actions'
import { isDemoMode, loadHistory, loadOlder } from '../lib/connection'
import type { Channel, DmChannel, Message, PublicUser } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { markNewestDelivered, markRead, receiptStatus } from '../lib/receipts'
import type { ReceiptStatus } from '../lib/receipts'
import { typingIn, useStore } from '../lib/store'
import { staleFocus, useMembersShown, useUi } from '../lib/ui'
import { useShallow } from 'zustand/react/shallow'
import { UserAvatar } from './Avatar'
import { MessageItem, stampOf } from './MessageItem'
import { Composer } from './Composer'
import { ConfirmDialog, Floating, MenuItem, MenuPanel, anchorOf } from './Overlay'
import type { Anchor } from './Overlay'
import { CallButton } from './voice/CallButton'
import { DmCall } from './voice/VoiceStage'
import { dmTitle, GroupIcon } from './DmList'
import { MobileBack } from './MobileBack'
import { ActivityBell } from './QuickLists'
import { PinsButton } from './Pins'
import { useBookmarks } from '../lib/bookmarks'
import { reducedMotion } from '../lib/motion'
import { HAS_FILTERS, foldText, highlightRanges, matches, parseQuery } from '../lib/search'

const EMPTY: Message[] = []
const GROUP_GAP_MS = 7 * 60_000
const RENDER_STEP = 150

const dayLabel = (t: number) => new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })

// Sidebar row of the previously open chat, so switching can slide in from the right side.
let lastRow = -1
let lastDir = '15px'

export function ChatView({ channelId }: { channelId: string }) {
  const channel = useStore((s) => findChannel(s.spaces, channelId))
  const dm = useStore((s) => s.dms[channelId])
  const space = useStore((s) => (channel ? s.spaces.find((x) => x.id === channel.space_id) : undefined))
  const me = useStore((s) => s.me)
  const conn = useStore((s) => s.conn)
  const messages = useStore((s) => s.messages[channelId] ?? EMPTY)
  const loaded = useStore((s) => !!s.historyLoaded[channelId])
  const setActiveChannel = useStore((s) => s.setActiveChannel)
  const setReply = useUi((s) => s.setReply)
  const [editing, setEditing] = useState<string | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  // First unread message when the channel was opened: the "Neu" divider goes above it.
  const [firstUnread] = useState<string | null>(() => {
    const s = useStore.getState()
    const n = s.unread[channelId] ?? 0
    const list = s.messages[channelId] ?? []
    return n > 0 ? (list[Math.max(0, list.length - n)]?.id ?? null) : null
  })

  // Messages newer than this slide in; history and local copies don't.
  const [openedAt] = useState(() => Date.now())
  const [unreadBar, setUnreadBar] = useState(() => !!firstUnread)
  const unreadInfo = useMemo(() => {
    if (!firstUnread) return null
    const i = messages.findIndex((m) => m.id === firstUnread)
    return i < 0 ? null : { count: messages.length - i, since: messages[i].created_at }
  }, [firstUnread, messages])

  useEffect(() => {
    setActiveChannel(channelId)
    setEditing(null)
    const onFocus = () => useStore.getState().setActiveChannel(channelId)
    addEventListener('focus', onFocus)
    return () => {
      removeEventListener('focus', onFocus)
      if (useStore.getState().activeChannelId === channelId) useStore.getState().setActiveChannel(null)
    }
  }, [channelId, setActiveChannel])

  // (Re)load cached history on open and after every reconnect (READY resets historyLoaded).
  useEffect(() => {
    if (conn !== 'online' || isDemoMode()) return
    let stale = false
    setHistoryError(null)
    loadHistory(channelId).then(
      // DMs: whatever came in while this device was offline has arrived now.
      () => markNewestDelivered(channelId),
      (e) => !stale && setHistoryError(e instanceof Error ? e.message : 'Verlauf konnte nicht geladen werden.'),
    )
    return () => {
      stale = true
    }
  }, [channelId, conn])

  // ---------- scrolling ----------
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const [showJump, setShowJump] = useState(false)
  const [unseen, setUnseen] = useState(0)
  const lastCount = useRef(0)

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scroller.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' })
    atBottom.current = true
    setShowJump(false)
    setUnseen(0)
  }, [])

  useLayoutEffect(() => {
    lastCount.current = 0
    scrollToBottom()
  }, [channelId, scrollToBottom])

  const lastId = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    // Only messages after the previous last one count as new (older history gets prepended).
    const prevLast = lastId.current ? messages.findIndex((m) => m.id === lastId.current) : -1
    const added = prevLast < 0 ? messages.length - lastCount.current : messages.length - 1 - prevLast
    const lastMine = messages[messages.length - 1]?.author.id === me?.id
    if (atBottom.current || (added > 0 && lastMine)) scrollToBottom()
    else if (added > 0 && lastCount.current > 0) setUnseen((n) => n + added)
    lastCount.current = messages.length
    lastId.current = messages[messages.length - 1]?.id
  }, [messages, me?.id, scrollToBottom])

  // Keep pinned to the bottom when content grows (images, reactions, edits).
  useEffect(() => {
    const el = scroller.current?.firstElementChild
    if (!el) return
    const ro = new ResizeObserver(() => atBottom.current && scroller.current && (scroller.current.scrollTop = scroller.current.scrollHeight))
    ro.observe(el)
    return () => ro.disconnect()
  }, [channelId])

  // Only the newest messages are rendered; scrolling to the top reveals older (local) ones.
  const [limit, setLimit] = useState(RENDER_STEP)
  const start = Math.max(0, messages.length - limit)
  const grow = useRef<number | null>(null)
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && grow.current !== null) el.scrollTop += el.scrollHeight - grow.current
    grow.current = null
  }, [limit])

  // Once everything here is rendered, older messages come page by page from the server.
  const [older, setOlder] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle')
  const fetchOlder = useCallback(() => {
    if (older !== 'idle' || !loaded || conn !== 'online' || isDemoMode()) return
    setOlder('busy')
    loadOlder(channelId).then(
      (more) => {
        setOlder(more ? 'idle' : 'done')
        const el = scroller.current
        if (more && el && grow.current === null) {
          grow.current = el.scrollHeight
          setLimit((l) => l + RENDER_STEP)
        }
      },
      () => setOlder('failed'),
    )
  }, [older, loaded, conn, channelId])
  useEffect(() => {
    if (start === 0 && (scroller.current?.scrollTop ?? 0) < 300) fetchOlder()
  }, [start, fetchOlder])

  // ---------- read receipts (DMs) ----------
  // Read = the newest message from the others that is (partly) in view while the window is focused and visible.
  const isDm = !!dm
  const readCheck = useRef(0)
  const checkRead = useCallback(() => {
    if (!isDm || readCheck.current) return
    readCheck.current = requestAnimationFrame(() => {
      readCheck.current = 0
      const el = scroller.current
      if (!el || document.hidden || !document.hasFocus()) return
      const view = el.getBoundingClientRect()
      const s = useStore.getState()
      const list = s.messages[channelId] ?? []
      for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i]
        if (m.pending || m.failed || m.author.id === s.me?.id) continue
        const r = document.getElementById(`msg-${m.id}`)?.getBoundingClientRect()
        // Not rendered or above the view (also a hidden chat has an empty rect): nothing newer is in view.
        if (!r || r.bottom <= view.top) return
        if (r.top < view.bottom) return markRead(channelId, m.id)
      }
    })
  }, [isDm, channelId])
  useEffect(checkRead, [messages, checkRead])
  useEffect(() => {
    addEventListener('focus', checkRead)
    document.addEventListener('visibilitychange', checkRead)
    return () => {
      removeEventListener('focus', checkRead)
      document.removeEventListener('visibilitychange', checkRead)
      cancelAnimationFrame(readCheck.current)
      readCheck.current = 0
    }
  }, [checkRead])
  // My own messages in DMs carry ticks; the status is computed here so rows only re-render when theirs changes.
  const statuses = useStore(
    useShallow((s) => {
      const out: Record<string, ReceiptStatus> = {}
      if (!s.dms[channelId]) return out
      for (const m of (s.messages[channelId] ?? EMPTY).slice(start)) {
        const status = receiptStatus(s, m)
        if (status) out[m.id] = status
      }
      return out
    }),
  )

  const onScroll = () => {
    checkRead()
    const el = scroller.current
    if (!el) return
    if (el.scrollTop < 300 && start > 0 && grow.current === null) {
      grow.current = el.scrollHeight
      setLimit((l) => l + RENDER_STEP)
    } else if (el.scrollTop < 300 && start === 0) fetchOlder()
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    const bottom = distance < 60
    atBottom.current = bottom
    // The jump button only appears once the newest messages are clearly out of reach.
    setShowJump(distance >= 140)
    if (bottom) setUnseen(0)
  }

  // A resized window changes the distance to the end without a scroll event.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setShowJump(el.scrollHeight - el.scrollTop - el.clientHeight >= 140))
    ro.observe(el)
    return () => ro.disconnect()
  }, [channelId])

  const jumpTo = useCallback((id: string) => {
    const el = document.getElementById(`msg-${id}`)
    if (!el) {
      // Not rendered yet: widen the window, then try again once it is on screen.
      const list = useStore.getState().messages[channelId] ?? []
      const i = list.findIndex((m) => m.id === id)
      if (i < 0) return
      setLimit(list.length - i + 20)
      requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(`msg-${id}`) && jumpToRef.current(id)))
      return
    }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('lm-flash')
    setTimeout(() => el.classList.remove('lm-flash'), 1600)
  }, [channelId])

  const jumpToRef = useRef(jumpTo)
  jumpToRef.current = jumpTo

  // A hit in another channel: open that channel first, then scroll to the message once its chat is up.
  const jumpFromSearch = useCallback(
    (hitChannel: string, id: string) => {
      if (hitChannel === channelId || !channel) return jumpTo(id)
      const ui = useUi.getState()
      ui.setPendingJump({ channelId: hitChannel, messageId: id })
      ui.openSpace(channel.space_id, hitChannel)
    },
    [channelId, channel, jumpTo],
  )
  // Also while this channel is already open: a saved message or task from the lists jumps within it.
  const pending = useUi((s) => s.pendingJump)
  useEffect(() => {
    if (pending?.channelId !== channelId) return
    // Left again before the jump fired: a later visit to this channel shouldn't scroll to that old hit.
    if (Date.now() - (pending.at ?? 0) > 2000) return useUi.getState().setPendingJump(null)
    const t = setTimeout(() => {
      useUi.getState().setPendingJump(null)
      jumpToRef.current(pending.messageId)
    }, 200)
    return () => clearTimeout(t)
  }, [channelId, pending])

  const onReply = useCallback((id: string) => setReply(channelId, id), [channelId, setReply])
  const onEdit = useCallback((id: string | null) => setEditing(id), [])
  const editLast = useCallback(() => {
    // An active reply wins: ArrowUp must not yank the user into editing by accident.
    if (useUi.getState().replyTo[channelId]) return
    const own = [...messages].reverse().find((m) => m.author.id === me?.id && !m.pending)
    if (own) setEditing(own.id)
  }, [messages, me?.id, channelId])

  const canModerate = !!space && !!me && space.owner_id === me.id

  // Mentionable users: DM recipients or everyone known in the space context.
  const users = useStore((s) => s.users)
  const mentionable = useMemo<PublicUser[]>(() => {
    if (dm) return dm.recipients
    return Object.values(users)
  }, [dm, users])

  const feed = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const rows = [...document.querySelectorAll('.lm-chan')]
    const row = rows.findIndex((r) => r.hasAttribute('data-active'))
    // Effects run twice in dev; only a real switch changes the direction.
    if (row !== lastRow) {
      lastDir = row >= 0 && lastRow >= 0 && row < lastRow ? '-15px' : '15px'
      lastRow = row
    }
    feed.current?.style.setProperty('--lm-dir', lastDir)
  }, [])

  if (!channel && !dm) {
    return (
      <main className="grid min-w-0 flex-1 place-items-center bg-surface text-muted">
        <p>Dieser Kanal existiert nicht mehr.</p>
      </main>
    )
  }

  const title = channel ? `#${channel.name}` : dmTitle(dm!, me)
  const placeholder = channel ? `Nachricht an #${channel.name}` : dm!.kind === 'dm' ? `Nachricht an @${displayName(dm!.recipients[0] ?? { username: '?', display_name: null })}` : `Nachricht an ${title}`

  return (
    <main className="lm-main flex min-w-0 flex-1 flex-col bg-surface">
      {channel ? <ChannelHeader channel={channel} search={search} onSearch={setSearch} /> : <DmHeader dm={dm!} search={search} onSearch={setSearch} />}
      {dm && <DmCall channelId={dm.id} />}

      <div className="relative flex min-h-0 flex-1">
        {unreadBar && unreadInfo && (
          <div className="absolute inset-x-4 top-2 z-10 flex items-center overflow-hidden rounded-xl bg-accent text-sm font-semibold text-on-accent shadow-glow animate-in">
            <button onClick={() => (jumpTo(firstUnread!), setUnreadBar(false))} className="min-w-0 flex-1 truncate px-4 py-1.5 text-left hover:bg-black/10">
              {unreadInfo.count} neue {unreadInfo.count === 1 ? 'Nachricht' : 'Nachrichten'} seit {stampOf(unreadInfo.since).replace(/^(Heute|Gestern) um/, (_, d: string) => d.toLowerCase() + ' um')}
            </button>
            <button onClick={() => setUnreadBar(false)} className="flex shrink-0 items-center gap-1.5 border-l border-black/15 px-3 py-1.5 hover:bg-black/10">
              Als gelesen markieren <CheckCheck size={15} />
            </button>
          </div>
        )}
        <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div ref={feed} className="lm-feed flex min-h-full flex-col justify-end px-4 pt-6 pb-4">
            {start > 0 || older === 'busy' ? (
              <div className="py-4 text-center text-xs text-faint">Ältere Nachrichten werden geladen …</div>
            ) : older === 'failed' ? (
              <button type="button" onClick={() => setOlder('idle')} className="py-4 text-center text-xs text-faint hover:text-fg">
                Ältere Nachrichten konnten nicht geladen werden – nochmal versuchen
              </button>
            ) : channel ? (
              <ChannelWelcome channel={channel} />
            ) : (
              <DmWelcome dm={dm!} />
            )}
            {!loaded && conn === 'online' && !isDemoMode() && !historyError && messages.length === 0 && <Skeleton />}
            {historyError && <div className="my-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{historyError}</div>}
            {messages.slice(start).map((m, j) => {
              const i = start + j
              const prev = messages[i - 1]
              const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()
              const grouped =
                !!prev && !newDay && !m.reply_to && prev.author.id === m.author.id && m.created_at - prev.created_at < GROUP_GAP_MS
              return (
                <div key={m.id} className={m.created_at > openedAt ? 'lm-arrive animate-in' : undefined}>
                  {m.id === firstUnread && (
                    <div className="relative mt-4 -mb-2 flex items-center" aria-label="Neue Nachrichten">
                      <div className="h-px flex-1 bg-danger/70" />
                      <span className="rounded-sm bg-danger px-1.5 text-[10px] leading-4 font-bold tracking-wide text-white uppercase">Neu</span>
                    </div>
                  )}
                  {newDay && (
                    <div className="mt-6 mb-2 flex items-center gap-3 text-[11px] font-semibold text-faint">
                      <div className="h-px flex-1 bg-line" />
                      {dayLabel(m.created_at)}
                      <div className="h-px flex-1 bg-line" />
                    </div>
                  )}
                  <MessageItem
                    message={m}
                    grouped={grouped}
                    me={me}
                    canModerate={canModerate}
                    editing={editing === m.id}
                    onEdit={onEdit}
                    onReply={onReply}
                    onJump={jumpTo}
                    status={statuses[m.id]}
                  />
                </div>
              )
            })}
          </div>
        </div>

        {search.trim() && (
          <SearchResults channelId={channelId} query={search} onJump={jumpFromSearch} onQuery={setSearch} onClose={() => setSearch('')} />
        )}

        {(showJump || unseen > 0) && (
          <button
            onClick={() => scrollToBottom(true)}
            className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full whitespace-nowrap bg-accent px-4 py-1.5 text-sm font-semibold text-on-accent shadow-glow animate-in hover:bg-accent-hover"
          >
            {unseen > 0 ? `${unseen} neue ${unseen === 1 ? 'Nachricht' : 'Nachrichten'}` : 'Zu den neuesten Nachrichten'}
            <ArrowDown size={15} />
          </button>
        )}
      </div>

      <Composer channelId={channelId} placeholder={placeholder} mentionable={mentionable} onEditLast={editLast} />
      <TypingLine channelId={channelId} />
    </main>
  )
}

export function findChannel(spaces: { categories: { channels: Channel[] }[] }[], id: string): Channel | undefined {
  for (const s of spaces) for (const c of s.categories) for (const ch of c.channels) if (ch.id === id) return ch
  return undefined
}

function Skeleton() {
  return (
    <div className="space-y-5 py-4" aria-hidden>
      {[0.7, 0.45, 0.85].map((w, i) => (
        <div key={i} className="flex gap-4 opacity-60">
          <div className="h-10 w-10 animate-pulse rounded-full bg-surface-2" />
          <div className="flex-1 space-y-2 pt-1">
            <div className="h-3 w-32 animate-pulse rounded bg-surface-2" />
            <div className="h-3 animate-pulse rounded bg-surface-2" style={{ width: `${w * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

function TypingLine({ channelId }: { channelId: string }) {
  const raw = useStore((s) => s.typing[channelId])
  const [, tick] = useState(0)
  const typers = useStore(useShallow((s) => typingIn(s, channelId)))
  useEffect(() => {
    if (!raw) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [raw])
  const names = typers.map((u) => displayName(u))
  return (
    <div className="h-6 truncate px-5 pt-0.5 text-xs text-muted">
      {names.length > 0 && (
        <span className="inline-flex items-center gap-1.5 animate-in">
          <span className="inline-flex gap-0.5">
            {[0, 1, 2].map((i) => (
              <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${i * 0.15}s` }} />
            ))}
          </span>
          {names.length > 3 ? (
            <span>Mehrere Leute schreiben gerade…</span>
          ) : (
            <span>
              <strong className="text-fg">{names.join(', ')}</strong> {names.length === 1 ? 'schreibt' : 'schreiben'} gerade…
            </span>
          )}
        </span>
      )}
    </div>
  )
}

function HeaderButton({ title, onClick, active, className = '', children }: { title: string; onClick?: (el: HTMLElement) => void; active?: boolean; className?: string; children: React.ReactNode }) {
  return (
    <button
      title={title}
      onClick={(e) => onClick?.(e.currentTarget)}
      className={`lm-head-btn rounded-lg p-1.5 transition-colors hover:bg-surface-2 hover:text-fg ${active ? 'text-fg' : 'text-muted'} ${className}`}
    >
      {children}
    </button>
  )
}

/** Header search over the messages stored on this device (Ctrl+F). */
function SearchField({ channelId, value, onChange }: { channelId: string; value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        ref.current?.focus()
        ref.current?.select()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  // "Hier suchen" in a channel menu: fill in the channel filter and put the cursor behind it.
  const request = useUi((s) => s.focusRequest)
  useEffect(() => {
    if (request?.kind !== 'search' || request.channelId !== channelId) return
    useUi.getState().requestFocus(null)
    if (staleFocus(request)) return
    onChange(request.text ?? '')
    // After the frame: a freshly opened chat focuses its composer in this same commit.
    requestAnimationFrame(() => ref.current?.focus())
  }, [request, channelId])
  return (
    <div className="lm-search group/search relative ml-2 hidden md:block">
      <Search size={15} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
      <input
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && (onChange(''), e.currentTarget.blur())}
        placeholder="Suchen"
        className="h-8 w-40 rounded-lg border border-line bg-app/50 pr-14 pl-8 text-sm text-fg outline-none transition-[width,border-color,box-shadow] placeholder:text-faint focus:w-60 focus:border-accent/60 focus:shadow-glow"
      />
      {value ? (
        <button onClick={() => onChange('')} className="absolute top-1/2 right-2 -translate-y-1/2 text-faint hover:text-fg" title="Suche leeren">
          <X size={15} />
        </button>
      ) : (
        <span className="lm-kbd pointer-events-none absolute top-1/2 right-2 -translate-y-1/2">Strg F</span>
      )}
    </div>
  )
}

/** Local search over the messages on this device: free words plus von:, hat:… and #channel (see lib/search.ts). */
function SearchResults({
  channelId,
  query,
  onJump,
  onQuery,
  onClose,
}: {
  channelId: string
  query: string
  onJump: (channelId: string, messageId: string) => void
  onQuery: (q: string) => void
  onClose: () => void
}) {
  const all = useStore((s) => s.messages)
  const space = useStore((s) => {
    const ch = findChannel(s.spaces, channelId)
    return ch ? s.spaces.find((x) => x.id === ch.space_id) : undefined
  })
  const q = useMemo(() => parseQuery(query, !!space), [query, space])
  const channelNames = useMemo(() => new Map((space?.categories ?? []).flatMap((c) => c.channels).map((c) => [c.id, c.name])), [space])
  // hat:stern reads the saved messages: a change there has to refresh the hits.
  const bookmarks = useBookmarks((s) => s.items)
  const results = useMemo(() => {
    if (!q.words.length && !q.from && !q.has.length && !q.channel) return []
    // Without #channel the search stays in the open channel; with it, in the named one(s) of this space.
    let ids = [channelId]
    if (q.channel) {
      const named = [...channelNames].map(([id, name]) => ({ id, name: foldText(name) }))
      const exact = named.filter((c) => c.name === q.channel)
      ids = (exact.length ? exact : named.filter((c) => c.name.startsWith(q.channel!))).map((c) => c.id)
    }
    return ids
      .flatMap((id) => all[id] ?? EMPTY)
      .filter((m) => matches(m, q) && (!q.has.includes('stern') || Object.hasOwn(bookmarks, m.id)))
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, 100)
  }, [all, q, channelId, channelNames, bookmarks])
  const toggle = (token: string) => {
    const tokens = query.split(/\s+/).filter(Boolean)
    const has = tokens.some((t) => foldText(t) === token)
    onQuery(has ? tokens.filter((t) => foldText(t) !== token).join(' ') : `${tokens.join(' ')} ${token} `.trimStart())
  }
  return (
    <aside className="glass flex w-[340px] shrink-0 flex-col border-l border-line bg-sidebar animate-in">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-4">
        <span role="status" className="text-sm font-semibold">
          {results.length} {results.length === 1 ? 'Ergebnis' : 'Ergebnisse'}
        </span>
        <button onClick={onClose} className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg" title="Schließen">
          <X size={16} />
        </button>
      </div>
      {/* Filter chips add to the query; mousedown must not pull focus out of the search field. */}
      <div className="flex shrink-0 flex-wrap gap-1.5 border-b border-line px-3 py-2">
        {HAS_FILTERS.map((f) => {
          const token = `hat:${f}`
          const on = q.has.includes(f)
          return (
            <button
              key={f}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => toggle(token)}
              aria-pressed={on}
              className={`rounded-full border px-2 py-0.5 text-xs transition-colors ${on ? 'border-accent/60 bg-accent-soft text-fg' : 'border-line text-muted hover:text-fg'}`}
            >
              {token}
            </button>
          )
        })}
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {results.length === 0 && (
          <p className="px-2 py-8 text-center text-sm text-muted">
            Nichts gefunden. Gesucht wird in den Nachrichten auf deinem Gerät. Tipp: <span className="lm-kbd">von:name</span>{' '}
            {space && <span className="lm-kbd">#kanal</span>}
          </p>
        )}
        {results.map((m) => (
          <button key={m.id} onClick={() => onJump(m.channel_id, m.id)} className="lm-card block w-full rounded-xl p-2.5 text-left">
            <div className="flex items-center gap-2">
              <UserAvatar user={m.author} size={20} />
              <span className="truncate text-sm font-semibold" style={m.author.accent_color ? { color: m.author.accent_color } : undefined}>
                {displayName(m.author)}
              </span>
              {m.channel_id !== channelId && <span className="shrink-0 text-xs text-faint">#{channelNames.get(m.channel_id)}</span>}
              <span className="ml-auto shrink-0 text-[11px] text-faint">{stampOf(m.created_at)}</span>
            </div>
            <p className="mt-1 line-clamp-3 text-sm break-words text-fg/90">
              <Highlight text={m.content} words={q.words} />
            </p>
          </button>
        ))}
      </div>
    </aside>
  )
}

function Highlight({ text, words }: { text: string; words: string[] }) {
  const parts: React.ReactNode[] = []
  let at = 0
  for (const [a, b] of highlightRanges(text, words)) {
    // The two s of an ß can both match: the second range lies inside the first.
    if (a < at) continue
    parts.push(text.slice(at, a))
    parts.push(
      <mark key={a} className="rounded-sm bg-accent-soft px-0.5 text-fg">
        {text.slice(a, b)}
      </mark>,
    )
    at = b
  }
  parts.push(text.slice(at))
  return <>{parts}</>
}

interface SearchProps {
  search: string
  onSearch: (v: string) => void
}

function ChannelHeader({ channel, search, onSearch }: { channel: Channel } & SearchProps) {
  const showMembers = useMembersShown()
  const toggle = useUi((s) => s.toggleMembers)
  return (
    <header className="lm-head glass flex h-12 shrink-0 items-center gap-3 border-b border-line px-4 shadow-sm">
      <MobileBack />
      <Hash size={22} className="shrink-0 text-faint" />
      <h1 className="shrink-0 font-display font-semibold">{channel.name}</h1>
      {channel.topic && (
        <>
          <div className="lm-head-div h-6 w-px shrink-0 bg-line" />
          <p className="lm-topic truncate text-sm text-muted" title={channel.topic}>
            {channel.topic}
          </p>
        </>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <HeaderButton title={showMembers ? 'Mitgliederliste ausblenden' : 'Mitgliederliste anzeigen'} onClick={toggle} active={showMembers} className="lm-side-toggle">
          <Users size={20} />
        </HeaderButton>
        <PinsButton channelId={channel.id} />
        <SearchField channelId={channel.id} value={search} onChange={onSearch} />
        <ActivityBell />
      </div>
    </header>
  )
}

function DmHeader({ dm, search, onSearch }: { dm: DmChannel } & SearchProps) {
  const me = useStore((s) => s.me)
  const showMembers = useMembersShown()
  const toggle = useUi((s) => s.toggleMembers)
  const openPopout = useUi((s) => s.openPopout)
  const presence = useStore((s) => (dm.kind === 'dm' && dm.recipients[0] ? s.presences[dm.recipients[0].id] : undefined))
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState('')
  const [menu, setMenu] = useState<Anchor | null>(null)
  const [leave, setLeave] = useState(false)
  const other = dm.kind === 'dm' ? dm.recipients[0] : undefined
  const title = dmTitle(dm, me)

  const saveName = async () => {
    setRenaming(false)
    if (name.trim() !== (dm.name ?? '')) await renameGroup(dm.id, name.trim()).catch(() => {})
  }

  return (
    <header className="lm-head glass flex h-12 shrink-0 items-center gap-3 border-b border-line px-4 shadow-sm">
      <MobileBack />
      {other ? (
        <button onClick={(e) => openPopout(other.id, e.currentTarget, 'bottom')} className="flex min-w-0 items-center gap-2.5">
          <UserAvatar user={other} size={28} showStatus ring="border-app" />
          <h1 className="truncate font-display font-semibold hover:underline">{displayName(other)}</h1>
        </button>
      ) : (
        <>
          <GroupIcon dm={dm} size={28} />
          {renaming ? (
            <input
              autoFocus
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => void saveName()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveName()
                if (e.key === 'Escape') setRenaming(false)
              }}
              placeholder="Gruppenname"
              className="w-56 rounded-md bg-surface-2 px-2 py-1 font-display font-semibold outline-none ring-2 ring-accent/50"
            />
          ) : (
            <button
              onClick={() => {
                setName(dm.name ?? '')
                setRenaming(true)
              }}
              title="Gruppe umbenennen"
              className="group/name flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-surface-2"
            >
              <h1 className="truncate font-display font-semibold">{title}</h1>
              <Pencil size={13} className="shrink-0 text-faint opacity-0 group-hover/name:opacity-100" />
            </button>
          )}
        </>
      )}
      {other && presence?.custom_status && <p className="hidden truncate text-sm text-muted md:block">{presence.custom_status}</p>}
      {other && !presence?.custom_status && (
        <span className="hidden text-xs text-faint md:block">@{other.username}</span>
      )}

      <div className="ml-auto flex shrink-0 items-center gap-1 text-muted">
        <CallButton channelId={dm.id} />
        {dm.kind === 'group_dm' && (
          <>
            <HeaderButton title="Freunde hinzufügen" onClick={() => useUi.getState().setGroupDialog({ mode: 'add', dmId: dm.id })}>
              <UserPlus size={20} />
            </HeaderButton>
            <HeaderButton title={showMembers ? 'Mitgliederliste ausblenden' : 'Mitgliederliste anzeigen'} onClick={toggle} active={showMembers} className="lm-side-toggle">
              <Users size={20} />
            </HeaderButton>
            <HeaderButton title="Mehr" onClick={(el) => setMenu(anchorOf(el))}>
              <MoreHorizontal size={20} />
            </HeaderButton>
          </>
        )}
        {dm.kind === 'dm' && (
          <HeaderButton title={showMembers ? 'Profil ausblenden' : 'Profil anzeigen'} onClick={toggle} active={showMembers} className="lm-side-toggle">
            <AtSign size={20} />
          </HeaderButton>
        )}
        <PinsButton channelId={dm.id} />
        <SearchField channelId={dm.id} value={search} onChange={onSearch} />
        <ActivityBell />
      </div>

      {menu && (
        <Floating anchor={menu} side="bottom" align="end" onClose={() => setMenu(null)}>
          <MenuPanel>
            <MenuItem
              icon={<Pencil size={15} />}
              label="Gruppe umbenennen"
              onClick={() => {
                setMenu(null)
                setName(dm.name ?? '')
                setRenaming(true)
              }}
            />
            <MenuItem icon={<UserPlus size={15} />} label="Mitglieder hinzufügen" onClick={() => (setMenu(null), useUi.getState().setGroupDialog({ mode: 'add', dmId: dm.id }))} />
            <div className="my-1 h-px bg-line" />
            <MenuItem icon={<LogOut size={15} />} label="Gruppe verlassen" danger onClick={() => (setMenu(null), setLeave(true))} />
          </MenuPanel>
        </Floating>
      )}
      {leave && me && (
        <ConfirmDialog
          title={`„${title}“ verlassen`}
          confirmLabel="Gruppe verlassen"
          onConfirm={async () => {
            await removeGroupMember(dm.id, me.id)
            useUi.getState().openHome(null)
          }}
          onClose={() => setLeave(false)}
        >
          Willst du die Gruppe wirklich verlassen? Du kannst nur wieder beitreten, wenn dich jemand erneut hinzufügt.
        </ConfirmDialog>
      )}
    </header>
  )
}

function ChannelWelcome({ channel }: { channel: Channel }) {
  const count = useStore((s) => s.messages[channel.id]?.length ?? 0)
  return (
    <div className="lm-hero relative mb-6 overflow-hidden rounded-2xl p-6 animate-in">
      <div className="flex items-start gap-5">
        <div className="min-w-0 flex-1">
          <div className="mb-3 flex flex-wrap gap-1.5">
            <Chip tone="accent">Textkanal</Chip>
            <Chip tone="success">
              <span className="h-1.5 w-1.5 rounded-full bg-success" /> 7 Tage auf dem Server
            </Chip>
            {count > 0 && <Chip>{count} {count === 1 ? 'Nachricht' : 'Nachrichten'}</Chip>}
          </div>
          <h2 className="font-display text-3xl leading-tight font-bold">Willkommen in #{channel.name}!</h2>
          <p className="mt-1.5 max-w-xl text-muted">
            {channel.topic ? `${channel.topic}. ` : ''}Das ist der Anfang von #{channel.name}. Ältere Nachrichten liegen nur noch auf deinem Gerät.
          </p>
        </div>
        <div className="hidden h-24 w-24 shrink-0 place-items-center rounded-2xl border border-accent/30 bg-accent-soft text-accent shadow-glow sm:grid">
          <Hash size={48} strokeWidth={2.5} />
        </div>
      </div>
    </div>
  )
}

export function Chip({ children, tone }: { children: React.ReactNode; tone?: 'accent' | 'success' | 'warning' }) {
  const cls =
    tone === 'accent'
      ? 'border-accent/30 bg-accent-soft text-accent'
      : tone === 'success'
        ? 'border-success/25 bg-success/10 text-success'
        : tone === 'warning'
          ? 'border-warning/25 bg-warning/10 text-warning'
          : 'border-line bg-surface-2 text-muted'
  return <span className={`inline-flex h-[22px] items-center gap-1.5 rounded-md border px-2 text-[11px] font-semibold ${cls}`}>{children}</span>
}

function DmWelcome({ dm }: { dm: DmChannel }) {
  const me = useStore((s) => s.me)
  const other = dm.kind === 'dm' ? dm.recipients[0] : undefined
  return (
    <div className="lm-hero mb-6 rounded-2xl p-6 animate-in">
      {other ? <UserAvatar user={other} size={80} /> : <GroupIcon dm={dm} size={80} />}
      <h2 className="mt-3 font-display text-3xl font-bold">{dmTitle(dm, me)}</h2>
      {other && <div className="text-lg text-muted">@{other.username}</div>}
      <p className="mt-2 text-muted">
        {other ? (
          <>
            Das ist der Anfang deines Direktnachrichtenverlaufs mit <strong className="text-fg">{displayName(other)}</strong>.
          </>
        ) : (
          <>
            Willkommen am Anfang der Gruppe <strong className="text-fg">{dmTitle(dm, me)}</strong>.
          </>
        )}
      </p>
      {other && <ProfileHint userId={other.id} />}
    </div>
  )
}

function ProfileHint({ userId }: { userId: string }) {
  const friend = useStore((s) => s.friends[userId])
  if (friend?.kind === 'friend')
    return (
      <p className="mt-2 inline-flex items-center gap-1.5 text-sm text-success">
        <Check size={15} /> Ihr seid befreundet
      </p>
    )
  return null
}
