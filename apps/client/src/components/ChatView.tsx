import { ArrowDown, ArrowUpDown, Ban, EyeOff, AtSign, Check, CheckCheck, ChevronLeft, Hash, History, LogOut, MessagesSquare, MoreHorizontal, PanelRight, Pencil, PictureInPicture2, Search, Trash2, UserPlus, Users, X } from 'lucide-react'
import { nameColorVars } from '../lib/cosmetics'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { load, save } from '../lib/storage'
import { removeGroupMember, renameGroup } from '../lib/actions'
import { isDemoMode, loadHistory, loadOlder } from '../lib/connection'
import { toast } from '../lib/toast'
import type { Channel, DmChannel, Message, PublicUser, Thread } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { markNewestDelivered, markRead, receiptStatus } from '../lib/receipts'
import type { ReceiptStatus } from '../lib/receipts'
import { typingIn, useStore } from '../lib/store'
import { useIgnored } from '../lib/ignored'
import { staleFocus, useMembersShown, useUi } from '../lib/ui'
import { useShallow } from 'zustand/react/shallow'
import { UserAvatar } from './Avatar'
import { MessageItem, stampOf } from './MessageItem'
import { Composer } from './Composer'
import { ConfirmDialog, Floating, MenuItem, MenuPanel, Portal, anchorOf, hasOpenLayer } from './Overlay'
import type { Anchor } from './Overlay'
import { CallButton } from './voice/CallButton'
import { DmCall } from './voice/VoiceStage'
import { dockChat, panelKey, popChat } from '../lib/dock'
import { dockable, openInMain, useButtonDock } from './dockParts'
import { dmTitle, GroupIcon } from './DmList'
import { MobileBack } from './MobileBack'
import { ActivityBell, MentionsButton } from './QuickLists'
import { MediaButton } from './MediaList'
import { PinsButton } from './Pins'
import { ThreadsButton } from './ThreadList'
import { useBookmarks } from '../lib/bookmarks'
import { reducedMotion } from '../lib/motion'
import { EASE, motionOk, play, springFrames, stagger } from '../lib/anim'
import { animating, arrive, awaitsLanding, collapseRow, dropFlights, glowTarget, landSend, nowFrame, rememberSlot, trackFlights, usePresence } from './chatFx'
import './chatfx.css'
import { useChannelSpaceId, useMemberNamer } from '../lib/nicknames'
import { HAS_FILTERS, foldText, hasFilterOf, highlightRanges, matches, parseQuery } from '../lib/search'
import { canManageThread, closeThread, ensureRoot, openThreadDialog, useThreadRoots } from '../lib/threads'
import { isMobile, useIsMobile } from '../lib/mobile'
import { plainText } from '../lib/customEmoji'

const EMPTY: Message[] = []
const GROUP_GAP_MS = 7 * 60_000
const RENDER_STEP = 150

/**
 * Rows keep their identity from the pending copy to the confirmed message (same nonce), also when a
 * later update (edit, reaction) arrives without the nonce: otherwise the row would remount mid-effect.
 */
const nonceKeys = new Map<string, string>()
const keyOf = (m: Message) => {
  if (!m.nonce) return nonceKeys.get(m.id) ?? m.id
  if (m.id !== m.nonce) nonceKeys.set(m.id, m.nonce)
  return m.nonce
}
const isGrouped = (prev: Message | undefined, m: Message) =>
  !!prev && new Date(prev.created_at).toDateString() === new Date(m.created_at).toDateString() && !m.reply_to && prev.author.id === m.author.id && m.created_at - prev.created_at < GROUP_GAP_MS

/** A deleted row that stays for its exit animation, re-inserted after the row it followed. */
interface Gone {
  key: string
  m: Message
  grouped: boolean
  after: string | null
}

const dayLabel = (t: number) => new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' })

// Sidebar row of the previously open chat, so switching can slide in from the right side.
let lastRow = -1
let lastDir = '15px'
// Title of the chat that was open before, for the header morph (B1).
let lastTitle: { text: string; rect: DOMRect } | null = null
let titleGhost: HTMLElement | null = null

/**
 * A channel, DM or (`thread`) a thread's messages with its composer. In thread mode the view lives in the
 * side panel next to its parent channel: it marks itself as the active thread (not the active channel),
 * has its own header and skips the channel switch effects.
 */
