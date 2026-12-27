import { Ban, Check, MessageCircle, MoreVertical, Search, UserMinus, UserPlus, Users, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { acceptFriend, addFriend, blockUser, openDm, removeFriend, unblockUser } from '../lib/actions'
import { isDemoMode } from '../lib/connection'
import type { Friend } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { STATUS_LABEL, UserAvatar } from './Avatar'
import { Badge } from './DmList'
import { ConfirmDialog, Floating, MenuItem, anchorOf, menuClass } from './Overlay'
import type { Anchor } from './Overlay'

type Tab = 'online' | 'all' | 'pending' | 'blocked' | 'add'

const TABS: [Tab, string][] = [
  ['online', 'Online'],
  ['all', 'Alle'],
  ['pending', 'Ausstehend'],
  ['blocked', 'Blockiert'],
]

export function FriendsPage() {
  const [tab, setTab] = useState<Tab>('online')
  const [query, setQuery] = useState('')
  const friends = useStore(useShallow((s) => Object.values(s.friends)))
  const presences = useStore((s) => s.presences)
  const pendingCount = friends.filter((f) => f.kind === 'incoming').length

  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    return friends
      .filter((f) => {
        if (tab === 'online') return f.kind === 'friend' && (presences[f.user.id]?.status ?? 'offline') !== 'offline'
        if (tab === 'all') return f.kind === 'friend'
        if (tab === 'pending') return f.kind === 'incoming' || f.kind === 'outgoing'
        if (tab === 'blocked') return f.kind === 'blocked'
        return false
      })
      .filter((f) => !q || f.user.username.toLowerCase().includes(q) || (f.user.display_name ?? '').toLowerCase().includes(q))
      .sort((a, b) => (a.kind === b.kind ? displayName(a.user).localeCompare(displayName(b.user)) : a.kind === 'incoming' ? -1 : 1))
  }, [friends, presences, tab, query])

  const heading =
    tab === 'online' ? 'Online' : tab === 'all' ? 'Alle Freunde' : tab === 'pending' ? 'Ausstehend' : 'Blockiert'

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-surface">
      <header className="glass flex h-12 shrink-0 items-center gap-2 border-b border-line px-4 shadow-sm">
        <Users size={20} className="text-faint" />
        <h1 className="mr-2 font-display font-semibold">Freunde</h1>
        <div className="h-6 w-px bg-line" />
        <nav className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-[15px] font-medium transition-colors ${
                tab === id ? 'bg-surface-2 text-fg' : 'text-muted hover:bg-surface-2/60 hover:text-fg'
              }`}
            >
              {label}
              {id === 'pending' && pendingCount > 0 && <Badge count={pendingCount} />}
            </button>
          ))}
          <button
            onClick={() => setTab('add')}
            className={`ml-1 shrink-0 rounded-md px-2.5 py-1 text-[15px] font-semibold transition-colors ${
              tab === 'add' ? 'bg-transparent text-success' : 'bg-success text-white hover:brightness-110'
            }`}
          >
            Freund hinzufügen
          </button>
        </nav>
      </header>

      {tab === 'add' ? (
        <AddFriend />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-6 pt-4">
          <div className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-1.5 focus-within:ring-2 focus-within:ring-accent/40">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Suchen"
              className="min-w-0 flex-1 bg-transparent py-0.5 outline-none placeholder:text-faint"
            />
            {query ? (
              <button onClick={() => setQuery('')} className="text-faint hover:text-fg">
                <X size={18} />
              </button>
            ) : (
              <Search size={18} className="text-faint" />
            )}
          </div>
          <h2 className="mt-5 mb-2 text-[11px] font-bold uppercase tracking-wider text-faint">
            {heading} — {list.length}
          </h2>
          <div className="min-h-0 flex-1 overflow-y-auto pb-6">
            {list.length === 0 ? (
              <Empty tab={tab} filtered={!!query} />
            ) : (
              list.map((f) => <FriendRow key={f.user.id} friend={f} />)
            )}
          </div>
        </div>
      )}
    </main>
  )
}

function Empty({ tab, filtered }: { tab: Tab; filtered: boolean }) {
  const text = filtered
    ? 'Niemand passt zu deiner Suche.'
    : tab === 'online'
      ? 'Gerade ist niemand online. Schau später nochmal vorbei!'
      : tab === 'all'
        ? 'Noch keine Freunde. Füge jemanden über seinen Benutzernamen hinzu.'
        : tab === 'pending'
          ? 'Keine offenen Freundschaftsanfragen.'
          : 'Du hast niemanden blockiert.'
  const emoji = tab === 'blocked' ? '🛡️' : tab === 'pending' ? '📬' : tab === 'online' ? '🌙' : '👋'
  return (
    <div className="grid h-full min-h-[260px] place-items-center text-center">
      <div>
        <div className="mb-3 text-6xl opacity-80">{emoji}</div>
        <p className="text-muted">{text}</p>
      </div>
    </div>
  )
}

function RoundButton({ title, onClick, children, tone = 'default' }: { title: string; onClick: (el: HTMLElement) => void; children: ReactNode; tone?: 'default' | 'success' | 'danger' }) {
  const hover = tone === 'success' ? 'hover:text-success' : tone === 'danger' ? 'hover:text-danger' : 'hover:text-fg'
  return (
    <button
      title={title}
      onClick={(e) => {
        e.stopPropagation()
        onClick(e.currentTarget)
      }}
      className={`grid h-9 w-9 place-items-center rounded-full bg-surface-2 text-muted transition-colors group-hover:bg-app/60 ${hover}`}
    >
      {children}
    </button>
  )
}

function FriendRow({ friend: f }: { friend: Friend }) {
  const presence = useStore((s) => s.presences[f.user.id])
  const status = presence?.status ?? 'offline'
  const [menu, setMenu] = useState<Anchor | null>(null)
  const [confirm, setConfirm] = useState<'remove' | 'block' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { openPopout, openHome } = useUi.getState()

  const run = (fn: () => Promise<unknown>) => {
    setError(null)
    fn().catch((e) => setError(e instanceof Error ? e.message : 'Fehler'))
  }
  const message = () =>
    run(async () => {
      const dm = await openDm([f.user.id])
      openHome(dm.id)
    })

  const sub =
    f.kind === 'incoming'
      ? 'Eingehende Freundschaftsanfrage'
      : f.kind === 'outgoing'
        ? 'Ausgehende Freundschaftsanfrage'
        : f.kind === 'blocked'
          ? 'Blockiert'
          : presence?.custom_status || STATUS_LABEL[status]

  return (
    <div
      onClick={(e) => (f.kind === 'friend' ? message() : openPopout(f.user.id, e.currentTarget.querySelector('[data-avatar]') ?? e.currentTarget))}
      className="group -mx-2 flex cursor-pointer items-center gap-3 rounded-lg border-t border-line px-2 py-2.5 transition-colors first:border-t-transparent hover:border-transparent hover:bg-surface-2 [&:hover+div]:border-transparent"
    >
      <div data-avatar>
        <UserAvatar user={f.user} size={36} showStatus={f.kind === 'friend'} ring="border-app" />
      </div>
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-baseline gap-1.5">
          <span className="truncate font-semibold">{displayName(f.user)}</span>
          <span className="hidden truncate text-sm text-faint group-hover:inline">@{f.user.username}</span>
        </div>
        <div className="truncate text-xs text-muted">{error ? <span className="text-danger">{error}</span> : sub}</div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {f.kind === 'friend' && (
          <>
            <RoundButton title="Nachricht" onClick={message}>
              <MessageCircle size={18} />
            </RoundButton>
            <RoundButton title="Mehr" onClick={(el) => setMenu(anchorOf(el))}>
              <MoreVertical size={18} />
            </RoundButton>
          </>
        )}
        {f.kind === 'incoming' && (
          <>
            <RoundButton title="Annehmen" tone="success" onClick={() => run(() => acceptFriend(f.user.id))}>
              <Check size={18} />
            </RoundButton>
            <RoundButton title="Ablehnen" tone="danger" onClick={() => run(() => removeFriend(f.user.id))}>
              <X size={18} />
            </RoundButton>
          </>
        )}
        {f.kind === 'outgoing' && (
          <RoundButton title="Anfrage zurückziehen" tone="danger" onClick={() => run(() => removeFriend(f.user.id))}>
            <X size={18} />
          </RoundButton>
        )}
        {f.kind === 'blocked' && (
          <RoundButton title="Blockierung aufheben" tone="danger" onClick={() => run(() => unblockUser(f.user.id))}>
            <UserMinus size={18} />
          </RoundButton>
        )}
      </div>
      {menu && (
        <Floating anchor={menu} side="bottom" align="end" onClose={() => setMenu(null)}>
          <div className={menuClass} onClick={(e) => e.stopPropagation()}>
            <MenuItem icon={<UserPlus size={15} />} label="Profil anzeigen" onClick={() => (setMenu(null), useUi.getState().openProfile(f.user.id))} />
            <MenuItem icon={<UserMinus size={15} />} label="Freund entfernen" danger onClick={() => (setMenu(null), setConfirm('remove'))} />
            <MenuItem icon={<Ban size={15} />} label="Blockieren" danger onClick={() => (setMenu(null), setConfirm('block'))} />
          </div>
        </Floating>
      )}
      {confirm && (
        <div onClick={(e) => e.stopPropagation()}>
          <ConfirmDialog
            title={`${displayName(f.user)} ${confirm === 'remove' ? 'entfernen' : 'blockieren'}`}
            confirmLabel={confirm === 'remove' ? 'Freund entfernen' : 'Blockieren'}
            onConfirm={() => (confirm === 'remove' ? removeFriend(f.user.id) : blockUser(f.user))}
            onClose={() => setConfirm(null)}
          >
            {confirm === 'remove' ? (
              <>
                Willst du <strong className="text-fg">{displayName(f.user)}</strong> wirklich aus deiner Freundesliste entfernen?
              </>
            ) : (
              'Blockierte Nutzer können dir keine Nachrichten schicken. Die Freundschaft wird dabei entfernt.'
            )}
          </ConfirmDialog>
        </div>
      )}
    </div>
  )
}

function AddFriend() {
  const [name, setName] = useState('')
  const [state, setState] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    const username = name.trim().replace(/^@/, '')
    if (!username) return
    setBusy(true)
    setState(null)
    try {
      const f = await addFriend(username)
      setState({
        ok: true,
        text: f.kind === 'friend' ? `Ihr seid jetzt befreundet mit ${displayName(f.user)}! 🎉` : `Deine Freundschaftsanfrage an ${displayName(f.user)} wurde gesendet.`,
      })
      setName('')
    } catch (e) {
      setState({ ok: false, text: e instanceof Error ? e.message : 'Das hat nicht geklappt.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="border-b border-line px-6 py-5">
      <h2 className="font-display text-lg font-bold">Freund hinzufügen</h2>
      <p className="mt-1 text-sm text-muted">Du kannst Freunde über ihren Lumen-Benutzernamen hinzufügen.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className={`mt-4 flex items-center gap-2 rounded-card border bg-app/40 p-2 pl-4 transition-colors focus-within:border-accent ${
          state ? (state.ok ? 'border-success' : 'border-danger') : 'border-line'
        }`}
      >
        <input
          autoFocus
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setState(null)
          }}
          maxLength={32}
          placeholder="Gib einen Benutzernamen ein"
          className="min-w-0 flex-1 bg-transparent py-1.5 outline-none placeholder:text-faint"
        />
        <button
          disabled={!name.trim() || busy || isDemoMode()}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-40"
        >
          Freundschaftsanfrage senden
        </button>
      </form>
      {state && <p className={`mt-2 text-sm ${state.ok ? 'text-success' : 'text-danger'}`}>{state.text}</p>}
      {isDemoMode() && <p className="mt-2 text-sm text-faint">Im Vorschau-Modus kannst du keine Anfragen senden.</p>}
    </div>
  )
}
