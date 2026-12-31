import { pingsAll } from '../lib/everyone'
import { AlarmClock, AtSign, Bell, Bookmark, Check, CheckCheck, Hash, MessagesSquare, PanelRight, Pencil, PictureInPicture2, Star, Volume2, X } from 'lucide-react'
import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { markRead } from '../lib/actions'
import { removeBookmark, useBookmarks } from '../lib/bookmarks'
import { useDrafts } from '../lib/drafts'
import { markMentionsSeen, mentionEntry, removeMention, useMentionsInbox } from '../lib/mentionsInbox'
import type { MentionEntry } from '../lib/mentionsInbox'
import { mentions } from './Markdown'
import { openThread } from '../lib/threads'
import { useFavorites } from '../lib/favorites'
import { moveId, moveInScope, sortByOrder, useOrder } from '../lib/order'
import type { Fresh, Target } from '../lib/order'
import { useReorder } from '../lib/reorder'
import { useMuted } from '../lib/muted'
import { isIgnored } from '../lib/ignored'
import { QUICK_TITLES, useQuickList } from '../lib/quickList'
import type { QuickKind } from '../lib/quickList'
import { displayName } from '../lib/protocol'
import { useStore } from '../lib/store'
import { linkTarget } from '../lib/links'
import { useShallow } from 'zustand/react/shallow'
import { taskDone, taskKey, taskLines, useTasks } from '../lib/tasks'
import { useUi } from '../lib/ui'
import { dockChat, panelKey, popChat } from '../lib/dock'
import { isMobile } from '../lib/mobile'
import { stampOf } from './MessageItem'
import { dmTitle } from './DmList'
import { Modal, ModalHeader, hasOpenLayer, useMenuNav } from './Overlay'
import { dockFromList, dockable, useButtonDock } from './dockParts'

type Kind = QuickKind

/** Channels and DMs with unread messages, minus the muted ones (the bell in the chat header). */
const useActivityIds = () => {
  const unread = useStore((s) => s.unread)
  const muted = useMuted((s) => s.ids)
  return Object.keys(unread).filter((id) => unread[id] > 0 && !muted.includes(id))
}

/** Header bell: counts unread, not muted channels; click lists them. */
export function ActivityBell() {
  const set = useQuickList((s) => s.set)
  const spaces = useStore((s) => s.spaces)
  const dms = useStore((s) => s.dms)
  // Stale ids (deleted channels) don't count.
  const count = useActivityIds().filter((id) => dms[id] || spaces.some((sp) => sp.categories.some((c) => c.channels.some((ch) => ch.id === id)))).length
  const dockDrag = useButtonDock(panelKey('quick', 'activity'))
  return (
    <button
      {...dockDrag}
      title={count ? `Aktivität (${count} ungelesen)` : 'Aktivität'}
      aria-label={count ? `Aktivität, ${count} ungelesene Kanäle` : 'Aktivität'}
      onClick={() => set('activity')}
      className="lm-head-btn relative rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-2 hover:text-fg"
    >
      <Bell size={20} />
      {count > 0 && (
        <span className="lm-badge absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white tabular-nums">
          {count > 99 ? '99+' : count}
        </span>
      )}
    </button>
  )
}

/** Header @: messages that mention me; the badge counts the ones since the list was last opened. */
export function MentionsButton() {
  const set = useQuickList((s) => s.set)
  const unseen = useMentionsInbox(useShallow((s) => s.items.filter((e) => e.at > s.seenAt)))
  // Only places the list can show (not a space left since, or a thread that isn't loaded).
  const fresh = useStore((s) => unseen.filter((e) => linkTarget(s, e.channelId)).length)
  const dockDrag = useButtonDock(panelKey('quick', 'mentions'))
  return (
    <button
      {...dockDrag}
      title={fresh ? `Erwähnungen (${fresh} neu)` : 'Erwähnungen'}
      aria-label={fresh ? `Erwähnungen, ${fresh} neu` : 'Erwähnungen'}
      onClick={() => set('mentions')}
      className="lm-head-btn relative rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-2 hover:text-fg"
    >
      <AtSign size={20} />
      {fresh > 0 && (
        <span className="lm-badge absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white tabular-nums">
          {fresh > 99 ? '99+' : fresh}
        </span>
      )}
    </button>
  )
}

/** Alt+P: favourite channels. Alt+J: unsent drafts. Alt+T: open tasks. Each shortcut closes its own list again. */
const mac = /Mac|iPhone|iPad/.test(navigator.platform)

