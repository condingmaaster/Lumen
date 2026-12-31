// Desktop notifications, message sounds, window title and desktop badge for new messages.

import { setIconDot } from './appIcon'
import { pingsAll } from './everyone'
import { auraBloom } from './aura'
import { onReminder } from './bookmarks'
import type { Bookmark } from './bookmarks'
import { plainText } from './customEmoji'
import { useEffect } from 'react'
import { mentions } from '../components/Markdown'
import { noteForOverlay } from './overlay'
import { mediaUrl, onFrame } from './connection'
import { linkTarget, openMessageLink } from './links'
import { recordMention } from './mentionsInbox'
import { hasKeyword } from './keywords'
import { channelNotifyLevel, isMuted, notifyLevel, useMuted } from './muted'
import { keepQuiet, usePrefs } from './prefs'
import { displayName } from './protocol'
import { memberName, spaceOfChannel } from './nicknames'
import type { Message } from './protocol'
import { playMessageSound } from './sounds'
import { useStore } from './store'
import { plainFx } from './textfx'
import { toast } from './toast'
import { openThread } from './threads'
import { useUi } from './ui'
import { streamerHides } from './streamer'
import { isIgnored } from './ignored'

/** Mentions per (space) channel since it was last opened. */
const mentionCounts: Record<string, number> = {}