export function ChatView({
  channelId,
  thread: inThread = false,
  docked = false,
  folded = false,
}: {
  channelId: string
  thread?: boolean
  /** In a dock zone: its panel has the title bar. */
  docked?: boolean
  /** Docked or floating but folded to its title bar: not shown, so new messages count as unread. */
  folded?: boolean
}) {
  const channel = useStore((s) => (inThread ? undefined : findChannel(s.spaces, channelId)))
  const thread = useStore((s) => (inThread ? s.threads[channelId] : undefined))
  const parent = useStore((s) => (thread ? findChannel(s.spaces, thread.parent_id) : undefined))
  const dm = useStore((s) => (inThread ? undefined : s.dms[channelId]))
  const home = channel ?? parent
  const space = useStore((s) => (home ? s.spaces.find((x) => x.id === home.space_id) : undefined))
  const me = useStore((s) => s.me)
  const conn = useStore((s) => s.conn)
  const messages = useStore((s) => s.messages[channelId] ?? EMPTY)
  const loaded = useStore((s) => !!s.historyLoaded[channelId])
  const setReply = useUi((s) => s.setReply)
  const [editing, setEditing] = useState<string | null>(null)
  // Messages of blocked (and ignored, lib/ignored) people collapse into one bar per run, as in Discord; a click shows that run.
  const blocked = useStore(useShallow((s) => Object.values(s.friends).filter((f) => f.kind === 'blocked').map((f) => f.user.id)))
  const ignored = useIgnored((s) => s.ids)
  const blockedIds = useMemo(() => [...blocked, ...ignored], [blocked, ignored])
  const [shownBlocked, setShownBlocked] = useState<Set<string>>(() => new Set())
  const blockRuns = useMemo(() => {
    const runs = new Map<string, { start: string; count: number; blocked: boolean }>()
    if (!blockedIds.length) return runs
    let run: { start: string; count: number; blocked: boolean } | null = null
    let day = ''
    for (const m of messages) {
      // A new day starts a new run, so no date line stands alone between hidden messages.
      const d = new Date(m.created_at).toDateString()
      if (d !== day) {
        day = d
        run = null
      }
      if (!blockedIds.includes(m.author.id)) {
        run = null
        continue
      }
      if (!run) run = { start: keyOf(m), count: 0, blocked: false }
      run.count++
      // A run with anyone blocked in it reads "blockiert"; only ignored people, "ignoriert".
      if (blocked.includes(m.author.id)) run.blocked = true
      runs.set(keyOf(m), run)
    }
    return runs
  }, [messages, blockedIds, blocked])
  const blockRunsRef = useRef(blockRuns)
  blockRunsRef.current = blockRuns
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  // First unread message when the channel was opened: the "Neu" divider goes above it.
  const [firstUnread, setFirstUnread] = useState<string | null>(() => {
    const s = useStore.getState()
    let n = s.unread[channelId] ?? 0
    if (n <= 0) return null
    // The count leaves out my own messages (sent from another device, say) and blocked or ignored people's (store.ts): walk back over the rest.
    const list = s.messages[channelId] ?? []
    const quiet = new Set(useIgnored.getState().ids)
    const counts = (m: Message) => m.author.id !== s.me?.id && s.friends[m.author.id]?.kind !== 'blocked' && !quiet.has(m.author.id)
    for (let i = list.length - 1; i >= 0; i--) if (counts(list[i]) && --n === 0) return list[i].id
    return list[0]?.id ?? null
  })

  const [unreadBar, setUnreadBar] = useState(() => !!firstUnread)
  // "Ab hier ungelesen" from the message menu: the divider moves to that message.
  useEffect(() => {
    const on = (e: Event) => {
      const { channelId: c, messageId } = (e as CustomEvent<{ channelId: string; messageId: string }>).detail
      if (c !== channelId) return
      setFirstUnread(messageId)
      setUnreadBar(true)
    }
    addEventListener('lm-unread-from', on)
    // Esc / Shift+Esc (lib/navKeys.ts): read, so the "neue Nachrichten" bar and divider go.
    const read = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== channelId) return
      setFirstUnread(null)
      setUnreadBar(false)
    }
    addEventListener('lm-mark-read', read)
    return () => {
      removeEventListener('lm-unread-from', on)
      removeEventListener('lm-mark-read', read)
    }
  }, [channelId])
  const unreadInfo = useMemo(() => {
    if (!firstUnread) return null
    const i = messages.findIndex((m) => m.id === firstUnread)
    // Counted like the badge (store.ts): not my own, not from blocked or ignored people.
    return i < 0 ? null : { count: messages.slice(i).filter((m) => m.author.id !== me?.id && !blocked.includes(m.author.id) && !ignored.includes(m.author.id)).length || 1, since: messages[i].created_at }
  }, [firstUnread, messages, me?.id, blocked, ignored])

  // A docked or floating copy only counts as shown (lib/store shownChats); the main view stays the active channel.
  useEffect(() => {
    if (!docked || folded) return
    useStore.getState().showChat(channelId, true)
    return () => useStore.getState().showChat(channelId, false)
  }, [docked, folded, channelId])
  useEffect(() => {
    if (docked) return
    const activate = () => (inThread ? useStore.getState().setActiveThread(channelId) : useStore.getState().setActiveChannel(channelId))
    activate()
    setEditing(null)
    addEventListener('focus', activate)
    return () => {
      removeEventListener('focus', activate)
      const s = useStore.getState()
      if (inThread) {
        if (s.activeThreadId === channelId) s.setActiveThread(null)
      } else if (s.activeChannelId === channelId) s.setActiveChannel(null)
    }
  }, [channelId, inThread, docked])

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
  /** The document this chat is shown in (a chat pulled out into its own window has its own, lib/osWindows). */
  const docOf = () => scroller.current?.ownerDocument ?? document
  const atBottom = useRef(true)
  const [showJump, setShowJump] = useState(false)
  const [unseen, setUnseen] = useState(0)
  const lastCount = useRef(0)

  // A click on the jump button scrolls smoothly; until it arrives the button stays away.
  const jumping = useRef(false)
  const scrollToBottom = useCallback((smooth = false) => {
    const el = scroller.current
    if (!el) return
    jumping.current = smooth && !reducedMotion()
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
  const entered = useRef(false)
  const wasLoaded = useRef(loaded)
  useLayoutEffect(() => {
    // The gateway history just arrived: rows it appends (sent while this device was offline) aren't live news.
    const justLoaded = loaded && !wasLoaded.current
    wasLoaded.current = loaded
    // Only messages after the previous last one count as new (older history gets prepended).
    const prevLast = lastId.current ? messages.findIndex((m) => keyOf(m) === lastId.current) : -1
    const added = prevLast < 0 ? messages.length - lastCount.current : messages.length - 1 - prevLast
    const lastMine = messages[messages.length - 1]?.author.id === me?.id
    const wasBottom = atBottom.current
    const first = lastCount.current === 0
    if (atBottom.current || (added > 0 && lastMine)) scrollToBottom()
    else if (added > 0 && !first) {
      // Only others' messages are news (my own from another device can come in the same batch).
      const news = messages.slice(-added).filter((m) => m.author.id !== me?.id).length
      if (news) setUnseen((n) => n + news)
    }
    lastCount.current = messages.length
    lastId.current = messages.length ? keyOf(messages[messages.length - 1]) : undefined
    // After the scroll, so every measurement below sees the final place of the rows.
    if (!messages.length) return
    if (!entered.current) {
      entered.current = true
      // The very first message of an empty chat is my own send: it flies in instead.
      const only = messages[messages.length - 1]
      if (!awaitsLanding(only.nonce) || !landSend(only.nonce!, docOf().getElementById(`msg-${only.id}`))) enterRows()
      return
    }
    // B2/B3: only a few rows appended at the end are news (a resync after reconnect is not).
    if (added <= 0 || added > 4) return
    for (let i = messages.length - added; i < messages.length; i++) {
      const m = messages[i]
      const row = docOf().getElementById(`msg-${m.id}`)
      if (m.author.id === me?.id && m.nonce && landSend(m.nonce, row)) continue
      // Scrolled far up: it's counted in the jump button instead.
      if (!justLoaded && (wasBottom || m.author.id === me?.id)) arrive(row?.parentElement ?? null, isGrouped(messages[i - 1], m))
    }
    trackFlights()
  }, [messages, loaded, me?.id, scrollToBottom])
  // Ghosts still in the air when this chat closes fade out where they are.
  useEffect(() => () => dropFlights(channelId), [channelId])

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

  // ---------- B4: deleted rows leave with an animation ----------
  // Derived while rendering (not in an effect): the store already dropped the message, the row must not blink.
  const [seen, setSeen] = useState(messages)
  const [gone, setGone] = useState<Gone[]>([])
  if (seen !== messages) {
    setSeen(messages)
    const removed = removedRows(seen, messages, limit)
    // A row that comes back (resync) must not show twice.
    const back = gone.length ? new Set(messages.map(keyOf)) : null
    if (removed.length || back?.size) setGone((list) => [...list.filter((g) => !back?.has(g.key) && !removed.some((r) => r.key === g.key)), ...removed])
  }
  const dropGone = useCallback((key: string) => setGone((list) => list.filter((g) => g.key !== key)), [])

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
      if (!el || el.ownerDocument.hidden || !el.ownerDocument.hasFocus()) return
      const view = el.getBoundingClientRect()
      const s = useStore.getState()
      const list = s.messages[channelId] ?? []
      for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i]
        if (m.pending || m.failed || m.author.id === s.me?.id) continue
        const r = docOf().getElementById(`msg-${m.id}`)?.getBoundingClientRect()
        // Not rendered or above the view (also a hidden chat has an empty rect): nothing newer is in view.
        if (!r || r.bottom <= view.top) return
        if (r.top < view.bottom) return markRead(channelId, m.id)
      }
    })
  }, [isDm, channelId])
  useEffect(checkRead, [messages, checkRead])
  useEffect(() => {
    const doc = docOf()
    const win = doc.defaultView ?? window
    win.addEventListener('focus', checkRead)
    doc.addEventListener('visibilitychange', checkRead)
    return () => {
      win.removeEventListener('focus', checkRead)
      doc.removeEventListener('visibilitychange', checkRead)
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
    trackFlights()
    const el = scroller.current
    if (!el) return
    if (el.scrollTop < 300 && start > 0 && grow.current === null) {
      grow.current = el.scrollHeight
      setLimit((l) => l + RENDER_STEP)
    } else if (el.scrollTop < 300 && start === 0) fetchOlder()
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    const bottom = distance < 60
    atBottom.current = bottom
    // The jump button only appears once the newest messages are clearly out of reach (not while it scrolls there).
    if (bottom) jumping.current = false
    setShowJump(!jumping.current && distance >= 140)
    if (bottom) setUnseen(0)
  }

  // A resized window changes the distance to the end without a scroll event.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setShowJump(!jumping.current && el.scrollHeight - el.scrollTop - el.clientHeight >= 140))
    ro.observe(el)
    return () => ro.disconnect()
  }, [channelId])

  const jumpTo = useCallback((id: string) => {
    const el = docOf().getElementById(`msg-${id}`)
    if (!el) {
      // Not rendered yet: widen the window, then try again once it is on screen.
      const list = useStore.getState().messages[channelId] ?? []
      const i = list.findIndex((m) => m.id === id)
      // Older than what is loaded (a quote, a search hit, a saved message): fetch pages back until it turns up.
      if (i < 0) return void seekOlder(id)
      // A hidden message of a blocked person (a reply or search hit): show its run.
      const run = blockRunsRef.current.get(keyOf(list[i]))
      if (run) setShownBlocked((s) => (s.has(run.start) ? s : new Set(s).add(run.start)))
      setLimit((l) => Math.max(l, list.length - i + 20))
      requestAnimationFrame(() => requestAnimationFrame(() => docOf().getElementById(`msg-${id}`) && jumpToRef.current(id)))
      return
    }
    el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
    glowTarget(el)
  }, [channelId])

  const jumpToRef = useRef(jumpTo)
  jumpToRef.current = jumpTo

  const seeking = useRef<string | null>(null)
  async function seekOlder(id: string) {
    if (seeking.current === id) return
    seeking.current = id
    try {
      await loadHistory(channelId).catch(() => {})
      const has = () => (useStore.getState().messages[channelId] ?? []).some((m) => m.id === id)
      // At most 20 pages back: an id from a deleted message would otherwise load the whole channel.
      for (let page = 0; !has() && page < 20; page++) if (!(await loadOlder(channelId).catch(() => false))) break
      if (has()) jumpToRef.current(id)
      else toast('Die Nachricht gibt es nicht mehr oder sie liegt sehr weit zurück.')
    } finally {
      seeking.current = null
    }
  }

  // Shift+Bild↑ (as in Discord): back to the first unread message, in the chat that has the focus.
  useEffect(() => {
    if (!firstUnread) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'PageUp' || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.repeat || hasOpenLayer()) return
      // In a field with text, Shift+Bild↑ selects (as everywhere).
      const field = document.activeElement
      if ((field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) && field.value) return
      if (!!mainRef.current?.classList.contains('lm-thread-main') !== !!document.activeElement?.closest('.lm-thread-main')) return
      e.preventDefault()
      jumpToRef.current(firstUnread)
      setUnreadBar(false)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [firstUnread])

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
  // The rows animate between text and edit box from the height they had before the switch (B5).
  const editingRef = useRef(editing)
  editingRef.current = editing
  const edit = useCallback((id: string | null) => {
    rememberSlot(editingRef.current)
    rememberSlot(id)
    setEditing(id)
  }, [])
  const onEdit = edit
  const editLast = useCallback(() => {
    // An active reply wins: ArrowUp must not yank the user into editing by accident.
    if (useUi.getState().replyTo[channelId]) return
    const own = [...messages].reverse().find((m) => m.author.id === me?.id && !m.pending)
    if (own) edit(own.id)
  }, [messages, me?.id, channelId, edit])

  const canModerate = !!space && !!me && space.owner_id === me.id

  // Mentionable users: DM recipients or everyone known in the space context.
  const users = useStore((s) => s.users)
  const mentionable = useMemo<PublicUser[]>(() => {
    if (dm) return dm.recipients
    return Object.values(users)
  }, [dm, users])

  // ---------- B1: channel switch ----------
  const feed = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  // The title of the chat open before this one. Read in the effect (the old chat stores it while it
  // unmounts, which is after this render) and only once (dev runs effects twice).
  const prevTitle = useRef<typeof lastTitle | undefined>(undefined)
  useLayoutEffect(() => {
    // The thread panel opens beside the chat: no channel switch (direction, title morph) to show.
    if (inThread) {
      play(feed.current, [{ opacity: 0.2 }, { opacity: 1 }], { duration: 320, easing: EASE.out, key: 'enter' })
      return
    }
    if (prevTitle.current === undefined) prevTitle.current = lastTitle
    const rows = [...document.querySelectorAll('.lm-chan')]
    const row = rows.findIndex((r) => r.hasAttribute('data-active'))
    // Effects run twice in dev; only a real switch changes the direction.
    if (row !== lastRow) {
      lastDir = row >= 0 && lastRow >= 0 && row < lastRow ? '-15px' : '15px'
      lastRow = row
    }
    feed.current?.style.setProperty('--lm-dir', lastDir)
    const h1 = mainRef.current?.querySelector('header h1') ?? null
    morphTitle(h1, prevTitle.current, lastDir.startsWith('-') ? -1 : 1)
    play(feed.current, [{ opacity: 0.2 }, { opacity: 1 }], { duration: 320, easing: EASE.out, key: 'enter' })
    return () => {
      if (h1?.isConnected) lastTitle = { text: h1.textContent ?? '', rect: h1.getBoundingClientRect() }
    }
  }, [])
  // Newest rows rise in one after another, the one next to the composer first (Y ±14, 22 ms, max. 8).
  function enterRows() {
    const f = feed.current
    if (!f || !motionOk()) return
    const dy = lastDir.startsWith('-') ? -14 : 14
    const rows = [...f.querySelectorAll<HTMLElement>(':scope > [data-row]')].slice(-8).reverse()
    stagger(rows, [{ opacity: 0, transform: `translateY(${dy}px)` }, { opacity: 1, transform: 'none' }], { step: 22, max: 8, duration: 340, easing: EASE.out })
  }

  // Removed from the open group (or it was closed on another device): back to the friends page, as when leaving it here.
  const hadDm = useRef(false)
  useEffect(() => {
    if (dm) hadDm.current = true
    else if (hadDm.current && !docked) {
      hadDm.current = false
      const v = useUi.getState().view
      if (v.kind === 'home' && v.dmId === channelId) useUi.getState().openHome(null)
    }
  }, [dm, docked, channelId])
  // The open channel deleted: on to the server itself (its first channel), as in Discord.
  const hadChannel = useRef<string | null>(null)
  useEffect(() => {
    if (channel) hadChannel.current = channel.space_id
    else if (hadChannel.current && !docked && !inThread) {
      const spaceId = hadChannel.current
      hadChannel.current = null
      const v = useUi.getState().view
      if (v.kind === 'space' && v.channelId === channelId) useUi.getState().openSpace(spaceId, null)
    }
  }, [channel, docked, inThread, channelId])

  if (!channel && !dm && !thread) {
    return (
      <main className="grid min-w-0 flex-1 place-items-center bg-surface text-muted">
        <p>{inThread ? 'Dieser Thread existiert nicht mehr.' : 'Dieser Kanal existiert nicht mehr.'}</p>
      </main>
    )
  }

  const shownKeys = new Set(messages.slice(start).map(keyOf))
  const leavingRow = (g: Gone) => (
    <Leaving key={`gone:${g.key}`} id={g.key} onDone={dropGone}>
      <MessageItem message={g.m} grouped={g.grouped} me={me} canModerate={false} editing={false} onEdit={onEdit} onReply={onReply} onJump={jumpTo} />
    </Leaving>
  )

  const title = thread ? thread.name : channel ? `#${channel.name}` : dmTitle(dm!, me)
  const placeholder = thread ? `Nachricht an „${thread.name}“` : channel ? `Nachricht an #${channel.name}` : dm!.kind === 'dm' ? `Nachricht an @${displayName(dm!.recipients[0] ?? { username: '?', display_name: null })}` : `Nachricht an ${title}`

  return (
    <main ref={mainRef} data-drop-chat={channelId} data-drop-main={(!docked && !inThread) || undefined} className={`${thread ? 'lm-thread-main' : 'lm-main'} flex min-w-0 flex-1 flex-col bg-surface`}>
      {docked ? null : thread ? <ThreadHeader thread={thread} parent={parent} /> : channel ? <ChannelHeader channel={channel} search={search} onSearch={setSearch} /> : <DmHeader dm={dm!} search={search} onSearch={setSearch} />}
      {dm && <DmCall channelId={dm.id} />}

      <div className="relative flex min-h-0 flex-1">
        {unreadBar && unreadInfo && (
          <div className="absolute inset-x-4 top-2 z-10 flex items-center overflow-hidden rounded-xl bg-accent text-sm font-semibold text-on-accent shadow-glow animate-in">
            <button onClick={() => (jumpTo(firstUnread!), setUnreadBar(false))} className="min-w-0 flex-1 truncate px-4 py-1.5 text-left hover:bg-black/10">
              {unreadInfo.count} neue {unreadInfo.count === 1 ? 'Nachricht' : 'Nachrichten'} seit {stampOf(unreadInfo.since).replace(/^(Heute|Gestern) um/, (_, d: string) => d.toLowerCase() + ' um')}
            </button>
            <button onClick={() => (setUnreadBar(false), setFirstUnread(null))} className="flex shrink-0 items-center gap-1.5 border-l border-black/15 px-3 py-1.5 hover:bg-black/10">
              Als gelesen markieren <CheckCheck size={15} />
            </button>
          </div>
        )}
        <div ref={scroller} onScroll={onScroll} onWheel={() => (jumping.current = false)} onTouchStart={() => (jumping.current = false)} onMouseDown={() => (jumping.current = false)} onKeyDown={() => (jumping.current = false)} data-scroller className="lm-msgs min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div ref={feed} className="lm-feed flex min-h-full flex-col justify-end px-4 pt-6 pb-4">
            {start > 0 || older === 'busy' ? (
              <div className="py-4 text-center text-xs text-faint">Ältere Nachrichten werden geladen …</div>
            ) : older === 'failed' ? (
              <button type="button" onClick={() => setOlder('idle')} className="py-4 text-center text-xs text-faint hover:text-fg">
                Ältere Nachrichten konnten nicht geladen werden – nochmal versuchen
              </button>
            ) : thread ? (
              <ThreadWelcome thread={thread} />
            ) : channel ? (
              <ChannelWelcome channel={channel} />
            ) : (
              <DmWelcome dm={dm!} />
            )}
            {!loaded && conn === 'online' && !isDemoMode() && !historyError && messages.length === 0 && <Skeleton />}
            {historyError && <div className="my-3 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{historyError}</div>}
            {gone.filter((g) => !g.after || !shownKeys.has(g.after)).map((g) => leavingRow(g))}
            {/* One flat keyed list: nested arrays would key rows by position and remount them all. */}
            {messages.slice(start).flatMap((m, j) => {
              const i = start + j
              const prev = messages[i - 1]
              const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()
              const grouped = isGrouped(prev, m)
              const key = keyOf(m)
              const run = blockRuns.get(key)
              const open = !run || shownBlocked.has(run.start)
              // The bar sits on the first shown message of a run: older ones may be outside the window.
              const firstShown = !!run && (i === start || blockRuns.get(keyOf(prev)) !== run)
              return [
                <div key={key} data-row>
                  {m.id === firstUnread && <NewDivider />}
                  {newDay && (
                    <div className="mt-6 mb-2 flex items-center gap-3 text-[11px] font-semibold text-faint">
                      <div className="h-px flex-1 bg-line" />
                      {dayLabel(m.created_at)}
                      <div className="h-px flex-1 bg-line" />
                    </div>
                  )}
                  {run && firstShown && (
                    <BlockedBar
                      count={run.count}
                      ignored={!run.blocked}
                      open={open}
                      onToggle={() =>
                        setShownBlocked((s) => {
                          const n = new Set(s)
                          if (!n.delete(run.start)) n.add(run.start)
                          return n
                        })
                      }
                    />
                  )}
                  {open && <MessageItem
                    message={m}
                    grouped={grouped}
                    me={me}
                    canModerate={canModerate}
                    editing={editing === m.id}
                    onEdit={onEdit}
                    onReply={onReply}
                    onJump={jumpTo}
                    status={statuses[m.id]}
                  />}
                </div>,
                ...gone.filter((g) => g.after === key).map((g) => leavingRow(g)),
              ]
            })}
          </div>
        </div>

        {search.trim() && (
          <SearchResults channelId={channelId} query={search} onJump={jumpFromSearch} onQuery={setSearch} onClose={() => setSearch('')} />
        )}

        <JumpButton show={showJump || unseen > 0} unseen={unseen} onJump={() => scrollToBottom(true)} />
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

/** Rows of `before` (within the rendered window) that are gone from `now`; nothing for bulk changes. */
function removedRows(before: Message[], now: Message[], limit: number): Gone[] {
  if (!before.length || !motionOk()) return []
  const have = new Set<string>()
  for (const m of now) {
    have.add(m.id)
    if (m.nonce) have.add(m.nonce)
  }
  const kept = (m: Message) => have.has(m.id) || (!!m.nonce && have.has(m.nonce))
  const out: Gone[] = []
  for (let i = Math.max(0, before.length - limit); i < before.length; i++) {
    const m = before[i]
    if (kept(m)) continue
    let j = i - 1
    while (j >= 0 && !kept(before[j])) j--
    out.push({ key: keyOf(m), m, grouped: isGrouped(before[i - 1], m), after: j >= 0 ? keyOf(before[j]) : null })
    // A resync or a purge: just let them go.
    if (out.length > 3) return []
  }
  return out
}

/** A deleted row on its way out (B4): not focusable, not read out, gone after the collapse. */
function Leaving({ id, onDone, children }: { id: string; onDone: (id: string) => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    let stale = false
    const view = el?.closest('[data-scroller]')?.getBoundingClientRect()
    void (el ? collapseRow(el, view) : Promise.resolve()).then(() => !stale && onDone(id))
    return () => {
      stale = true
    }
  }, [id, onDone])
  return (
    <div ref={ref} inert aria-hidden className="pointer-events-none">
      {children}
    </div>
  )
}

/** Header title of the previous chat rolls out, the new one rolls in (B1). */
function morphTitle(h1: Element | null, prev: typeof lastTitle, dir: number) {
  titleGhost?.remove()
  titleGhost = null
  if (!h1 || !prev || prev.text === h1.textContent || !motionOk()) return
  const cs = getComputedStyle(h1)
  const ghost = document.createElement('div')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.textContent = prev.text
  Object.assign(ghost.style, {
    position: 'fixed',
    left: `${prev.rect.left}px`,
    top: `${prev.rect.top}px`,
    width: `${prev.rect.width}px`,
    height: `${prev.rect.height}px`,
    font: cs.font,
    lineHeight: `${prev.rect.height}px`,
    color: cs.color,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    pointerEvents: 'none',
    zIndex: '30',
  })
  document.body.append(ghost)
  titleGhost = ghost
  const out = play(ghost, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${-12 * dir}px)` }], { duration: 220, easing: EASE.in, fill: 'forwards' })
  if (!out) return ghost.remove()
  out.addEventListener('finish', () => ghost.remove())
  out.addEventListener('cancel', () => ghost.remove())
  play(
    h1,
    [
      { opacity: 0, transform: `translateY(${12 * dir}px)` },
      { opacity: 0, transform: `translateY(${9 * dir}px)`, offset: 0.25 },
      { opacity: 1, transform: 'none' },
    ],
    { duration: 360, easing: EASE.out },
  )
}

function BlockedBar({ count, ignored, open, onToggle }: { count: number; ignored?: boolean; open: boolean; onToggle: () => void }) {
  const what = ignored ? 'ignorierte' : 'blockierte'
  return (
    <div className="my-1 flex items-center gap-2 py-1 pl-14 text-sm text-faint">
      {ignored ? <EyeOff size={15} className="shrink-0" /> : <Ban size={15} className="shrink-0" />}
      {count === 1 ? `1 ${what} Nachricht` : `${count} ${what} Nachrichten`}
      <span aria-hidden>–</span>
      <button type="button" onClick={onToggle} className="text-accent hover:underline">
        {open ? 'Ausblenden' : 'Anzeigen'}
      </button>
    </div>
  )
}

/** "Neu" divider (B9): the line grows from its middle, then the label drops in. */
function NewDivider() {
  const line = useRef<HTMLDivElement>(null)
  const label = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    play(line.current, [{ transform: 'scaleX(0)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 520, delay: 160, easing: EASE.out, fill: 'backwards' })
    const { frames, duration } = springFrames((t) => ({ opacity: Math.min(1, t * 1.6), transform: `translateY(${(1 - t) * -9}px) scale(${0.8 + 0.2 * t})` }), { stiffness: 340, damping: 20 })
    play(label.current, frames, { duration, delay: 380, easing: 'linear', fill: 'backwards' })
  }, [])
  return (
    <div className="relative mt-4 -mb-2 flex items-center" role="separator" aria-label="Neue Nachrichten">
      <div ref={line} className="lm-new-line h-px flex-1 bg-danger/70" />
      <span ref={label} className="rounded-sm bg-danger px-1.5 text-[10px] leading-4 font-bold tracking-wide text-white uppercase">
        Neu
      </span>
    </div>
  )
}

/** "Zu den neuesten Nachrichten" (B10): glides in on a spring, shrinks away once clicked. */
function JumpButton({ show, unseen, onJump }: { show: boolean; unseen: number; onJump: () => void }) {
  const { shown, leaving, ref, bind } = usePresence(show, (el) =>
    play(el, [nowFrame(el, ['opacity', 'transform']), { opacity: 0, transform: 'translateY(6px) scale(.6)' }], { duration: 220, easing: EASE.in, fill: 'forwards', key: 'presence' }),
  )
  useLayoutEffect(() => {
    const el = ref.current
    if (!shown || leaving || !el) return
    // Interrupted on its way out: continue from there instead of starting over.
    const from = animating(el) ? nowFrame(el, ['opacity', 'transform']) : { opacity: 0, transform: 'translateY(22px) scale(.86)' }
    const { frames, duration } = springFrames(
      (t) => ({ opacity: Math.min(1, t * 1.8), transform: `translateY(${22 * (1 - t)}px) scale(${0.86 + 0.14 * t})` }),
      { stiffness: 300, damping: 21 },
    )
    frames[0] = { ...from, offset: 0 }
    play(el, frames, { duration, easing: 'linear', key: 'presence' })
  }, [shown, leaving, ref])
  if (!shown) return null
  return (
    <button
      ref={bind}
      onClick={onJump}
      tabIndex={leaving ? -1 : undefined}
      className={`absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full whitespace-nowrap bg-accent px-4 py-1.5 text-sm font-semibold text-on-accent shadow-glow hover:bg-accent-hover ${leaving ? 'pointer-events-none' : ''}`}
    >
      {unseen > 0 ? `${unseen} neue ${unseen === 1 ? 'Nachricht' : 'Nachrichten'}` : 'Zu den neuesten Nachrichten'}
      <ArrowDown size={15} />
    </button>
  )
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
  const nameOf = useMemberNamer(useChannelSpaceId(channelId))
  useEffect(() => {
    if (!raw) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [raw])
  // A string, so the presence below sees a stable value (the last names stay while the line slides out).
  const live = typers.map((u) => nameOf(u)).join('\n')
  const { shown, leaving, ref, bind } = usePresence(live, (el) =>
    play(el, [nowFrame(el, ['opacity', 'transform']), { opacity: 0, transform: 'translateY(7px)' }], { duration: 200, easing: EASE.in, fill: 'forwards', key: 'presence' }),
  )
  const visible = !!shown
  useLayoutEffect(() => {
    const el = ref.current
    if (!visible || leaving || !el) return
    const from = animating(el) ? nowFrame(el, ['opacity', 'transform']) : { opacity: 0, transform: 'translateY(9px)' }
    play(el, [from, { opacity: 1, transform: 'none' }], { duration: 280, easing: EASE.out, key: 'presence' })
    // Only on (re)appearing, not for every change of names.
  }, [visible, leaving, ref])
  const names = shown ? shown.split('\n') : []
  return (
    <div className="h-6 truncate px-5 pt-0.5 text-xs text-muted">
      {names.length > 0 && (
        <span
          ref={bind}
          className="inline-flex items-center gap-1.5"
        >
          <span className="inline-flex gap-[3px]" aria-hidden>
            {[0, 1, 2].map((i) => (
              <span key={i} className="lm-typing-dot h-1.5 w-1.5 rounded-full bg-muted" />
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

function HeaderButton({ title, onClick, active, className = '', drag, children }: { title: string; onClick?: (el: HTMLElement) => void; active?: boolean; className?: string; drag?: React.HTMLAttributes<HTMLElement>; children: React.ReactNode }) {
  return (
    <button
      {...drag}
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
      // Not behind an open dialog or the settings: the field there would get the cursor unseen.
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f' && !hasOpenLayer() && !useUi.getState().settings) {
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
  const [focused, setFocused] = useState<DOMRect | null>(null)
  const list = useRef<HTMLDivElement>(null)
  // The header can move under an open list (window resized, side panel opened): it follows the field.
  const open = !!focused
  useEffect(() => {
    if (!open) return
    const follow = () => ref.current && setFocused(ref.current.getBoundingClientRect())
    addEventListener('resize', follow)
    const ro = new ResizeObserver(follow)
    if (ref.current?.parentElement?.parentElement) ro.observe(ref.current.parentElement.parentElement)
    return () => {
      removeEventListener('resize', follow)
      ro.disconnect()
    }
  }, [open])
  return (
    // Tab into the list of recent searches keeps it open; leaving field and list closes it. The list is portalled
    // (the glass header is its own stacking layer, banners below it would cover it), its blur still bubbles here.
    <div
      className="lm-search group/search relative ml-2 hidden md:block"
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && !list.current?.contains(e.relatedTarget) && setFocused(null)}
    >
      <Search size={15} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
      <input
        ref={ref}
        value={value}
        onFocus={(e) => setFocused(e.currentTarget.getBoundingClientRect())}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') return onChange(''), e.currentTarget.blur()
          // The portalled list sits at the end of the page, so Tab is led into it by hand.
          const first = e.key === 'Tab' && !e.shiftKey ? list.current?.querySelector<HTMLElement>('button') : null
          if (first) e.preventDefault(), first.focus()
        }}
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
      {focused && !value.trim() && (
        <Portal>
          <div
            ref={list}
            onKeyDown={(e) => {
              const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button')]
              const back = e.key === 'Escape' || (e.key === 'Tab' && e.shiftKey && document.activeElement === items[0])
              // Past the last one: on to whatever follows the field in the header, as if the list sat right after it.
              const past = e.key === 'Tab' && !e.shiftKey && document.activeElement === items[items.length - 1]
              if (!back && !past) return
              e.preventDefault()
              if (back) return ref.current?.focus()
              const box = ref.current?.parentElement
              const all = [...document.querySelectorAll<HTMLElement>('a[href], button, input, textarea, select, [tabindex]:not([tabindex="-1"])')].filter(
                (el) => !el.hasAttribute('disabled') && el.getClientRects().length && !list.current?.contains(el),
              )
              const next = box && all.find((el) => !box.contains(el) && box.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
              setFocused(null)
              if (next) next.focus()
              else ref.current?.blur()
            }}
            className="fixed z-[70] w-60" style={{ top: focused.bottom + 4, left: Math.max(8, Math.min(focused.left, innerWidth - 248)) }}>
            <RecentSearches onPick={onChange} className="glass rounded-xl border border-line bg-sidebar p-1.5 shadow-lg" />
          </div>
        </Portal>
      )}
    </div>
  )
}

/** Local search over the messages on this device: free words plus von:, erwähnt:, hat:…, am:/vor:/nach: and #channel (see lib/search.ts). */
/** What a search docked or popped out from a chat ("search:<channelId>") starts with; kept on this device so a reload or layout brings it back. */
const SEEDS_KEY = 'lumen.dockSearch'
const searchSeeds = new Map<string, string>(
  (() => {
    try {
      const v: unknown = JSON.parse(localStorage.getItem(SEEDS_KEY) ?? '[]')
      return Array.isArray(v) ? v.filter((e): e is [string, string] => Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'string') : []
    } catch {
      return []
    }
  })(),
)
const keepSeed = (channelId: string, query: string) => {
  searchSeeds.delete(channelId)
  if (query) searchSeeds.set(channelId, query)
  try {
    localStorage.setItem(SEEDS_KEY, JSON.stringify([...searchSeeds].slice(-20)))
  } catch {
    // storage full or blocked: the search just starts empty next time
  }
}
/** Searches just docked from the search field: they take the cursor (one put back by a layout doesn't). */
const searchFocus = new Set<string>()
const seedSearch = (channelId: string, query: string) => {
  keepSeed(channelId, query)
  searchFocus.add(channelId)
}

/**
 * The search of a chat as a panel of its own (lib/dock "search:<channelId>"): it keeps its query while the
 * main view moves on; a hit opens its chat as the main view first when it is shown nowhere.
 */
export function SearchPanel({ channelId }: { channelId: string }) {
  const [query, setQuery] = useState(() => searchSeeds.get(channelId) ?? '')
  const [focus] = useState(() => searchFocus.has(channelId))
  useEffect(() => void searchFocus.delete(channelId), [channelId])
  useEffect(() => keepSeed(channelId, query), [channelId, query])
  const jump = (hitChannel: string, id: string) => {
    const st = useStore.getState()
    if (st.activeChannelId !== hitChannel && !st.shownChats[hitChannel]) openInMain({ channelId: hitChannel })
    useUi.getState().setPendingJump({ channelId: hitChannel, messageId: id })
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-sidebar">
      <div className="relative shrink-0 border-b border-line p-2">
        <Search size={15} className="pointer-events-none absolute top-1/2 left-4.5 -translate-y-1/2 text-faint" />
        <input
          autoFocus={focus}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && query && (e.stopPropagation(), setQuery(''))}
          placeholder="Suchen"
          aria-label="Suchen"
          className="h-8 w-full rounded-lg border border-line bg-app/50 pr-8 pl-8 text-sm text-fg outline-none placeholder:text-faint focus:border-accent/60 focus:shadow-glow"
        />
        {query && (
          <button onClick={() => setQuery('')} className="absolute top-1/2 right-4 -translate-y-1/2 text-faint hover:text-fg" title="Suche leeren">
            <X size={15} />
          </button>
        )}
      </div>
      <SearchResults channelId={channelId} query={query} onJump={jump} onQuery={setQuery} docked />
    </div>
  )
}

const MAX_HITS = 100

// "Letzte Suchen" as in Discord: a query is kept once one of its hits was opened, newest first, on this device only.
const RECENT_KEY = 'lumen.search.recent'
const loadRecent = () => {
  const v: unknown = load(RECENT_KEY, [])
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 8) : []
}
const rememberSearch = (query: string) => {
  const q = query.trim().replace(/\s+/g, ' ')
  if (!q) return
  save(RECENT_KEY, [q, ...loadRecent().filter((x) => x !== q)].slice(0, 8))
}

/** The kept searches, a click puts one back into the field. Buttons keep the focus in the search field. */
function RecentSearches({ onPick, className = 'mb-2' }: { onPick: (q: string) => void; className?: string }) {
  const [recent, setRecent] = useState(loadRecent)
  const forget = (q: string | null) => {
    // From storage, not this list: another open search may have changed it meanwhile.
    const next = q === null ? [] : loadRecent().filter((x) => x !== q)
    save(RECENT_KEY, next)
    setRecent(next)
  }
  if (!recent.length) return null
  return (
    <div className={className}>
      <div className="flex items-center justify-between px-1 pb-1 text-[11px] font-semibold tracking-wide text-faint uppercase">
        Letzte Suchen
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => forget(null)} className="normal-case tracking-normal hover:text-fg">
          Verlauf löschen
        </button>
      </div>
      {recent.map((r) => (
        <div key={r} className="group/rs flex items-center rounded-lg hover:bg-surface-2">
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(r)} className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm text-muted hover:text-fg">
            <History size={14} className="shrink-0" />
            <span className="truncate">{r}</span>
          </button>
          <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => forget(r)} className="p-1.5 text-faint opacity-0 group-hover/rs:opacity-100 hover:text-fg focus-visible:opacity-100" title="Aus dem Verlauf entfernen" aria-label={`${r} aus dem Verlauf entfernen`}>
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  )
}

function SearchResults({
  channelId,
  query,
  onJump,
  onQuery,
  onClose,
  docked,
}: {
  channelId: string
  query: string
  onJump: (channelId: string, messageId: string) => void
  onQuery: (q: string) => void
  onClose?: () => void
  docked?: boolean
}) {
  const all = useStore((s) => s.messages)
  const space = useStore((s) => {
    const ch = findChannel(s.spaces, channelId)
    return ch ? s.spaces.find((x) => x.id === ch.space_id) : undefined
  })
  const q = useMemo(() => parseQuery(query, !!space), [query, space])
  const nameOf = useMemberNamer(space?.id)
  const channelNames = useMemo(() => new Map((space?.categories ?? []).flatMap((c) => c.channels).map((c) => [c.id, c.name])), [space])
  // hat:stern reads the saved messages: a change there has to refresh the hits.
  const bookmarks = useBookmarks((s) => s.items)
  // Order of the hits, as Discord's "Neueste / Älteste" (kept on this device).
  const [oldest, setOldest] = useState(() => load('lumen.search.oldest', false))
  const flipOrder = () => {
    save('lumen.search.oldest', !oldest)
    setOldest(!oldest)
  }
  const { results, more } = useMemo(() => {
    if (!q.words.length && !q.not.length && !q.from && !q.mentions && !q.has.length && !q.channel && q.after === null && q.before === null) return { results: [], more: 0 }
    // Without #channel the search stays in the open channel; with it, in the named one(s) of this space.
    let ids = [channelId]
    if (q.channel) {
      const named = [...channelNames].map(([id, name]) => ({ id, name: foldText(name) }))
      const exact = named.filter((c) => c.name === q.channel)
      ids = (exact.length ? exact : named.filter((c) => c.name.startsWith(q.channel!))).map((c) => c.id)
    }
    const hits = ids
      .flatMap((id) => all[id] ?? EMPTY)
      .filter((m) => matches(m, q, nameOf) && (!q.has.includes('stern') || Object.hasOwn(bookmarks, m.id)))
      .sort((a, b) => (oldest ? a.created_at - b.created_at : b.created_at - a.created_at))
    return { results: hits.slice(0, MAX_HITS), more: Math.max(0, hits.length - MAX_HITS) }
  }, [all, q, channelId, channelNames, bookmarks, nameOf, oldest])
  const open = (m: { channel_id: string; id: string }) => {
    rememberSearch(query)
    onJump(m.channel_id, m.id)
  }
  // Discord's name list after "von:" / "erwähnt:": the people who wrote here, matching what is typed so far.
  const nameOp = /(?:^|\s)((?:von|from|erwähnt|erwahnt|erwaehnt|mentions):)(@?)(\S*)$/i.exec(query)
  const people = useMemo(() => {
    if (!nameOp) return []
    const typed = foldText(nameOp[3])
    const seen = new Map<string, PublicUser>()
    for (const m of [...(all[channelId] ?? EMPTY)].reverse()) if (!seen.has(m.author.id)) seen.set(m.author.id, m.author)
    return [...seen.values()]
      .filter((u) => !typed || [u.username, u.display_name ?? '', nameOf(u)].some((n) => foldText(n).startsWith(typed)))
      .filter((u) => foldText(u.username) !== typed)
      .slice(0, 6)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nameOp is derived from query
  }, [query, all, channelId, nameOf])
  const pickPerson = (u: PublicUser) => nameOp && onQuery(`${query.slice(0, query.length - nameOp[1].length - nameOp[2].length - nameOp[3].length)}${nameOp[1]}${u.username} `)
  const toggle = (token: string) => {
    const tokens = query.split(/\s+/).filter(Boolean)
    // has:image switches the same chip as hat:bild.
    const want = hasFilterOf(token)
    const same = (t: string) => foldText(t) === token || (want !== null && hasFilterOf(t) === want)
    const has = tokens.some(same)
    onQuery(has ? tokens.filter((t) => !same(t)).join(' ') : `${tokens.join(' ')} ${token} `.trimStart())
  }
  return (
    <aside className={docked ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'glass flex w-[340px] shrink-0 flex-col border-l border-line bg-sidebar animate-in'}>
      <div className={`flex shrink-0 items-center justify-between gap-1 border-b border-line ${docked ? 'h-9 px-3' : 'h-11 px-4'}`}>
        <span role="status" className="mr-auto text-sm font-semibold">
          {results.length + more} {results.length + more === 1 ? 'Ergebnis' : 'Ergebnisse'}
        </span>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={flipOrder}
          title={oldest ? 'Älteste zuerst – klicken für neueste zuerst' : 'Neueste zuerst – klicken für älteste zuerst'}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted hover:bg-surface-2 hover:text-fg"
        >
          <ArrowUpDown size={12} /> {oldest ? 'Älteste' : 'Neueste'}
        </button>
        {!docked && (
          <>
            {/* Docked or in a window, the search stays while the chat changes. */}
            <button type="button" className="lm-win-btn hidden md:flex" title="Suche rechts andocken" aria-label="Suche rechts andocken" onClick={() => (seedSearch(channelId, query), dockChat(panelKey('search', channelId), 'right'), onClose?.())}>
              <PanelRight size={14} />
            </button>
            <button type="button" className="lm-win-btn hidden md:flex" title="Suche als Fenster öffnen" aria-label="Suche als Fenster öffnen" onClick={() => (seedSearch(channelId, query), popChat(panelKey('search', channelId)), onClose?.())}>
              <PictureInPicture2 size={14} />
            </button>
            <button onClick={onClose} className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg" title="Schließen">
              <X size={16} />
            </button>
          </>
        )}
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
        {!query.trim() && <RecentSearches onPick={onQuery} />}
        {people.length > 0 && (
          <div className="mb-2" role="group" aria-label="Personen">
            <p className="px-1 pb-1 text-[11px] font-bold tracking-wider text-faint uppercase">{/^(erw|men)/i.test(nameOp![1]) ? 'Erwähnt' : 'Von'}</p>
            {people.map((u) => (
              <button
                key={u.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pickPerson(u)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-surface-2"
              >
                <UserAvatar user={u} size={20} />
                <span className="min-w-0 flex-1 truncate">{nameOf(u)}</span>
                <span className="shrink-0 truncate text-xs text-faint">{u.username}</span>
              </button>
            ))}
          </div>
        )}
        {results.length === 0 && (
          <p className="px-2 py-8 text-center text-sm text-muted">
            Nichts gefunden. Gesucht wird in den Nachrichten auf deinem Gerät. Tipp: <span className="lm-kbd">von:name</span> <span className="lm-kbd">erwähnt:name</span> <span className="lm-kbd">am:gestern</span> <span className="lm-kbd">vor:24.12.</span> <span className="lm-kbd">"genau so"</span> <span className="lm-kbd">-ohne</span>{' '}
            {space && <span className="lm-kbd">#kanal</span>}
          </p>
        )}
        {more > 0 && (
          <p className="px-1 text-xs text-faint">
            Gezeigt werden die {MAX_HITS} {oldest ? 'ältesten' : 'neuesten'}, {more} weitere nicht. Umschalten oder genauer suchen.
          </p>
        )}
        {results.map((m) => (
          <button key={m.id} onClick={() => open(m)} className="lm-card block w-full rounded-xl p-2.5 text-left">
            <div className="flex items-center gap-2">
              <UserAvatar user={m.author} size={20} />
              <span className="lm-namec truncate text-sm font-semibold" style={nameColorVars(m.author.accent_color)}>
                {nameOf(m.author)}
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
  // Pulled to an edge, the member list docks there (or opens as a window) and leaves the side column.
  const membersDrag = useButtonDock(panelKey('members', channel.space_id), () => useUi.setState({ showMembers: false, membersDrawer: false }))
  return (
    <header className="lm-head glass flex h-12 shrink-0 items-center gap-3 border-b border-line px-4 shadow-sm">
      <MobileBack />
      <Hash size={22} className="shrink-0 text-faint" />
      <h1 className="shrink-0 cursor-grab font-display font-semibold" {...dockable(channel.id)} title="Ziehen: diesen Kanal andocken oder als Fenster öffnen">
        {channel.name}
      </h1>
      {channel.topic && (
        <>
          <div className="lm-head-div h-6 w-px shrink-0 bg-line" />
          <p className="lm-topic truncate text-sm text-muted" title={channel.topic}>
            {channel.topic}
          </p>
        </>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <HeaderButton title={showMembers ? 'Mitgliederliste ausblenden' : 'Mitgliederliste anzeigen'} onClick={toggle} active={showMembers} className="lm-side-toggle" drag={membersDrag}>
          <Users size={20} />
        </HeaderButton>
        <ThreadsButton channelId={channel.id} />
        <MediaButton channelId={channel.id} />
        <PinsButton channelId={channel.id} />
        <SearchField channelId={channel.id} value={search} onChange={onSearch} />
        <MentionsButton />
        <ActivityBell />
      </div>
    </header>
  )
}

function DmHeader({ dm, search, onSearch }: { dm: DmChannel } & SearchProps) {
  const me = useStore((s) => s.me)
  const showMembers = useMembersShown()
  const toggle = useUi((s) => s.toggleMembers)
  // Like a server's member list: the group's members (the other person's profile in a DM) dock when pulled to an edge.
  const membersDrag = useButtonDock(panelKey('members', dm.id), () => useUi.setState({ showMembers: false, membersDrawer: false }))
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
        <button onClick={(e) => openPopout(other.id, e.currentTarget, 'bottom')} className="flex min-w-0 items-center gap-2.5" {...dockable(dm.id)}>
          <UserAvatar user={other} size={28} showStatus ring="border-app" />
          <h1 className="truncate font-display font-semibold hover:underline">{displayName(other)}</h1>
        </button>
      ) : (
        <>
          <span className="cursor-grab" {...dockable(dm.id)} title="Ziehen: diese Gruppe andocken oder als Fenster öffnen">
            <GroupIcon dm={dm} size={28} />
          </span>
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
              <Pencil size={13} className="shrink-0 text-faint opacity-50 group-hover/name:opacity-100" />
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
            <HeaderButton title={showMembers ? 'Mitgliederliste ausblenden' : 'Mitgliederliste anzeigen'} onClick={toggle} active={showMembers} className="lm-side-toggle" drag={membersDrag}>
              <Users size={20} />
            </HeaderButton>
            <HeaderButton title="Mehr" onClick={(el) => setMenu(anchorOf(el))}>
              <MoreHorizontal size={20} />
            </HeaderButton>
          </>
        )}
        {dm.kind === 'dm' && (
          <HeaderButton title={showMembers ? 'Profil ausblenden' : 'Profil anzeigen'} onClick={toggle} active={showMembers} className="lm-side-toggle" drag={membersDrag}>
            <AtSign size={20} />
          </HeaderButton>
        )}
        <MediaButton channelId={dm.id} />
        <PinsButton channelId={dm.id} />
        <SearchField channelId={dm.id} value={search} onChange={onSearch} />
        <MentionsButton />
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

/** The parent channel is on screen next to the thread panel (not on phones or narrow windows, where the panel replaces it). */
const parentShown = () => !!document.querySelector('.lm-main')

/** Thread panel header: name, parent channel, rename/delete for its creator and the owner, close (phones: back). */
function ThreadHeader({ thread, parent }: { thread: Thread; parent?: Channel }) {
  const mobile = useIsMobile()
  const manage = useStore((s) => canManageThread(thread, s.me?.id, s.spaces))
  const [menu, setMenu] = useState<Anchor | null>(null)
  return (
    <header className="lm-head glass flex h-12 shrink-0 items-center gap-2.5 border-b border-line px-4 shadow-sm">
      {mobile && (
        <button type="button" onClick={closeThread} aria-label="Zurück zum Kanal" className="-ml-2 grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted active:bg-surface-2">
          <ChevronLeft size={24} />
        </button>
      )}
      <MessagesSquare size={20} className="shrink-0 text-accent" />
      <div className="min-w-0 flex-1 leading-tight">
        <h2 className="cursor-grab truncate font-display font-semibold" title={`${thread.name} · Ziehen: andocken oder als Fenster öffnen`} {...dockable(thread.id, { thread: true })}>
          {thread.name}
        </h2>
        {parent && (
          <button
            type="button"
            onClick={() => (mobile || !parentShown() ? closeThread() : useUi.getState().requestFocus({ kind: 'composer', channelId: parent.id }))}
            className="flex max-w-full items-center gap-0.5 truncate text-[11px] text-muted hover:text-fg"
            title={`Thread in #${parent.name}`}
            {...dockable(parent.id)}
          >
            <Hash size={11} className="shrink-0" />
            <span className="truncate">{parent.name}</span>
          </button>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <PinsButton channelId={thread.id} />
        {manage && (
          <HeaderButton title="Mehr" onClick={(el) => setMenu(anchorOf(el))}>
            <MoreHorizontal size={20} />
          </HeaderButton>
        )}
        {!mobile && (
          <HeaderButton title="Thread rechts andocken (bleibt offen, auch in anderen Kanälen)" onClick={() => (closeThread(), dockChat(thread.id, 'right', true))}>
            <PanelRight size={19} />
          </HeaderButton>
        )}
        {!mobile && (
          <HeaderButton title="Thread als Fenster lösen (schwebt über allem)" onClick={() => (closeThread(), popChat(thread.id, true))}>
            <PictureInPicture2 size={19} />
          </HeaderButton>
        )}
        {!mobile && (
          <HeaderButton title="Thread schließen (Esc)" onClick={closeThread}>
            <X size={20} />
          </HeaderButton>
        )}
      </div>
      {menu && (
        <Floating anchor={menu} side="bottom" align="end" onClose={() => setMenu(null)}>
          <MenuPanel>
            <MenuItem icon={<Pencil size={15} />} label="Thread umbenennen" onClick={() => (setMenu(null), openThreadDialog({ mode: 'rename', threadId: thread.id }))} />
            <div className="my-1 h-px bg-line" />
            <MenuItem icon={<Trash2 size={15} />} label="Thread löschen" danger onClick={() => (setMenu(null), openThreadDialog({ mode: 'delete', threadId: thread.id }))} />
          </MenuPanel>
        </Floating>
      )}
    </header>
  )
}

