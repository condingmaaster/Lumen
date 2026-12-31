import { foldText } from '../lib/search'
import { CheckCheck, Copy, HeadphoneOff, IdCard, LogOut, PanelRight, PictureInPicture2, Pin, PinOff, Plus, Search, UserRound, Users, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { HTMLAttributes } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { addGroupMember, markRead, openDm, removeGroupMember } from '../lib/actions'
import type { DmChannel, Me, PublicUser } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { movePin, togglePin, useDmPins } from '../lib/dmPins'
import { EASE, motionOk, play, settled } from '../lib/anim'
import { useBarTravel } from '../lib/barTravel'
import { nowFrame, useFlipList } from '../lib/navFx'
import { useReorder } from '../lib/reorder'
import { DMS_PANEL, dockChat, popChat } from '../lib/dock'
import { chatRect } from '../lib/callWindow'
import { isMobile } from '../lib/mobile'
import { load } from '../lib/storage'
import { muteFor, unmute, useMuted } from '../lib/muted'
import { useFriendNicks } from '../lib/friendNicks'
import { typingIn, useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { nameplateOf } from '../lib/cosmetics'
import { Avatar, UserAvatar } from './Avatar'
import { Nameplate } from './Cosmetics'
import { Roll } from './Roll'
import { MUTE_TIMES, untilText } from './ChannelSidebar'
import { ConfirmDialog, MenuItem, MenuSeparator, Modal, ModalHeader, copyText, useContextMenu } from './Overlay'
import { FriendMenuItems } from './UserMenu'
import { DockChatChoice, DockChatItem } from './DockMenu'
import './chatfx.css'

export function dmTitle(dm: DmChannel, me: Me | null): string {
  if (dm.kind === 'dm') return dm.recipients[0] ? displayName(dm.recipients[0]) : 'Unbekannt'
  if (dm.name) return dm.name
  const names = dm.recipients.map(displayName)
  if (!names.length) return me ? `${displayName(me)}s Gruppe` : 'Leere Gruppe'
  return names.join(', ')
}

export function GroupIcon({ dm, size = 32 }: { dm: DmChannel; size?: number }) {
  const seed = dm.name || dm.id
  const users = dm.recipients.slice(0, 2)
  if (users.length < 2) return <Avatar name={seed} size={size} />
  const s = Math.round(size * 0.68)
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <div className="absolute top-0 left-0">
        <UserAvatar user={users[0]} size={s} />
      </div>
      <div className="absolute right-0 bottom-0 rounded-full ring-2 ring-[var(--lm-bg)]">
        <UserAvatar user={users[1]} size={s} />
      </div>
    </div>
  )
}

/** A new message moves a conversation up: note the rows' places just before (A9). */
const beforeDms = (cb: () => void) => useStore.subscribe((s, p) => s.dms !== p.dms && cb())

/** DM list for the home sidebar: pinned conversations first (own order, draggable), then by last activity. */
/** The conversations; `docked` as a panel or window beside a server (lib/dock DMS_PANEL). */
export function DmList({ docked = false }: { docked?: boolean }) {
  const dms = useStore(useShallow((s) => Object.values(s.dms)))
  const [onlyHistory, setOnlyHistory] = useState(false)
  const [onlyNote, setOnlyNote] = useState(false)
  const sorted = useMemo(() => [...dms].sort((a, b) => (b.last_message_at ?? 0) - (a.last_message_at ?? 0)), [dms])
  // "Mit Verlauf": conversations that have a message. "Mit Notiz": people I wrote a private note about (kept on this device).
  const view = useUi((s) => s.view)
  const activeId = view.kind === 'home' ? view.dmId : null
  // The open conversation stays in the list (as the open channel does under "hide muted").
  const shown = sorted.filter(
    (dm) =>
      dm.id === activeId ||
      ((!onlyHistory || dm.last_message_at != null) &&
        (!onlyNote || (dm.kind === 'dm' && !!dm.recipients[0] && ((n) => typeof n === 'string' && !!n.trim())(load<unknown>(`lumen.note.${dm.recipients[0].id}`, ''))))),
  )
  const filtering = onlyHistory || onlyNote
  const pinIds = useDmPins((s) => s.ids)
  const pinned = pinIds.map((id) => shown.find((dm) => dm.id === id)).filter((dm): dm is DmChannel => !!dm)
  const rest = shown.filter((dm) => !pinIds.includes(dm.id))
  const sort = useReorder({
    // Its own group as a panel: the sidebar's list may be open at the same time.
    group: docked ? 'dms-pinned-panel' : 'dms-pinned',
    ids: pinned.map((dm) => dm.id),
    onMove: movePin,
    dockable: () => !isMobile(),
    onDock: (id, side, x, y) => (side ? dockChat(id, side) : popChat(id, false, { x, y })),
  })
  // The conversation with the new message glides to the top, the others move down softly (A9).
  const box = useRef<HTMLDivElement>(null)
  useFlipList(box, [...pinned, ...rest].map((dm) => dm.id).join(), beforeDms)

  return (
    <div ref={box}>
      <div className="group mt-4 mb-1 flex items-center justify-between px-2 text-[11px] font-bold uppercase tracking-wider text-faint">
        <span className="group-hover:text-muted">Direktnachrichten</span>
        {!docked && (
          <span className="lm-members-dock ml-auto hidden gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 md:flex">
            <button type="button" className="lm-win-btn" title="Direktnachrichten rechts andocken (bleiben neben einem Server offen)" aria-label="Direktnachrichten rechts andocken" onClick={() => dockChat(DMS_PANEL, 'right')}>
              <PanelRight size={14} />
            </button>
            <button type="button" className="lm-win-btn" title="Direktnachrichten als Fenster öffnen" aria-label="Direktnachrichten als Fenster öffnen" onClick={() => popChat(DMS_PANEL)}>
              <PictureInPicture2 size={14} />
            </button>
          </span>
        )}
        <button
          title="Gruppe erstellen"
          onClick={() => useUi.getState().setGroupDialog({ mode: 'create' })}
          className="rounded p-0.5 hover:bg-surface-2 hover:text-fg"
        >
          <Plus size={16} />
        </button>
      </div>
      {sorted.length > 0 && (
        <div className="mb-1 flex flex-wrap gap-1.5 px-2">
          {(
            [
              ['Mit Verlauf', onlyHistory, setOnlyHistory],
              ['Mit Notiz', onlyNote, setOnlyNote],
            ] as const
          ).map(([label, on, set]) => (
            <button
              key={label}
              aria-pressed={on}
              onClick={() => set(!on)}
              className={`rounded-full border px-2 py-0.5 text-xs transition-colors ${on ? 'border-accent/60 bg-accent-soft text-fg' : 'border-line text-muted hover:text-fg'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {sorted.length === 0 && <p className="px-2 py-2 text-sm text-faint">Noch keine Unterhaltungen. Schreib einem Freund!</p>}
      {sorted.length > 0 && shown.length === 0 && filtering && <p className="px-2 py-2 text-sm text-faint">Keine Unterhaltung passt zu diesem Filter.</p>}
      {pinned.length > 0 && (
        <>
          <div className="mt-2 mb-0.5 flex items-center gap-1 px-2 text-[10px] font-bold tracking-wider text-faint uppercase">
            <Pin size={11} /> Angeheftet
          </div>
          {pinned.map((dm) => (
            <DmRow key={dm.id} dm={dm} active={activeId === dm.id} pinned sortProps={sort.item(dm.id)} />
          ))}
          {rest.length > 0 && <div className="mx-2 my-1.5 h-px bg-line" />}
        </>
      )}
      {rest.map((dm) => (
        <DmRow key={dm.id} dm={dm} active={activeId === dm.id} />
      ))}
    </div>
  )
}

/** Who is typing in a conversation right now, as in Discord's DM list; checked again each time someone's typing runs out. */
function useTyping(channelId: string) {
  const raw = useStore((s) => s.typing[channelId])
  const [step, tick] = useState(0)
  useEffect(() => {
    const now = Date.now()
    const next = Math.min(...Object.values(raw ?? {}).filter((u) => u > now))
    if (!Number.isFinite(next)) return
    const t = setTimeout(() => tick((n) => n + 1), next - now + 50)
    return () => clearTimeout(t)
  }, [raw, step])
  return useStore(useShallow((s) => typingIn(s, channelId).map((u) => u.id)))
}

function DmRow({ dm, active, pinned, sortProps }: { dm: DmChannel; active: boolean; pinned?: boolean; sortProps?: HTMLAttributes<HTMLDivElement> }) {
  const me = useStore((s) => s.me)
  const unread = useStore((s) => s.unread[dm.id] ?? 0)
  useFriendNicks((f) => f.nicks) // titles show private nicknames
  const other = dm.kind === 'dm' ? dm.recipients[0] : undefined
  const plated = useStore((s) => (other ? !!nameplateOf(s.users[other.id] ?? other) : false))
  const custom = useStore((s) => (other ? s.presences[other.id]?.custom_status : null))
  const typing = useTyping(dm.id)
  const typerName = useStore((s) => (typing[0] && s.users[typing[0]] ? displayName(s.users[typing[0]]) : ''))
  const openHome = useUi((s) => s.openHome)
  const [leaving, setLeaving] = useState(false)
  const menu = useContextMenu()
  const muted = useMuted((s) => s.ids.includes(dm.id))
  const mutedUntil = useMuted((s) => s.until[dm.id])
  // "Stummschalten" first asks how long, in place of the menu (as for channels).
  const [muteChoice, setMuteChoice] = useState(false)
  const [dockChoice, setDockChoice] = useState(false)
  const row = useRef<HTMLDivElement>(null)
  useBarTravel(row, 'home', active)

  return (
    <div
      // Middle click opens it as a window next to the list (pinned rows get the same from their sort list).
      onMouseDown={(e) => e.button === 1 && !isMobile() && e.preventDefault()}
      onAuxClick={(e) => {
        if (e.button !== 1 || isMobile()) return
        e.preventDefault()
        popChat(dm.id, false, { x: (chatRect()?.left ?? e.clientX) + 140, y: e.clientY })
      }}
      {...sortProps}
      ref={row}
      data-dm-row
      data-active={active || undefined}
      data-unread={(!active && !muted && unread > 0) || undefined}
      aria-current={active ? 'page' : undefined}
      data-flip-id={dm.id}
      role="button"
      tabIndex={0}
      onClick={() => openHome(dm.id)}
      onContextMenu={(e) => (setMuteChoice(false), setDockChoice(false), menu.open(e))}
      onKeyDown={(e) => {
        sortProps?.onKeyDown?.(e)
        if (e.key === 'Enter') openHome(dm.id)
      }}
      className={`lm-dmrow group relative my-0.5 flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 transition-colors ${
        active ? 'bg-accent-soft text-fg shadow-[inset_2px_0_0_var(--lm-accent)]' : unread && !muted ? 'text-fg hover:bg-surface-2' : 'text-muted hover:bg-surface-2 hover:text-fg'
      } ${muted && !active ? 'opacity-60' : ''} ${plated ? 'cz-plated' : ''}`}
    >
      {other ? <UserAvatar user={other} size={32} showStatus ring="border-app" /> : <GroupIcon dm={dm} size={32} />}
      <div className="min-w-0 flex-1 leading-tight">
        <div className={`truncate text-[15px] ${unread && !muted ? 'font-semibold' : 'font-medium'}`}>{dmTitle(dm, me)}</div>
        {typing.length > 0 ? (
          <div className="flex items-center gap-1.5 text-xs text-muted">
            <span className="inline-flex gap-[3px]" aria-hidden>
              {[0, 1, 2].map((i) => (
                <span key={i} className="lm-typing-dot h-1 w-1 rounded-full bg-muted" />
              ))}
            </span>
            <span className="truncate">{dm.kind !== 'group_dm' ? 'schreibt …' : typing.length > 1 ? `${typing.length} schreiben …` : `${typerName} schreibt …`}</span>
          </div>
        ) : dm.kind === 'group_dm' ? (
          <div className="truncate text-xs text-faint">{dm.recipients.length + 1} Mitglieder</div>
        ) : (
          custom && <div className="truncate text-xs text-faint">{custom}</div>
        )}
      </div>
      <Badge count={active || muted ? 0 : unread} />
      <button
        title={pinned ? 'Nicht mehr anheften' : 'Oben anheften'}
        aria-label={pinned ? 'Nicht mehr anheften' : 'Oben anheften'}
        onClick={(e) => {
          e.stopPropagation()
          togglePin(dm.id)
        }}
        onKeyDown={(e) => e.stopPropagation()}
        className={`rounded p-0.5 text-faint hover:text-fg focus-visible:block ${unread && !muted && !active ? 'hidden' : 'hidden group-hover:block'}`}
      >
        {pinned ? <PinOff size={15} /> : <Pin size={15} />}
      </button>
      {dm.kind === 'group_dm' && (
        <button
          title="Gruppe verlassen"
          onClick={(e) => {
            e.stopPropagation()
            setLeaving(true)
          }}
          onKeyDown={(e) => e.stopPropagation()}
          className={`rounded p-0.5 text-faint hover:text-fg ${unread && !muted && !active ? 'hidden' : 'hidden group-hover:block'}`}
        >
          <X size={16} />
        </button>
      )}
      {/* Right click (long press on phones), as in Discord. */}
      {menu.render((close) =>
        dockChoice ? (
          <DockChatChoice channelId={dm.id} name={dmTitle(dm, me)} close={close} />
        ) : muteChoice ? (
          <>
            <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-bold tracking-wider text-faint uppercase">Stummschalten für</p>
            {MUTE_TIMES.map(([label, ms]) => (
              <MenuItem key={label} icon={<HeadphoneOff size={16} />} label={label} onClick={() => (close(), muteFor(dm.id, ms))} />
            ))}
          </>
        ) : (
          <>
            {unread > 0 && <MenuItem icon={<CheckCheck size={16} />} label="Als gelesen markieren" onClick={() => (close(), markRead(dm.id))} />}
            {other && <MenuItem icon={<UserRound size={16} />} label="Profil" onClick={() => (close(), useUi.getState().openProfile(other.id))} />}
            <DockChatItem channelId={dm.id} onChoose={() => setDockChoice(true)} />
            <MenuItem icon={pinned ? <PinOff size={16} /> : <Pin size={16} />} label={pinned ? 'Nicht mehr anheften' : 'Oben anheften'} onClick={() => (close(), togglePin(dm.id))} />
            <MenuItem
              icon={<HeadphoneOff size={16} />}
              label={muted ? 'Stummschaltung aufheben' : 'Stummschalten …'}
              hint={muted && mutedUntil ? <span className="shrink-0 text-xs opacity-70">bis {untilText(mutedUntil)}</span> : undefined}
              onClick={() => (muted ? (close(), unmute(dm.id)) : setMuteChoice(true))}
            />
            {other && !other.bot && <FriendMenuItems user={other} close={close} />}
            <MenuSeparator />
            {other ? (
              <>
                <MenuItem icon={<Copy size={16} />} label="Benutzernamen kopieren" onClick={() => (close(), copyText(other.username))} />
                <MenuItem icon={<IdCard size={16} />} label="Benutzer-ID kopieren" onClick={() => (close(), copyText(other.id))} />
              </>
            ) : (
              <MenuItem icon={<LogOut size={16} />} label="Gruppe verlassen" danger onClick={() => (close(), setLeaving(true))} />
            )}
          </>
        ),
      )}
      {leaving && me && (
        <ConfirmDialog
          title={`„${dmTitle(dm, me)}“ verlassen`}
          confirmLabel="Gruppe verlassen"
          onConfirm={async () => {
            await removeGroupMember(dm.id, me.id)
            if (active) openHome(null)
          }}
          onClose={() => setLeaving(false)}
        >
          Willst du die Gruppe wirklich verlassen? Du kannst nur wieder beitreten, wenn dich jemand erneut hinzufügt.
        </ConfirmDialog>
      )}
      {plated && other && <Nameplate user={other} />}
    </div>
  )
}

/**
 * Unread badge (A6). Appears with an overshoot (30 → 135 → 100 %), a new number rolls in, and at 0 it
 * shrinks to a dot and goes. Only real changes animate: a badge that mounts with a count just shows it.
 * Callers keep it mounted and pass 0 instead of removing it, so it can leave.
 */
export function Badge({ count, className = '' }: { count: number; className?: string }) {
  const el = useRef<HTMLSpanElement>(null)
  // The last count, kept on screen while the badge shrinks away.
  const [ghost, setGhost] = useState(0)
  const [prev, setPrev] = useState(count)
  if (prev !== count) {
    setPrev(count)
    setGhost(count === 0 && motionOk() ? prev : 0)
  }
  const last = useRef(count)
  const leaving = useRef(false)
  useLayoutEffect(() => {
    const was = last.current
    last.current = count
    const node = el.current
    if (!node || was === count) return
    if (count === 0) {
      leaving.current = true
      const a = play(node, [nowFrame(node, ['transform', 'opacity']), { transform: 'scale(.42)', color: 'transparent', opacity: 1, offset: 0.55 }, { transform: 'scale(0)', opacity: 0 }], {
        duration: 300,
        easing: EASE.in,
        fill: 'forwards',
        key: 'badge',
      })
      void settled(a).then(() => {
        if (last.current === 0) setGhost(0)
      })
    } else if (was === 0) {
      // Popping in, or back while it was still shrinking: then from its current size.
      const from = leaving.current ? nowFrame(node, ['transform', 'opacity']) : { transform: 'scale(.3)', opacity: 0 }
      play(node, [from, { transform: 'scale(1.35)', opacity: 1, offset: 0.55 }, { transform: 'scale(1)', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(.17,.88,.36,1.18)', key: 'badge' })
    } else {
      // The number rolls (Roll); the badge gives a small nudge.
      play(node, [{ transform: 'scale(1)' }, { transform: 'scale(1.14)', offset: 0.4 }, { transform: 'scale(1)' }], { duration: 260, key: 'badge' })
    }
    if (count) leaving.current = false
  }, [count])
  const shown = count || ghost
  if (!shown) return null
  return (
    <span
      ref={el}
      aria-hidden={count ? undefined : true}
      className={`lm-badge grid h-[18px] min-w-[18px] place-items-center rounded-full bg-danger px-1.5 text-[11px] font-bold text-white tabular-nums ${className}`}
    >
      <Roll text={shown > 99 ? '99+' : String(shown)} center duration={240} />
    </span>
  )
}

/** "Gruppe erstellen" / "Mitglieder hinzufügen" dialog, driven by ui.groupDialog. */
export function GroupDialogHost() {
  const dialog = useUi((s) => s.groupDialog)
  if (!dialog) return null
  return <GroupDialog key={dialog.mode === 'add' ? dialog.dmId : 'create'} />
}

const MAX_OTHERS = 9

function GroupDialog() {
  const dialog = useUi((s) => s.groupDialog)!
  const close = () => useUi.getState().setGroupDialog(null)
  const friends = useStore(useShallow((s) => Object.values(s.friends).filter((f) => f.kind === 'friend').map((f) => f.user)))
  const dm = useStore((s) => (dialog.mode === 'add' ? s.dms[dialog.dmId] : undefined))
  const existing = useMemo(() => new Set(dm?.recipients.map((r) => r.id) ?? []), [dm])
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<PublicUser[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const limit = MAX_OTHERS - existing.size
  // As on the friends page: "@anna ", "jorg" for Jörg.
  const q = foldText(query.trim().replace(/^@/, ''))
  const list = friends
    .filter((u) => !existing.has(u.id))
    .filter((u) => !q || foldText(u.username).includes(q) || foldText(u.display_name ?? '').includes(q))
    .sort((a, b) => displayName(a).localeCompare(displayName(b)))

  const toggle = (u: PublicUser) =>
    setPicked((p) => (p.some((x) => x.id === u.id) ? p.filter((x) => x.id !== u.id) : p.length >= limit ? p : [...p, u]))

  const submit = async () => {
    if (!picked.length) return
    setBusy(true)
    setError(null)
    try {
      if (dialog.mode === 'add') {
        for (const u of picked) {
          await addGroupMember(dialog.dmId, u.id)
          // Already in: a failure further on leaves only the ones still to add (a retry starts there).
          setPicked((p) => p.filter((x) => x.id !== u.id))
        }
        close()
      } else {
        const created = await openDm(picked.map((u) => u.id))
        close()
        useUi.getState().openHome(created.id)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.')
      setBusy(false)
    }
  }

  const title = dialog.mode === 'add' ? 'Freunde hinzufügen' : 'Gruppe erstellen'
  return (
    <Modal onClose={close} label={title} className="max-w-[440px]">
      <ModalHeader
        title={title}
        onClose={close}
        subtitle={limit > 0 ? `Du kannst noch ${limit - picked.length} ${limit - picked.length === 1 ? 'Freund' : 'Freunde'} hinzufügen.` : 'Diese Gruppe ist voll (max. 10 Mitglieder).'}
      />
      <div className="px-5">
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2 py-1.5 focus-within:border-accent">
          {picked.map((u) => (
            <button key={u.id} onClick={() => toggle(u)} className="flex items-center gap-1 rounded-md bg-accent-soft px-1.5 py-0.5 text-sm text-fg hover:bg-danger/20">
              {displayName(u)} <X size={12} />
            </button>
          ))}
          <div className="flex min-w-[140px] flex-1 items-center gap-2">
            {!picked.length && <Search size={15} className="text-faint" />}
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Backspace' && !query && setPicked((p) => p.slice(0, -1))}
              placeholder="Gib den Benutzernamen eines Freundes ein"
              className="min-w-0 flex-1 bg-transparent py-0.5 text-sm outline-none placeholder:text-faint"
            />
          </div>
        </div>
      </div>
      <div className="mt-3 max-h-72 overflow-y-auto px-3 pb-2">
        {list.length === 0 && (
          <div className="py-8 text-center text-sm text-muted">
            <Users className="mx-auto mb-2 text-faint" size={28} />
            {friends.length ? 'Keine passenden Freunde gefunden.' : 'Du hast noch keine Freunde, die du hinzufügen kannst.'}
          </div>
        )}
        {list.map((u) => {
          const on = picked.some((x) => x.id === u.id)
          const disabled = !on && picked.length >= limit
          return (
            <button
              key={u.id}
              disabled={disabled}
              onClick={() => toggle(u)}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-surface-2 disabled:opacity-40"
            >
              <UserAvatar user={u} size={32} showStatus ring="border-elevated" />
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-sm font-semibold">{displayName(u)}</div>
                <div className="truncate text-xs text-faint">@{u.username}</div>
              </div>
              <span className={`grid h-5 w-5 place-items-center rounded-md border-2 transition-colors ${on ? 'border-accent bg-accent text-on-accent' : 'border-faint'}`}>
                {on && (
                  <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2.2}>
                    <path d="M2.5 6.5l2.2 2.2 4.8-5" />
                  </svg>
                )}
              </span>
            </button>
          )
        })}
      </div>
      {error && <p className="px-5 pb-2 text-sm text-danger">{error}</p>}
      <div className="border-t border-line bg-surface px-5 py-3">
        <button
          disabled={!picked.length || busy}
          onClick={submit}
          className="w-full rounded-lg bg-accent py-2 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-40"
        >
          {dialog.mode === 'add' ? 'Hinzufügen' : picked.length === 1 ? 'Direktnachricht öffnen' : 'Gruppe erstellen'}
        </button>
      </div>
    </Modal>
  )
}
