import { AtSign, Hash, Search, Settings, Smile, StickyNote, Users, Volume2 } from 'lucide-react'
import { dockable } from './dockParts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { openDm } from '../lib/actions'
import { ACTIVE_PANEL, DMS_PANEL, EMOJI_PANEL, FRIENDS_PANEL, NOTES_PANEL, dockChat, popChat } from '../lib/dock'
import type { DockSide } from '../lib/dock'
import { isMobile } from '../lib/mobile'
import { EASE, play, springFrames, stagger } from '../lib/anim'
import { displayName } from '../lib/protocol'
import { foldText } from '../lib/search'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { create } from 'zustand'
import { UserAvatar } from './Avatar'
import { GroupIcon, dmTitle, Badge } from './DmList'
import { Modal } from './Overlay'

/** "recent" (Alt+R) starts with the last six different places instead of the full list. */
export const useSwitcher = create<{ open: boolean; recent: boolean; set: (open: boolean, recent?: boolean) => void }>((set) => ({
  open: false,
  recent: false,
  set: (open, recent = false) => set({ open, recent }),
}))

/** Option+letter types characters on macOS: there Alt+R stays text input inside fields. */
const mac = /Mac|iPhone|iPad/.test(navigator.platform)

interface Item {
  key: string
  label: string
  /** Extra text that also matches (username, space name). */
  alt: string
  hint?: string
  icon: ReactNode
  unread: number
  kind: 'channel' | 'dm' | 'user' | 'tool'
  go: () => void
  /** Opens it docked at a side, or as a window for null (text channels and conversations only). */
  dock?: (side: DockSide | null) => void
  /** The chat it is, when there is one already: the row can then be pulled out to dock it (dockable). */
  chat?: string
}

/** Lower is better; null = no match. Prefix beats word start beats substring. */
function score(item: Item, q: string): number | null {
  if (!q) return 0
  const hay = [foldText(item.label), foldText(item.alt)]
  let best: number | null = null
  for (const h of hay) {
    const i = h.indexOf(q)
    if (i < 0) continue
    const s = i === 0 ? 0 : /[\s\-_.]/.test(h[i - 1]) ? 1 : 2
    best = best === null ? s : Math.min(best, s)
  }
  return best
}

/** Ctrl+K: jump to any channel, conversation or friend. */
export function QuickSwitcherHost() {
  const open = useSwitcher((s) => s.open)
  const set = useSwitcher((s) => s.set)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A held key must not flip the switcher open and shut again and again.
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !e.repeat && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        set(!useSwitcher.getState().open)
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.repeat && e.code === 'KeyR') {
        const t = e.target as HTMLElement | null
        if (mac && t?.closest('input, textarea, [contenteditable="true"]')) return
        e.preventDefault()
        const s = useSwitcher.getState()
        set(!(s.open && s.recent), true)
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [set])
  const recent = useSwitcher((s) => s.recent)
  return open ? <QuickSwitcher key={String(recent)} recent={recent} onClose={() => set(false)} /> : null
}

/** Keys (channel or DM id) of the last six different places, newest first, without the current one. */
function recentKeys(): string[] {
  const { back, view } = useUi.getState()
  const keyOf = (v: typeof view) => (v.kind === 'home' ? v.dmId : v.channelId)
  const out: string[] = []
  const here = keyOf(view)
  for (let i = back.length - 1; i >= 0 && out.length < 6; i--) {
    const k = keyOf(back[i])
    if (k && k !== here && !out.includes(k)) out.push(k)
  }
  return out
}