function channelInfo(channelId: string): { title: string; spaceId?: string; isDm: boolean; thread?: boolean } {
  const s = useStore.getState()
  const dm = s.dms[channelId]
  if (dm) {
    const title = dm.kind === 'dm' ? displayName(dm.recipients[0] ?? { username: '?', display_name: null }) : dm.name || dm.recipients.map(displayName).join(', ')
    return { title, isDm: true }
  }
  for (const sp of s.spaces)
    for (const c of sp.categories)
      for (const ch of c.channels) if (ch.id === channelId) return { title: `#${ch.name} (${sp.name})`, spaceId: sp.id, isDm: false }
  const t = s.threads[channelId]
  if (t) {
    const parent = s.spaces.find((sp) => sp.id === t.space_id)?.categories.flatMap((c) => c.channels).find((ch) => ch.id === t.parent_id)
    return { title: `„${t.name}“${parent ? ` (#${parent.name})` : ''}`, spaceId: t.space_id, isDm: false, thread: true }
  }
  return { title: 'Lumen', isDm: false }
}

function open(channelId: string) {
  const info = channelInfo(channelId)
  if (info.isDm) useUi.getState().openHome(channelId)
  else if (info.thread) openThread(channelId)
  else if (info.spaceId) useUi.getState().openSpace(info.spaceId, channelId)
}

// Messages already handled: one sent twice (a second connection, a replay after reconnecting) pings once.
const handled = new Set<string>()
/** Cut to `n` characters (an emoji is one), with … only when something was cut. */
const clip = (t: string, n: number) => ((c) => (c.length > n ? `${c.slice(0, n).join('')}…` : t))([...t])

function handle(m: Message) {
  if (handled.has(m.id)) return
  handled.add(m.id)
  if (handled.size > 500) handled.delete(handled.values().next().value!)
  const s = useStore.getState()
  const me = s.me
  if (!me || m.author.id === me.id) return
  // Blocked and ignored people stay quiet: no pop-up, sound, badge or mentions entry.
  if (s.friends[m.author.id]?.kind === 'blocked' || isIgnored(m.author.id)) return
  const prefs = usePrefs.getState()
  const info = channelInfo(m.channel_id)
  const mentioned = mentions(m.content, me.username) || m.reply_to?.author.id === me.id || pingsAll(m)
  if (mentioned) recordMention(m)
  // Muted channels stay silent, except when someone means you (as in Discord: an @mention still gets through).
  // A thread follows its parent channel's mute.
  const parentId = s.threads[m.channel_id]?.parent_id
  if ((isMuted(m.channel_id) || (!!parentId && isMuted(parentId))) && !mentioned) return
  // The channel's notification setting, else the server's: "Nichts" keeps even mentions quiet (the unread dot stays).
  const level = channelNotifyLevel(parentId ?? m.channel_id) ?? (info.spaceId ? notifyLevel(info.spaceId) : null)
  if (level === 'none') return
  // A muted server is quiet like a muted channel: only a mention gets through.
  if (info.spaceId && isMuted(info.spaceId) && !mentioned) return
  if (mentioned && !keepQuiet()) auraBloom()
  const shown = s.activeChannelId === m.channel_id || s.activeThreadId === m.channel_id || !!s.shownChats[m.channel_id]
  // DMs count all their unread messages in the badge; a muted one only its mentions, counted here.
  if (mentioned && (!info.isDm || isMuted(m.channel_id)) && !shown) {
    mentionCounts[m.channel_id] = (mentionCounts[m.channel_id] ?? 0) + 1
    updateBadge()
  }

  // A keyword ("Stichwörter" in the settings) notifies like a mention, but a muted channel or server stays quiet.
  const keyword = !mentioned && hasKeyword(m.content)
  const relevant = level === 'all' || keyword || (prefs.mentionsOnly ? mentioned : info.isDm || mentioned)
  if (!relevant || keepQuiet()) return
  const focused = document.hasFocus()
  const viewing = focused && shown
  if (viewing) return

  playMessageSound(mentioned || keyword)
  // The taskbar entry blinks until Lumen comes to the front (desktop app; main.cjs stops it on focus).
  if (!focused && prefs.flashTaskbar) {
    try {
      desktop()?.flash?.()
    } catch {
      /* optional desktop bridge */
    }
  }

  if (!focused && !streamerHides('notifications')) {
    const said = plainFx(plainText(m.content)) || (m.event ? `Termin: ${m.event.title}` : m.poll ? `Umfrage: ${m.poll.question}` : '')
    noteForOverlay({
      id: m.id,
      channelId: m.channel_id,
      author: info.isDm ? displayName(m.author) : memberName(spaceOfChannel(s.spaces, m.channel_id), m.author, s.spaces),
      avatar: m.author.avatar_url ?? null,
      where: info.isDm ? '' : info.title,
      text: prefs.hidePreview ? 'Neue Nachricht' : clip(said, 140),
    })
  }

  if (focused || !prefs.desktopNotifications || streamerHides('notifications') || typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  const text = plainFx(plainText(m.content)) || (m.event ? `Termin: ${m.event.title}` : m.poll ? `Umfrage: ${m.poll.question}` : '')
  const body = prefs.hidePreview ? 'Neue Nachricht' : clip(text, 180)
  try {
    const n = new Notification(info.isDm ? displayName(m.author) : `${memberName(spaceOfChannel(s.spaces, m.channel_id), m.author, s.spaces)} in ${info.title}`, {
      body,
      icon: mediaUrl(m.author.avatar_url) ?? undefined,
      tag: m.channel_id,
      silent: true,
    })
    n.onclick = () => {
      window.focus()
      showDesktopWindow()
      open(m.channel_id)
      n.close()
    }
  } catch {
    /* Notification constructor unavailable (e.g. some mobile browsers) */
  }
}

/** "Später erinnern" is due: a notice with a way to the message, and a desktop notification in the background. */
function remind(b: Bookmark, more: number) {
  const go = () => openMessageLink(b.channelId, b.messageId)
  const rest = more ? ` (und ${more} weitere unter „Gemerkt“)` : ''
  toast(`⏰ Erinnerung – ${b.author}: ${b.text}${rest}`, { ttl: 30_000, action: { label: 'Zur Nachricht', run: go } })
  const prefs = usePrefs.getState()
  if (keepQuiet()) return
  playMessageSound(true)
  if (document.hasFocus() || !prefs.desktopNotifications || streamerHides('notifications') || typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  try {
    const n = new Notification('Erinnerung', { body: prefs.hidePreview ? `Nachricht von ${b.author}` : `${b.author}: ${b.text}${rest}`, tag: `remind-${b.messageId}`, silent: true })
    n.onclick = () => {
      window.focus()
      showDesktopWindow()
      go()
      n.close()
    }
  } catch {
    /* Notification constructor unavailable (e.g. some mobile browsers) */
  }
}

/** The desktop window back out of the tray (window.focus() alone leaves a hidden window hidden). */
const showDesktopWindow = () => (window as unknown as { lumenDesktop?: { startup?: { show: () => void } } }).lumenDesktop?.startup?.show()
const desktop = () => (window as unknown as { lumenDesktop?: { setBadge?: (count: number) => void; flash?: () => void } }).lumenDesktop

function updateBadge() {
  const s = useStore.getState()
  let count = 0
  // Muted conversations stay out of the count; a mention in them still counts below.
  for (const id of Object.keys(s.dms)) if (!isMuted(id)) count += s.unread[id] ?? 0
  for (const [id, n] of Object.entries(mentionCounts)) {
    // A deleted thread or DM can't be opened any more to clear its count.
    if (!linkTarget(s, id)) delete mentionCounts[id]
    // Read without opening it ("Als gelesen markieren", another device, a dock window): its mentions are seen.
    else if (!(s.unread[id] > 0)) delete mentionCounts[id]
    else if (n && (!s.dms[id] || isMuted(id))) count += n
  }
  document.title = count ? `(${count}) Lumen` : 'Lumen'
  setIconDot(count > 0)
  try {
    desktop()?.setBadge?.(usePrefs.getState().taskbarBadge ? count : 0)
  } catch {
    /* optional desktop bridge */
  }
}

/** Mount once in the signed-in app. */
export function useNotifications() {
  useEffect(() => {
    const offFrame = onFrame((f) => {
      if (f.op === 'message_create') handle(f.message)
    })
    let lastActive: string | null = null
    let lastThread: string | null = null
    let lastUnread = useStore.getState().unread
    let lastDms = useStore.getState().dms
    let lastThreads = useStore.getState().threads
    const offStore = useStore.subscribe((s) => {
      if (s.activeChannelId !== lastActive) {
        lastActive = s.activeChannelId
        if (lastActive) delete mentionCounts[lastActive]
      }
      if (s.activeThreadId !== lastThread) {
        lastThread = s.activeThreadId
        if (lastThread) delete mentionCounts[lastThread]
      }
      if (s.unread !== lastUnread || s.dms !== lastDms || s.threads !== lastThreads) {
        lastUnread = s.unread
        lastDms = s.dms
        lastThreads = s.threads
        updateBadge()
      }
    })
    const offMuted = useMuted.subscribe(updateBadge)
    const offBadgePref = usePrefs.subscribe((p, was) => p.taskbarBadge !== was.taskbarBadge && updateBadge())
    updateBadge()
    onReminder(remind)
    return () => {
      onReminder(null)
      offFrame()
      offStore()
      offMuted()
      offBadgePref()
      document.title = 'Lumen'
      setIconDot(false)
      desktop()?.setBadge?.(0)
    }
  }, [])
}

/** Number of unseen @mentions in a channel (for sidebar badges). */
export const mentionCount = (channelId: string) => mentionCounts[channelId] ?? 0