export function QuickListHost() {
  const kind = useQuickList((s) => s.kind)
  const set = useQuickList((s) => s.set)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // e.code, not e.key: with Alt held, macOS reports characters like "π" for Alt+P.
      const next: Kind | null = e.code === 'KeyP' ? 'favorites' : e.code === 'KeyJ' ? 'drafts' : e.code === 'KeyT' ? 'tasks' : null
      if (!next || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || e.defaultPrevented) return
      // On macOS Option+P/J/T type "π", "º" and "†" in a text field: leave those alone there, as Alt+R does.
      if (mac && (e.target as Element | null)?.closest?.('input, textarea, [contenteditable="true"]')) return
      if (useQuickList.getState().kind === next) set(null)
      else if (useUi.getState().settings || hasOpenLayer()) return
      else set(next)
      e.preventDefault()
    }
    // Ctrl+I: the mentions (as in Discord); in the message field only without a selection (Composer), in
    // other fields never.
    const onInbox = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'i' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.repeat || e.defaultPrevented) return
      const field = (e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable="true"]')
      if (field && !field.closest('.lm-composer')) return
      if (useQuickList.getState().kind || useUi.getState().settings || hasOpenLayer()) return
      set('mentions')
      e.preventDefault()
    }
    // Open, it closes again from anywhere: caught before the list's dialog keeps its keys to itself.
    const offInbox = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'i' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.repeat) return
      if (useQuickList.getState().kind !== 'mentions') return
      e.preventDefault()
      e.stopPropagation()
      set(null)
    }
    addEventListener('keydown', onKey)
    addEventListener('keydown', onInbox)
    addEventListener('keydown', offInbox, true)
    return () => (removeEventListener('keydown', onKey), removeEventListener('keydown', onInbox), removeEventListener('keydown', offInbox, true))
  }, [set])
  return kind ? <QuickList kind={kind} onClose={() => set(null)} /> : null
}

/** Lists with a personal order (this device): where it is kept and where new entries show up. Favourites keep
 * their own list order; the unread list follows the activity and has none. */
const ORDER: Partial<Record<Kind, { scope: string; fresh: Fresh }>> = {
  bookmarks: { scope: 'bookmarks', fresh: 'start' },
  tasks: { scope: 'tasks', fresh: 'start' },
  drafts: { scope: 'drafts', fresh: 'end' },
}

interface Entry {
  id: string
  title: string
  hint: string
  icon: ReactNode
  go: () => void
  /** A message to scroll to once the place is open (saved messages, tasks). */
  jump?: { channelId: string; messageId: string }
  /** Offers a way to drop the entry from the list. */
  remove?: () => void
}

function QuickList({ kind, onClose }: { kind: Kind; onClose: () => void }) {
  const title = QUICK_TITLES[kind]
  const key = panelKey('quick', kind)
  return (
    <Modal onClose={onClose} label={title}>
      <ModalHeader
        title={title}
        onClose={onClose}
        actions={
          !isMobile() && (
            <>
              <button type="button" className="lm-win-btn" title="Rechts andocken" aria-label="Rechts andocken" onClick={() => (onClose(), dockChat(key, 'right'))}>
                <PanelRight size={16} />
              </button>
              <button type="button" className="lm-win-btn" title="Als Fenster öffnen" aria-label="Als Fenster öffnen" onClick={() => (onClose(), popChat(key))}>
                <PictureInPicture2 size={16} />
              </button>
            </>
          )
        }
      />
      <QuickBody kind={kind} onPicked={onClose} />
    </Modal>
  )
}

/** A quick list docked or in a window (lib/dock panel "quick:<kind>"). */
export function QuickPanel({ kind }: { kind: Kind }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <QuickBody kind={kind} docked />
    </div>
  )
}