/** Start of a thread: its name, the reply count and the message it hangs off (or that it was deleted). */
function ThreadWelcome({ thread }: { thread: Thread }) {
  const local = useStore((s) => s.messages[thread.parent_id]?.find((m) => m.id === thread.root_message_id))
  const fetched = useThreadRoots((s) => s.roots[thread.id])
  const creator = useStore((s) => (thread.creator_id ? s.users[thread.creator_id] : undefined))
  const nameOf = useMemberNamer(thread.space_id)
  const root = thread.root_deleted ? undefined : (local ?? fetched ?? undefined)
  useEffect(() => {
    if (!local && !thread.root_deleted) ensureRoot(thread)
  }, [local, thread])
  const count = thread.message_count
  const jump = () => {
    // The parent channel is open next to the panel: scroll it to the root message (phones: back to it first).
    useUi.getState().setPendingJump({ channelId: thread.parent_id, messageId: thread.root_message_id })
    if (isMobile() || !parentShown()) closeThread()
  }
  return (
    <div className="lm-hero relative mb-4 overflow-hidden rounded-2xl p-5 animate-in">
      <div className="mb-3 flex flex-wrap gap-1.5">
        <Chip tone="accent">
          <MessagesSquare size={12} /> Thread
        </Chip>
        <Chip>
          {count} {count === 1 ? 'Antwort' : 'Antworten'}
        </Chip>
      </div>
      <h2 className="font-display text-2xl leading-tight font-bold break-words">{thread.name}</h2>
      {creator && <p className="mt-1 text-sm text-muted">Gestartet von {nameOf(creator)}</p>}
      {root ? (
        <button type="button" onClick={jump} className="lm-card mt-4 flex w-full gap-3 rounded-xl p-3 text-left" title="Im Kanal anzeigen">
          <UserAvatar user={root.author} size={32} />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2 text-sm">
              <span className="lm-namec truncate font-semibold" style={nameColorVars(root.author.accent_color)}>
                {nameOf(root.author)}
              </span>
              <span className="shrink-0 text-[11px] text-faint">{stampOf(root.created_at)}</span>
            </div>
            <p className="mt-0.5 line-clamp-4 text-sm break-words whitespace-pre-wrap text-fg/90">
              {plainText(root.content) || (root.poll ? `Umfrage: ${root.poll.question}` : root.event ? `Termin: ${root.event.title}` : root.attachments?.length ? 'Anhang' : '')}
            </p>
          </div>
        </button>
      ) : (
        <p className="mt-4 rounded-xl border border-dashed border-line px-3 py-2.5 text-sm text-muted italic">
          {thread.root_deleted || fetched === null ? 'Ursprüngliche Nachricht gelöscht' : 'Ursprüngliche Nachricht wird geladen …'}
        </p>
      )}
    </div>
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
