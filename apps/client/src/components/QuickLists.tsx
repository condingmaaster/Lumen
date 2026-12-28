import { Bell, Hash, Pencil, Star, Volume2 } from 'lucide-react'
import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { create } from 'zustand'
import { useDrafts } from '../lib/drafts'
import { useFavorites } from '../lib/favorites'
import { useMuted } from '../lib/muted'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { dmTitle } from './DmList'
import { Modal, ModalHeader, hasOpenLayer, useMenuNav } from './Overlay'

type Kind = 'favorites' | 'drafts' | 'activity'

const useQuickList = create<{ kind: Kind | null; set: (k: Kind | null) => void }>((set) => ({ kind: null, set: (kind) => set({ kind }) }))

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
  return (
    <button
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

/** Alt+P: favourite channels. Alt+J: unsent drafts. Each shortcut closes its own list again. */
const mac = /Mac|iPhone|iPad/.test(navigator.platform)

export function QuickListHost() {
  const kind = useQuickList((s) => s.kind)
  const set = useQuickList((s) => s.set)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // e.code, not e.key: with Alt held, macOS reports characters like "π" for Alt+P.
      const next: Kind | null = e.code === 'KeyP' ? 'favorites' : e.code === 'KeyJ' ? 'drafts' : null
      if (!next || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || e.defaultPrevented) return
      // On macOS Option+P/J type "π" and "º" in a text field: leave those alone there, as Alt+R does.
      if (mac && (e.target as Element | null)?.closest?.('input, textarea, [contenteditable="true"]')) return
      if (useQuickList.getState().kind === next) set(null)
      else if (useUi.getState().settings || hasOpenLayer()) return
      else set(next)
      e.preventDefault()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [set])
  return kind ? <QuickList kind={kind} onClose={() => set(null)} /> : null
}

interface Entry {
  id: string
  title: string
  hint: string
  icon: ReactNode
  go: () => void
}

function QuickList({ kind, onClose }: { kind: Kind; onClose: () => void }) {
  const spaces = useStore((s) => s.spaces)
  const dms = useStore((s) => s.dms)
  const me = useStore((s) => s.me)
  const favorites = useFavorites((s) => s.ids)
  const unreadIds = useActivityIds()
  const drafts = useDrafts((s) => s.drafts)
  const nav = useMenuNav()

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

  const entries: Entry[] = []
  if (kind === 'favorites') {
    for (const id of favorites) {
      const p = places.get(id)
      if (p) entries.push({ ...p, hint: p.space ?? '' })
    }
  } else if (kind === 'activity') {
    for (const id of unreadIds) {
      const p = places.get(id)
      if (p) entries.push({ ...p, hint: p.space ?? '' })
    }
  } else {
    for (const [id, text] of Object.entries(drafts)) {
      const p = places.get(id)
      if (p && text.trim()) entries.push({ ...p, icon: <Pencil size={18} />, hint: `${p.space ? `${p.space} · ` : ''}${text.trim().replace(/\s+/g, ' ').slice(0, 80)}` })
    }
  }

  const open = (e: Entry) => {
    onClose()
    e.go()
    if (kind !== 'activity') useUi.getState().requestFocus({ kind: 'composer', channelId: e.id })
  }
  const title = kind === 'favorites' ? 'Favoriten' : kind === 'activity' ? 'Ungelesen' : 'Entwürfe'

  return (
    <Modal onClose={onClose} label={title}>
      <ModalHeader title={title} onClose={onClose} />
      <div {...nav} className="max-h-[50vh] overflow-y-auto px-3 pb-4 outline-none">
        {entries.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-muted">
            {kind === 'favorites' ? <Star size={26} className="text-faint" /> : kind === 'activity' ? <Bell size={26} className="text-faint" /> : <Pencil size={26} className="text-faint" />}
            <p>
              {kind === 'favorites'
                ? 'Noch keine Favoriten. Rechtsklick auf einen Kanal, dann „Zu Favoriten hinzufügen“.'
                : kind === 'activity'
                  ? 'Alles gelesen. Stummgeschaltete Kanäle erscheinen hier nicht.'
                  : 'Keine Entwürfe. Fang eine Nachricht an und wechsle den Kanal, dann taucht sie hier auf.'}
            </p>
          </div>
        ) : (
          entries.map((e) => (
            <button
              key={e.id}
              onClick={() => open(e)}
              className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-muted outline-none transition-colors hover:bg-surface-2 hover:text-fg focus-visible:bg-accent-soft focus-visible:text-fg"
            >
              <span className="shrink-0 text-faint">{e.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium text-fg">{e.title}</span>
                <span className="block truncate text-xs text-faint">{e.hint}</span>
              </span>
            </button>
          ))
        )}
      </div>
    </Modal>
  )
}