function QuickSwitcher({ onClose, recent }: { onClose: () => void; recent: boolean }) {
  const [q, setQ] = useState('')
  // The selected row by key: an unread message re-sorts the list, and Enter has to open what is highlighted.
  const [selKey, setSelKey] = useState<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const spaces = useStore((s) => s.spaces)
  const dms = useStore((s) => s.dms)
  const friends = useStore((s) => s.friends)
  const unread = useStore((s) => s.unread)
  const me = useStore((s) => s.me)

  const items = useMemo<Item[]>(() => {
    const ui = useUi.getState()
    const out: Item[] = []
    for (const sp of spaces)
      for (const cat of sp.categories)
        for (const ch of cat.channels)
          out.push({
            key: ch.id,
            label: ch.name,
            alt: `${sp.name} ${cat.name}`,
            hint: `${cat.name} · ${sp.name}`,
            icon: ch.kind === 'text' ? <Hash size={18} /> : <Volume2 size={18} />,
            unread: unread[ch.id] ?? 0,
            kind: 'channel',
            go: () => ui.openSpace(sp.id, ch.id),
            dock: ch.kind === 'text' ? (side) => (side ? dockChat(ch.id, side) : popChat(ch.id)) : undefined,
            chat: ch.kind === 'text' ? ch.id : undefined,
          })
    const dmUsers = new Set<string>()
    for (const dm of Object.values(dms).sort((a, b) => (b.last_message_at ?? 0) - (a.last_message_at ?? 0))) {
      if (dm.kind === 'dm' && dm.recipients[0]) dmUsers.add(dm.recipients[0].id)
      const other = dm.kind === 'dm' ? dm.recipients[0] : undefined
      out.push({
        key: dm.id,
        label: dmTitle(dm, me),
        alt: dm.recipients.map((r) => r.username).join(' '),
        hint: other ? other.username : `${dm.recipients.length + 1} Mitglieder`,
        icon: other ? <UserAvatar user={other} size={22} /> : <GroupIcon dm={dm} size={22} />,
        unread: unread[dm.id] ?? 0,
        kind: 'dm',
        go: () => ui.openHome(dm.id),
        dock: (side) => (side ? dockChat(dm.id, side) : popChat(dm.id)),
        chat: dm.id,
      })
    }
    for (const f of Object.values(friends)) {
      if (f.kind !== 'friend' || dmUsers.has(f.user.id)) continue
      out.push({
        key: f.user.id,
        label: displayName(f.user),
        alt: f.user.username,
        hint: f.user.username,
        icon: <UserAvatar user={f.user} size={22} />,
        unread: 0,
        kind: 'user',
        go: () =>
          void openDm([f.user.id])
            .then((dm) => useUi.getState().openHome(dm.id))
            .catch(() => {}),
        dock: (side) =>
          void openDm([f.user.id])
            .then((dm) => (side ? dockChat(dm.id, side) : popChat(dm.id)))
            .catch(() => {}),
      })
    }
    // Windows of their own (only found by typing, the empty list stays chats): open as a window, Alt+arrows dock.
    const tools: [string, string, string, typeof Hash][] = [
      [NOTES_PANEL, 'Notizzettel', 'notizen notiz entwurf', StickyNote],
      [EMOJI_PANEL, 'Emojis anheften', 'emoji smiley', Smile],
      ['settings:appearance', 'Einstellungen als Fenster', 'optionen settings', Settings],
      [FRIENDS_PANEL, 'Freunde', 'friends', Users],
      [ACTIVE_PANEL, 'Gerade aktiv', 'aktiv sprachkanal voice wer ist da', Volume2],
      [DMS_PANEL, 'Direktnachrichten', 'dms nachrichten', AtSign],
    ]
    if (!isMobile())
      for (const [key, label, alt, Icon] of tools)
        out.push({ key, label, alt, hint: 'Fenster', icon: <Icon size={18} />, unread: 0, kind: 'tool', go: () => popChat(key), dock: (side) => (side ? dockChat(key, side) : popChat(key)), chat: key })
    return out
  }, [spaces, dms, friends, unread, me])

  const results = useMemo(() => {
    let query = foldText(q.trim())
    let only: Item['kind'][] | null = null
    if (query.startsWith('#') || query.startsWith('!')) {
      only = ['channel']
      query = query.slice(1).trim()
    } else if (query.startsWith('@')) {
      only = ['dm', 'user']
      query = query.slice(1).trim()
    }
    const scored = items
      .filter((i) => (only ? only.includes(i.kind) : i.kind !== 'tool' || query))
      .map((i) => ({ i, s: score(i, query) }))
      .filter((x): x is { i: Item; s: number } => x.s !== null)
    // Without a query: unread first, then conversations, then the rest.
    if (!query && recent) {
      const keys = recentKeys()
      // Alt+R with # or @ typed: still only channels or only people.
      return keys.map((k) => items.find((i) => i.key === k)).filter((i): i is Item => !!i && (!only || only.includes(i.kind)))
    }
    if (!query) scored.sort((a, b) => (b.i.unread > 0 ? 1 : 0) - (a.i.unread > 0 ? 1 : 0))
    else scored.sort((a, b) => a.s - b.s || b.i.unread - a.i.unread)
    return scored.slice(0, 50).map((x) => x.i)
  }, [items, q, recent])

  const found = results.findIndex((r) => r.key === selKey)
  const sel = found < 0 ? 0 : found
  const setSel = (i: number) => setSelKey(results[i]?.key ?? null)
  useEffect(() => setSelKey(null), [q])
  useEffect(() => {
    list.current?.querySelector(`[data-idx="${sel}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  // The selection is one marker that glides from row to row (FLIP), instead of a background per row.
  const marker = useRef<HTMLDivElement>(null)
  const lastBox = useRef<{ y: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const row = list.current?.querySelector<HTMLElement>(`[data-idx="${sel}"]`)
    const m = marker.current
    if (!m) return
    if (!row) {
      m.style.opacity = '0'
      lastBox.current = null
      return
    }
    const y = row.offsetTop
    const h = row.offsetHeight
    const prev = lastBox.current
    lastBox.current = { y, h }
    m.style.opacity = '1'
    m.style.transform = `translateY(${y}px)`
    m.style.height = `${h}px`
    if (prev && (prev.y !== y || prev.h !== h)) {
      const { frames, duration } = springFrames((t) => ({ transform: `translateY(${prev.y + (y - prev.y) * t}px)`, height: `${prev.h + (h - prev.h) * t}px` }), { stiffness: 520, damping: 34 })
      play(m, frames, { duration, easing: 'linear', key: 'marker' })
    }
  }, [sel, results])

  // The hits at opening fall into place one after the other.
  useEffect(() => {
    const rows = list.current?.querySelectorAll('[data-idx]')
    if (rows) stagger(rows, [{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { step: 22, max: 9, delay: 90, duration: 300, easing: EASE.out })
  }, [])

  const choose = (item: Item | undefined, side?: DockSide | null) => {
    if (!item) return
    onClose()
    // Shift+Enter or middle click: as a window; Ctrl+Enter: docked on the right (not on phones).
    if (side !== undefined && item.dock && !isMobile()) item.dock(side)
    else item.go()
  }

  return (
    <Modal onClose={onClose} label="Schnellwechsel" className="max-w-xl" fx="drop">
      <div className="p-4">
        <div className="mb-1 text-center font-display text-lg font-bold">{recent ? 'Zuletzt geöffnet' : 'Wohin soll es gehen?'}</div>
        <p className="mb-3 text-center text-xs text-muted">
          Tipp: <span className="lm-kbd">#</span> nur Kanäle, <span className="lm-kbd">@</span> nur Personen
          <span className="hidden md:inline">
            {' · '}
            <span className="lm-kbd">Shift ↵</span> als Fenster, <span className="lm-kbd">Strg ↵</span> angedockt
          </span>
        </p>
        <div className="relative">
          <Search size={18} className="absolute top-1/2 left-3.5 -translate-y-1/2 text-faint" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                if (!results.length) return
                setSel((sel + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
              } else if (e.key === 'Enter') {
                e.preventDefault()
                choose(results[sel], e.shiftKey ? null : e.ctrlKey || e.metaKey ? 'right' : undefined)
              }
            }}
            placeholder="Kanal, Unterhaltung oder Freund suchen"
            className="w-full rounded-xl border border-line bg-app/70 py-3 pr-3 pl-11 text-[16px] outline-none transition-[border-color,box-shadow] placeholder:text-faint focus:border-accent/60 focus:shadow-glow"
          />
        </div>
        <div ref={list} className="relative mt-3 max-h-[min(50vh,420px)] overflow-y-auto">
          <div ref={marker} aria-hidden className="pointer-events-none absolute right-0 left-0 rounded-lg bg-accent-soft opacity-0" style={{ top: 0, height: 0 }} />
          {results.length === 0 && (
            <p className="py-8 text-center text-sm text-muted">
              {recent && !q.trim() ? 'Wechsle den Kanal, um ihn hier wiederzufinden.' : 'Nichts gefunden.'}
            </p>
          )}
          {results.map((r, i) => (
            <button
              key={r.key}
              {...dockable(r.chat, { after: onClose })}
              data-idx={i}
              onMouseMove={() => setSel(i)}
              onClick={() => choose(r)}
              onMouseDown={(e) => e.button === 1 && e.preventDefault()}
              onAuxClick={(e) => e.button === 1 && (e.preventDefault(), choose(r, null))}
              className={`relative flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                i === sel ? 'text-fg' : 'text-muted'
              }`}
            >
              <span className={`grid w-6 shrink-0 place-items-center ${i === sel ? 'text-accent' : 'text-faint'}`}>{r.icon}</span>
              <span className={`min-w-0 truncate ${r.unread ? 'font-semibold text-fg' : ''}`}>{r.label}</span>
              {r.hint && <span className="min-w-0 truncate text-xs text-faint">{r.hint}</span>}
              <span className="ml-auto flex shrink-0 items-center gap-2">
                {r.unread > 0 && <Badge count={r.unread} />}
                {i === sel && <span className="lm-kbd">↵</span>}
              </span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  )
}
