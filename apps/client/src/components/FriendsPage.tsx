import { Ban, Check, MessageCircle, MoreVertical, PanelRight, PictureInPicture2, Search, UserMinus, UserPlus, Users, Volume2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { acceptFriend, addFriend, blockUser, openDm, removeFriend, unblockUser } from '../lib/actions'
import { isDemoMode } from '../lib/connection'
import type { Friend } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { useFriendNicks } from '../lib/friendNicks'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { ACTIVE_PANEL, FRIENDS_PANEL, dockChat, popChat } from '../lib/dock'
import { foldText } from '../lib/search'
import { STATUS_LABEL, UserAvatar } from './Avatar'
import { Badge } from './DmList'
import { MobileBack } from './MobileBack'
import { ConfirmDialog, Floating, MenuItem, MenuPanel, anchorOf, useContextMenu } from './Overlay'
import { UserMenuItems } from './UserMenu'
import { dmKeyOf, dockable } from './dockParts'
import type { Anchor } from './Overlay'

type Tab = 'online' | 'offline' | 'all' | 'pending' | 'blocked' | 'add'

const TABS: [Tab, string][] = [
  ['online', 'Online'],
  ['offline', 'Offline'],
  ['all', 'Alle'],
  ['pending', 'Ausstehend'],
  ['blocked', 'Blockiert'],
]

/** The friends page; docked or in a window (lib/dock "friends:all") it drops its own title and the side column. */
export function FriendsPage({ docked }: { docked?: boolean }) {
  const [tab, setTab] = useState<Tab>('online')
  const [query, setQuery] = useState('')
  const friends = useStore(useShallow((s) => Object.values(s.friends)))
  const presences = useStore((s) => s.presences)
  const friendNicks = useFriendNicks((f) => f.nicks)
  const pendingCount = friends.filter((f) => f.kind === 'incoming').length

  const list = useMemo(() => {
    const q = foldText(query.trim())
    return friends
      .filter((f) => {
        if (tab === 'online') return f.kind === 'friend' && (presences[f.user.id]?.status ?? 'offline') !== 'offline'
        if (tab === 'offline') return f.kind === 'friend' && (presences[f.user.id]?.status ?? 'offline') === 'offline'
        if (tab === 'all') return f.kind === 'friend'
        if (tab === 'pending') return f.kind === 'incoming' || f.kind === 'outgoing'
        if (tab === 'blocked') return f.kind === 'blocked'
        return false
      })
      .filter((f) => !q || foldText(f.user.username).includes(q) || foldText(f.user.display_name ?? '').includes(q) || foldText(friendNicks[f.user.id] ?? '').includes(q))
      .sort((a, b) => (a.kind === b.kind ? displayName(a.user).localeCompare(displayName(b.user)) : a.kind === 'incoming' ? -1 : 1))
  }, [friends, presences, tab, query, friendNicks])

  const heading =
    tab === 'online' ? 'Online' : tab === 'offline' ? 'Offline' : tab === 'all' ? 'Alle Freunde' : tab === 'pending' ? 'Ausstehend' : 'Blockiert'

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
      <header className={`glass flex shrink-0 items-center border-b border-line shadow-sm ${docked ? 'h-11 gap-2 px-2' : 'h-12 gap-3 px-4'}`}>
        {!docked && (
          <>
            <MobileBack />
            <Users size={20} className="shrink-0 text-faint" />
            <h1 className="font-display font-semibold">Freunde</h1>
          </>
        )}
        <nav className="flex min-w-0 items-center gap-0.5 overflow-x-auto rounded-xl bg-app/50 p-0.5 [scrollbar-width:none]">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex shrink-0 items-center gap-1.5 rounded-[10px] px-2.5 py-1 text-sm font-medium transition-all ${
                tab === id ? 'bg-surface-2 text-fg shadow-card' : 'text-muted hover:text-fg'
              }`}
            >
              {label}
              {id === 'pending' && pendingCount > 0 && <Badge count={pendingCount} />}
            </button>
          ))}
        </nav>
        <button
          onClick={() => setTab('add')}
          title="Freund hinzufügen"
          className={`ml-auto flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-semibold transition-all ${
            tab === 'add' ? 'bg-success/15 text-success' : 'bg-success text-white shadow-[0_0_18px_-4px_var(--color-success)] hover:brightness-110'
          }`}
        >
          <UserPlus size={16} />
          <span className={docked ? 'hidden' : 'hidden lg:inline'}>Freund hinzufügen</span>
        </button>
        {!docked && (
          <div className="lm-members-dock hidden shrink-0 gap-0.5 md:flex">
            <button type="button" className="lm-win-btn" title="Freunde rechts andocken" aria-label="Freunde rechts andocken" onClick={() => dockChat(FRIENDS_PANEL, 'right')}>
              <PanelRight size={14} />
            </button>
            <button type="button" className="lm-win-btn" title="Freunde als Fenster öffnen" aria-label="Freunde als Fenster öffnen" onClick={() => popChat(FRIENDS_PANEL)}>
              <PictureInPicture2 size={14} />
            </button>
          </div>
        )}
      </header>

      <div className="flex min-h-0 flex-1">
        {tab === 'add' ? (
          <AddFriend />
        ) : (
          <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${docked ? 'px-3 pt-3' : 'px-6 pt-5'}`}>
            {tab === 'online' && !query && !docked && <HereNow friends={list} />}
            <div className="flex items-center gap-2 rounded-xl border border-line bg-app/40 px-3 py-2 transition-[border-color,box-shadow] focus-within:border-accent/60 focus-within:shadow-glow">
              <Search size={17} className="text-faint" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Freunde durchsuchen"
                className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint"
              />
              {query && (
                <button onClick={() => setQuery('')} className="text-faint hover:text-fg" title="Suche leeren">
                  <X size={17} />
                </button>
              )}
            </div>
            <p role="status" className="mt-2 px-1 text-xs text-muted">
              {query.trim() && (list.length ? `${list.length} Treffer für „${query.trim()}“` : `Keine Treffer für „${query.trim()}“`)}
            </p>
            <h2 className="mt-3 mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-faint">
              {heading}
              <span className="rounded-full bg-surface-2 px-1.5 py-px text-[10px] text-muted">{list.length}</span>
            </h2>
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pb-6">
              {list.length === 0 ? (
                <Empty tab={tab} filtered={!!query} />
              ) : (
                list.map((f, i) => <FriendRow key={f.user.id} friend={f} index={i} />)
              )}
            </div>
          </div>
        )}
        {!docked && <ActiveNow />}
      </div>
    </main>
  )
}