function QuickBody({ kind, onPicked, docked }: { kind: Kind; onPicked?: () => void; docked?: boolean }) {
  const spaces = useStore((s) => s.spaces)
  const dms = useStore((s) => s.dms)
  const me = useStore((s) => s.me)
  const favorites = useFavorites((s) => s.ids)
  const unreadIds = useActivityIds()
  const unread = useStore((s) => s.unread)
  const drafts = useDrafts((s) => s.drafts)
  const bookmarks = useBookmarks((s) => s.items)
  const messages = useStore((s) => s.messages)
  const taskState = useTasks((s) => s.done)
  const inbox = useMentionsInbox()
  const threads = useStore((s) => s.threads)
  // Opening the mentions clears their badge.
  useEffect(() => {
    if (kind !== 'mentions') return
    markMentionsSeen()
    return markMentionsSeen
  }, [kind])
  // Docked or in a window the list stays in view: what arrives there counts as seen too.
  const newest = inbox.items[0]?.at
  useEffect(() => {
    if (docked && kind === 'mentions' && newest) markMentionsSeen()
  }, [docked, kind, newest])
  const lists = useOrder((s) => s.lists)
  // Docked, the list doesn't take the focus from the composer when it shows.
  const nav = useMenuNav(!docked)

  // Every place that can hold a draft or a favourite, by id.
  const places = new Map<string, Omit<Entry, 'hint'> & { space?: string }>()
  for (const sp of spaces)
    for (const cat of sp.categories)
      for (const ch of cat.channels)
        places.set(ch.id, {
          id: ch.id,
          title: ch.name,
          space: sp.name,
          icon: ch.kind === 'text' ? <Hash size={18} /> : <Volume2 size={18} />,
          go: () => useUi.getState().openSpace(sp.id, ch.id),
        })
  for (const dm of Object.values(dms))
    places.set(dm.id, { id: dm.id, title: dmTitle(dm, me), space: 'Direktnachricht', icon: <Hash size={18} />, go: () => useUi.getState().openHome(dm.id) })
  for (const t of Object.values(threads))
    places.set(t.id, { id: t.id, title: t.name, space: spaces.find((sp) => sp.id === t.space_id)?.name, icon: <MessagesSquare size={18} />, go: () => openThread(t.id) })

  const entries: Entry[] = []
  if (kind === 'favorites') {
    for (const id of favorites) {
      const p = places.get(id)
      if (p) entries.push({ ...p, hint: p.space ?? '' })
    }
  } else if (kind === 'activity') {
    // As Discord's inbox "Ungelesen": how many are new, and a check to mark one read without opening it.
    for (const id of unreadIds) {
      const p = places.get(id)
      const n = unread[id] ?? 0
      if (p) entries.push({ ...p, hint: `${n > 99 ? '99+' : n} neu${p.space ? ` · ${p.space}` : ''}`, remove: () => markRead(id) })
    }
  } else if (kind === 'bookmarks') {
    for (const b of Object.values(bookmarks).sort((x, y) => y.savedAt - x.savedAt)) {
      const p = places.get(b.channelId)
      if (p)
        entries.push({
          ...p,
          id: b.messageId,
          title: b.author,
          icon: b.remindAt ? <AlarmClock size={18} /> : <Bookmark size={18} />,
          hint: `${b.remindAt ? `Erinnerung ${stampOf(b.remindAt)} · ` : ''}${p.title} · ${b.text}`,
          jump: { channelId: b.channelId, messageId: b.messageId },
          remove: () => removeBookmark(b.messageId),
        })
    }
  } else if (kind === 'mentions') {
    // The recorded ones, plus mentions in any history loaded on this device.
    const all = new Map<string, MentionEntry>(inbox.items.map((e) => [e.messageId, e]))
    if (me)
      for (const list of Object.values(messages))
        for (const m of list)
          if (m.author.id !== me.id && !isIgnored(m.author.id) && !all.has(m.id) && !inbox.dismissed.includes(m.id) && (mentions(m.content, me.username) || m.reply_to?.author.id === me.id || pingsAll(m)))
            all.set(m.id, mentionEntry(m))
    for (const e of [...all.values()].sort((x, y) => y.at - x.at).slice(0, 100)) {
      const p = places.get(e.channelId)
      if (p)
        entries.push({
          ...p,
          id: e.messageId,
          title: e.author,
          icon: <AtSign size={18} />,
          hint: `${stampOf(e.at)} · ${p.title} · ${e.text}`,
          jump: { channelId: e.channelId, messageId: e.messageId },
          remove: () => removeMention(e.messageId),
        })
    }
  } else if (kind === 'tasks') {
    // Only what is loaded on this device: every channel whose messages were fetched this session.
    const open: { at: number; entry: Entry }[] = []
    for (const [channelId, list] of Object.entries(messages)) {
      const p = places.get(channelId)
      if (!p) continue
      for (const m of list)
        for (const t of taskLines(m.content))
          if (!taskDone(taskState, taskKey(m.id, t.line, t.text), t.checked))
            open.push({
              at: m.created_at,
              entry: { ...p, id: taskKey(m.id, t.line, t.text), title: t.text, icon: <Check size={18} />, hint: `${p.title} · ${displayName(m.author)}`, jump: { channelId, messageId: m.id } },
            })
    }
    for (const o of open.sort((x, y) => y.at - x.at).slice(0, 100)) entries.push(o.entry)
  } else {
    for (const [id, text] of Object.entries(drafts)) {
      const p = places.get(id)
      if (p && text.trim()) entries.push({ ...p, icon: <Pencil size={18} />, hint: `${p.space ? `${p.space} · ` : ''}${[...text.trim().replace(/\s+/g, ' ')].slice(0, 80).join('')}` })
    }
  }

  const own = ORDER[kind]
  const shown = own ? sortByOrder(entries, (e) => e.id, lists[own.scope], own.fresh) : entries
  const ids = shown.map((e) => e.id)
  const onMove = (id: string, target: Target) => {
    if (kind === 'favorites') useFavorites.setState((s) => ({ ids: moveId(s.ids, id, target) }))
    else if (own) moveInScope(own.scope, ids, id, target)
  }
  const chatOf = (id: string) => {
    const e = shown.find((x) => x.id === id)
    return e?.jump?.channelId ?? e?.id
  }
  // Every row can be pulled into the middle to dock its chat; activity and mentions don't sort, so their rows drag on their own.
  const fixed = kind === 'activity' || kind === 'mentions'
  const sort = useReorder({ group: `quick:${kind}${docked ? ':dock' : ''}`, ids, onMove, onDock: dockFromList(chatOf), disabled: fixed })

  const open = (e: Entry) => {
    onPicked?.()
    // A saved message or task: the chat that opens (or is open already) scrolls to it.
    if (e.jump) useUi.getState().setPendingJump(e.jump)
    e.go()
    if (!e.jump && kind !== 'activity') useUi.getState().requestFocus({ kind: 'composer', channelId: e.id })
  }
  return (
    <>
      <div {...nav} className={docked ? 'min-h-0 flex-1 overflow-y-auto px-2 py-2 outline-none' : 'max-h-[50vh] overflow-y-auto px-3 pb-4 outline-none'}>
        {entries.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-muted">
            {kind === 'favorites' ? <Star size={26} className="text-faint" /> : kind === 'activity' ? <Bell size={26} className="text-faint" /> : kind === 'bookmarks' ? <Bookmark size={26} className="text-faint" /> : kind === 'tasks' ? <Check size={26} className="text-faint" /> : kind === 'mentions' ? <AtSign size={26} className="text-faint" /> : <Pencil size={26} className="text-faint" />}
            <p>
              {
                {
                  favorites: 'Noch keine Favoriten. Rechtsklick auf einen Kanal, dann „Zu Favoriten hinzufügen“.',
                  drafts: 'Keine Entwürfe. Fang eine Nachricht an und wechsle den Kanal, dann taucht sie hier auf.',
                  activity: 'Alles gelesen. Stummgeschaltete Kanäle erscheinen hier nicht.',
                  bookmarks: 'Noch nichts gemerkt. Das Lesezeichen an einer Nachricht merkt sie dir, nur auf diesem Gerät.',
                  tasks: 'Alles erledigt. Schreibe „[ ] “ und dahinter die Aufgabe, dann taucht sie hier auf.',
                  mentions: 'Noch keine Erwähnungen. Wenn dich jemand @erwähnt oder dir antwortet, taucht die Nachricht hier auf (nur auf diesem Gerät).',
                }[kind]
              }
            </p>
          </div>
        ) : (
          <>
          {kind === 'activity' && entries.length > 1 && (
            <div className="flex justify-end px-1 pb-1">
              <button data-nav-skip onClick={() => unreadIds.forEach(markRead)} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-surface-2 hover:text-fg">
                <CheckCheck size={14} /> Alle als gelesen markieren
              </button>
            </div>
          )}
          {shown.map((e) => (
            <div key={e.id} {...sort.item(e.id)} className="flex items-center">
              <button
                onClick={() => open(e)}
                {...(fixed ? dockable(chatOf(e.id), { after: onPicked }) : {})}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2.5 py-2 text-left text-muted outline-none transition-colors hover:bg-surface-2 hover:text-fg focus-visible:bg-accent-soft focus-visible:text-fg"
              >
                <span className="shrink-0 text-faint">{e.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium text-fg">{e.title}</span>
                  <span className="block truncate text-xs text-faint">{e.hint}</span>
                </span>
              </button>
              {e.remove && (
                <button
                  data-nav-skip
                  onClick={(ev) => {
                    // The row goes away: the focus moves on to the next one (or the one before), not to the page.
                    const row = ev.currentTarget.parentElement
                    const next = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLElement>('button')
                    e.remove?.()
                    next?.focus({ preventScroll: true })
                  }}
                  title={kind === 'activity' ? 'Als gelesen markieren' : kind === 'mentions' ? 'Aus der Liste entfernen' : 'Aus Gemerkt entfernen'}
                  aria-label={kind === 'activity' ? `${e.title} als gelesen markieren` : undefined}
                  className="ml-1 shrink-0 rounded-md p-1.5 text-faint hover:bg-surface-2 hover:text-fg"
                >
                  {kind === 'activity' ? <Check size={16} /> : <X size={16} />}
                </button>
              )}
            </div>
          ))}
          </>
        )}
      </div>
    </>
  )
}