/** Big avatars of who is online right now (Online tab). */
function HereNow({ friends }: { friends: Friend[] }) {
  useFriendNicks((f) => f.nicks)
  const openPopout = useUi((s) => s.openPopout)
  if (friends.length === 0) return null
  return (
    <section className="lm-hero mb-5 rounded-2xl px-4 pt-3 pb-4">
      <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-muted">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-success" />
        </span>
        Gerade da
      </div>
      <div className="flex gap-4 overflow-x-auto pb-1 [scrollbar-width:thin]">
        {friends.slice(0, 16).map((f, i) => (
          <button
            key={f.user.id}
            onClick={(e) => openPopout(f.user.id, e.currentTarget)}
            data-intent-user={f.user.id}
            {...dockable(() => dmKeyOf(f.user.id))}
            style={{ animationDelay: `${i * 35}ms` }}
            className="group/here flex w-16 shrink-0 flex-col items-center gap-1.5 animate-pop"
          >
            <span className="rounded-full p-0.5 ring-2 ring-success/0 transition-all group-hover/here:-translate-y-0.5 group-hover/here:ring-success/60">
              <UserAvatar user={f.user} size={52} showStatus ring="border-surface" />
            </span>
            <span className="w-full truncate text-center text-xs text-muted group-hover/here:text-fg">{displayName(f.user)}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

/** Right column (wide windows): friends in voice channels or calls; docked or in a window (lib/dock "active:all") on its own. */
export function ActiveNow({ docked }: { docked?: boolean }) {
  const friends = useStore((s) => s.friends)
  const voice = useStore((s) => s.voice)
  const spaces = useStore((s) => s.spaces)
  const users = useStore((s) => s.users)
  const openSpace = useUi((s) => s.openSpace)
  const groups = useMemo(() => {
    const byChannel = new Map<string, string[]>()
    for (const v of Object.values(voice)) {
      if (friends[v.user_id]?.kind !== 'friend') continue
      byChannel.set(v.channel_id, [...(byChannel.get(v.channel_id) ?? []), v.user_id])
    }
    return [...byChannel.entries()].map(([channelId, ids]) => {
      let label = 'In einem Anruf'
      let go: (() => void) | null = null
      for (const sp of spaces)
        for (const cat of sp.categories)
          for (const ch of cat.channels)
            if (ch.id === channelId) {
              label = ch.name
              go = () => openSpace(sp.id, ch.id)
            }
      const all = Object.values(voice).filter((v) => v.channel_id === channelId).map((v) => users[v.user_id]).filter(Boolean)
      return { channelId, label, go, friendIds: ids, all }
    })
  }, [friends, voice, spaces, users, openSpace])

  return (
    <aside className={docked ? 'flex min-h-0 flex-1 flex-col overflow-y-auto bg-surface px-3 pt-3 pb-4' : 'hidden w-[300px] shrink-0 flex-col border-l border-line px-4 pt-5 xl:flex'}>
      {!docked && (
        <div className="mb-3 flex items-center gap-1">
          <h2 className="min-w-0 flex-1 cursor-grab font-display text-lg font-bold" title="Ziehen: andocken oder als Fenster öffnen" {...dockable(ACTIVE_PANEL)}>
            Gerade aktiv
          </h2>
          <button type="button" className="lm-win-btn" title="„Gerade aktiv“ rechts andocken" aria-label="„Gerade aktiv“ rechts andocken" onClick={() => dockChat(ACTIVE_PANEL, 'right')}>
            <PanelRight size={14} />
          </button>
          <button type="button" className="lm-win-btn" title="„Gerade aktiv“ als Fenster öffnen" aria-label="„Gerade aktiv“ als Fenster öffnen" onClick={() => popChat(ACTIVE_PANEL)}>
            <PictureInPicture2 size={14} />
          </button>
        </div>
      )}
      {groups.length === 0 ? (
        <div className="lm-hero rounded-2xl px-4 py-6 text-center">
          <div className="mb-2 text-3xl">🌙</div>
          <div className="font-semibold text-fg">Gerade ist es ruhig …</div>
          <p className="mt-1 text-sm text-muted">Wenn Freunde in einem Sprachkanal sind, siehst du es hier.</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {groups.map((g) => (
            <div key={g.channelId} className="lm-card rounded-2xl border border-line bg-surface-2/70 p-3 animate-in">
              <div className="flex items-center gap-2">
                <span className="flex -space-x-2">
                  {g.all.slice(0, 4).map((u) => (
                    <span key={u.id} className="rounded-full ring-2 ring-surface-2">
                      <UserAvatar user={u} size={28} />
                    </span>
                  ))}
                </span>
                <span className="ml-1 min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-fg">
                    {g.friendIds.map((id) => (users[id] ? displayName(users[id]) : '?')).join(', ')}
                  </span>
                  <span className="flex items-center gap-1 text-xs text-success">
                    <Volume2 size={12} /> {g.label}
                    {g.all.length > g.friendIds.length && <span className="text-faint">· {g.all.length} drin</span>}
                  </span>
                </span>
              </div>
              {g.go && (
                <button
                  onClick={g.go}
                  className="mt-3 w-full rounded-lg bg-surface py-1.5 text-sm font-semibold text-fg transition-colors hover:bg-success hover:text-white"
                >
                  Hingehen
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </aside>
  )
}

function Empty({ tab, filtered }: { tab: Tab; filtered: boolean }) {
  const text = filtered
    ? 'Niemand passt zu deiner Suche.'
    : tab === 'online'
      ? 'Gerade ist niemand online. Schau später nochmal vorbei!'
      : tab === 'offline'
        ? 'Niemand von deinen Freunden ist gerade offline.'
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

function FriendRow({ friend: f, index }: { friend: Friend; index: number }) {
  useFriendNicks((f) => f.nicks)
  const presence = useStore((s) => s.presences[f.user.id])
  const status = presence?.status ?? 'offline'
  const [menu, setMenu] = useState<Anchor | null>(null)
  // Right click: the same user menu as in the member list (profile, message, friend, block, copy).
  const ctx = useContextMenu()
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
      data-intent-user={f.kind === 'friend' ? f.user.id : undefined}
      {...(f.kind === 'friend' ? dockable(() => dmKeyOf(f.user.id)) : {})}
      onClick={(e) => (f.kind === 'friend' ? message() : openPopout(f.user.id, e.currentTarget.querySelector('[data-avatar]') ?? e.currentTarget))}
      onContextMenu={ctx.open}
      style={{ animationDelay: `${Math.min(index, 12) * 25}ms` }}
      className="group lm-card flex cursor-pointer items-center gap-3 rounded-xl border border-transparent px-3 py-2.5 transition-all animate-in hover:border-line hover:bg-surface-2/80 hover:shadow-card"
    >
      {ctx.render((close) => (
        <UserMenuItems user={f.user} close={close} mention={false} />
      ))}
      <div data-avatar>
        <UserAvatar user={f.user} size={40} showStatus={f.kind === 'friend'} ring="border-surface" />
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
          <MenuPanel onClick={(e) => e.stopPropagation()}>
            <MenuItem icon={<UserPlus size={15} />} label="Profil anzeigen" onClick={() => (setMenu(null), useUi.getState().openProfile(f.user.id))} />
            <MenuItem icon={<UserMinus size={15} />} label="Freund entfernen" danger onClick={() => (setMenu(null), setConfirm('remove'))} />
            <MenuItem icon={<Ban size={15} />} label="Blockieren" danger onClick={() => (setMenu(null), setConfirm('block'))} />
          </MenuPanel>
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
    <div className="min-w-0 flex-1 overflow-y-auto px-6 py-6">
      <div className="lm-hero relative overflow-hidden rounded-2xl px-6 py-6">
      <div className="pointer-events-none absolute -top-10 -right-6 text-[140px] leading-none opacity-[0.07] select-none">👋</div>
      <h2 className="font-display text-2xl font-bold">Freund hinzufügen</h2>
      <p className="mt-1 text-sm text-muted">Gib den Lumen-Benutzernamen ein. Groß- und Kleinschreibung ist egal.</p>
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
          disabled={!name.trim().replace(/^@/, '') || busy || isDemoMode()}
          className="shrink-0 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent shadow-glow transition-colors hover:bg-accent-hover disabled:opacity-40 disabled:shadow-none"
        >
          <span className="hidden sm:inline">Freundschaftsanfrage senden</span>
          <span className="sm:hidden">Senden</span>
        </button>
      </form>
      {state && <p className={`mt-2 text-sm ${state.ok ? 'text-success' : 'text-danger'}`}>{state.text}</p>}
      {isDemoMode() && <p className="mt-2 text-sm text-faint">Im Vorschau-Modus kannst du keine Anfragen senden.</p>}
      </div>
      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {[
          ['🎮', 'Zusammen zocken', 'Seht, wer gerade im Sprachkanal ist, und springt mit einem Klick dazu.'],
          ['💬', 'Direkt schreiben', 'Freunde können dir private Nachrichten schicken und dich anrufen.'],
        ].map(([icon, title, text]) => (
          <div key={title} className="lm-card rounded-2xl border border-line bg-surface-2/60 p-4">
            <div className="text-2xl">{icon}</div>
            <div className="mt-2 font-semibold">{title}</div>
            <p className="mt-0.5 text-sm text-muted">{text}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
