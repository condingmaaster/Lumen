import { Ban, Bot, Check, Clock, Crown, Link2, MessageCircle, MoreHorizontal, Pencil, Tag, UserMinus, UserPlus, UserX, Volume2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { ReactNode } from 'react'
import { acceptFriend, addFriend, blockUser, ensureUser, openDm, removeFriend, unblockUser } from '../lib/actions'
import { EASE, play, springFrames, stagger } from '../lib/anim'
import { mediaUrl } from '../lib/connection'
import { decorationOf, effectOf, themeProps } from '../lib/cosmetics'
import type { PublicUser } from '../lib/protocol'
import { displayName, publicName } from '../lib/protocol'
import { MAX_FRIEND_NICK_LEN, setFriendNick, useFriendNicks } from '../lib/friendNicks'
import { useStore } from '../lib/store'
import { load, save } from '../lib/storage'
import { useUi } from '../lib/ui'
import { canEditNickname, nicknameIn, useViewSpaceId } from '../lib/nicknames'
import { openNicknameDialog } from './NicknameDialog'
import { Avatar, STATUS_LABEL } from './Avatar'
import { ProfileFrame, StyledName } from './Cosmetics'
import { ProfileEffect } from './ProfileEffect'
import { useMist } from './mist'
import './profile.css'
import { ConfirmDialog, Floating, MenuItem, MenuPanel, Modal, anchorOf } from './Overlay'
import type { Anchor } from './Overlay'
import { MembersDockButtons } from './MemberList'

const memberSince = (t: number) => new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' })

export function Banner({ user, height }: { user: PublicUser; height: number }) {
  const url = mediaUrl(user.banner_url)
  const accent = user.accent_color ?? 'var(--lm-accent)'
  const mist = useMist()
  return (
    <div
      className="pf-banner w-full bg-cover bg-center"
      data-default={url ? undefined : ''}
      style={{
        height,
        backgroundColor: accent,
        backgroundImage: url ? `url("${url}")` : `linear-gradient(135deg, ${accent}, color-mix(in srgb, ${accent} 45%, black))`,
      }}
    >
      {mist && (
        <div className="pf-clouds" aria-hidden>
          <div className="pf-mist west" style={{ backgroundImage: `url(${mist[0]})` }} />
          <div className="pf-mist east" style={{ backgroundImage: `url(${mist[1]})` }} />
        </div>
      )}
    </div>
  )
}

/** Owner crown, Discord link, live voice channel. */
function Badges({ user }: { user: PublicUser }) {
  const owner = useStore((s) => s.spaces.some((sp) => sp.owner_id === user.id))
  const discord = useStore((s) => (s.me?.id === user.id ? s.me.discord_username : null))
  const voice = useStore((s) => s.voice[user.id])
  // A fresh object per call would make React re-render forever; useShallow compares the fields.
  const channel = useStore(
    useShallow((s) => {
      const id = s.voice[user.id]?.channel_id
      for (const sp of s.spaces) for (const c of sp.categories) for (const ch of c.channels) if (ch.id === id) return { space: sp.id, ch }
      return null
    }),
  )
  if (!owner && !discord && !voice && !user.bot) return null
  const chip = 'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold'
  return (
    <div className="flex flex-wrap gap-1.5">
      {user.bot && (
        // 8-digit hex instead of /opacity modifiers: those compile to color-mix (not in Safari 15).
        <span className={`${chip} border-[#5865f266] bg-[#5865f21a] text-[#8b93ff]`} title="Bot-Konto: Beiträge werden automatisch aus Discord übernommen">
          <Bot size={12} /> BOT
        </span>
      )}
      {owner && (
        <span className={`${chip} border-warning/40 bg-warning/10 text-warning`} title="Besitzer des Servers">
          <Crown size={12} /> Server-Owner
        </span>
      )}
      {discord && (
        <span className={`${chip} border-[#5865F2]/40 bg-[#5865F2]/10 text-[#8b93ff]`} title={`Discord: ${discord}`}>
          <Link2 size={12} /> Discord
        </span>
      )}
      {voice && (
        <button
          onClick={() => channel && useUi.getState().openSpace(channel.space, channel.ch.id)}
          className={`${chip} border-success/40 bg-success/10 text-success hover:bg-success/20`}
          title="Zum Sprachkanal"
        >
          <span className="relative flex h-1.5 w-1.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-70" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-success" />
          </span>
          <Volume2 size={12} /> {channel ? channel.ch.name : 'Im Anruf'}
        </button>
      )}
    </div>
  )
}

/** Private nickname for someone ("Freundes-Spitzname"), only you see it, on this device. */
function FriendNick({ user }: { user: PublicUser }) {
  const saved = useFriendNicks((f) => f.nicks[user.id] ?? '')
  const [text, setText] = useState(saved)
  const [seen, setSeen] = useState(saved)
  if (seen !== saved) {
    setSeen(saved)
    setText(saved)
  }
  return (
    <Section title="Spitzname (nur für dich)">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => setFriendNick(user.id, text)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          else if (e.key === 'Escape' && text !== saved) {
            e.stopPropagation()
            setText(saved)
          }
        }}
        maxLength={MAX_FRIEND_NICK_LEN}
        placeholder={`Statt „${user.display_name || user.username}“ anzeigen …`}
        className="w-full rounded-md bg-transparent px-1 py-0.5 text-xs text-muted outline-none placeholder:text-faint hover:bg-surface-2/60 focus:bg-app/50"
      />
      {saved && <p className="px-1 text-[10px] text-faint">Eigentlich: {user.display_name || user.username}</p>}
    </Section>
  )
}

const NOTE_MAX = 240
// Notes of this session, for devices that block storage: the note then lives until the app closes.
const sessionNotes = new Map<string, string>()

/** Private note about someone, stored only on this device. */
function Note({ userId }: { userId: string }) {
  const key = `lumen.note.${userId}`
  const [text, setText] = useState(() => load(key, '') || sessionNotes.get(key) || '')
  const [kept, setKept] = useState(true)
  const [focused, setFocused] = useState(false)
  return (
    <Section title="Notiz (nur für dich)">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false)
          sessionNotes.set(key, text)
          setKept(save(key, text.trim() ? text : null))
        }}
        rows={1}
        maxLength={NOTE_MAX}
        placeholder="Klicke, um eine Notiz hinzuzufügen"
        className="field-sizing-content w-full resize-none rounded-md bg-transparent px-1 py-0.5 text-xs text-muted outline-none placeholder:text-faint hover:bg-surface-2/60 focus:bg-app/50"
      />
      {(focused || text.length > 0) && (
        <div className="flex items-center justify-between gap-2 px-1 text-[10px] text-faint tabular-nums">
          <span>{!kept && 'Speicher blockiert: die Notiz gilt nur, bis Lumen geschlossen wird.'}</span>
          <span className={text.length >= NOTE_MAX ? 'text-warning' : undefined}>
            {text.length}/{NOTE_MAX}
          </span>
        </div>
      )}
    </Section>
  )
}

function useUser(userId: string | null): PublicUser | undefined {
  const user = useStore((s) => (userId ? (s.users[userId] ?? (s.me?.id === userId ? s.me : undefined)) : undefined))
  useEffect(() => {
    if (userId && !user) ensureUser(userId)
  }, [userId, user])
  return user
}

/** Message / friend buttons shared by popout and modal. */
function ProfileActions({ user, compact, onDone }: { user: PublicUser; compact?: boolean; onDone: () => void }) {
  const me = useStore((s) => s.me)
  const friend = useStore((s) => s.friends[user.id])
  const { openHome, openSettings } = useUi.getState()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [menu, setMenu] = useState<Anchor | null>(null)
  const [confirm, setConfirm] = useState<'remove' | 'block' | null>(null)

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Fehler')
    } finally {
      setBusy(false)
    }
  }

  if (user.id === me?.id)
    return (
      <button
        onClick={() => {
          onDone()
          openSettings('profile')
        }}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm font-semibold hover:bg-accent hover:text-on-accent"
      >
        <Pencil size={15} /> Profil bearbeiten
      </button>
    )

  const blocked = friend?.kind === 'blocked'
  const btn = 'flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors disabled:opacity-50'
  return (
    <div>
      <div className="flex gap-2">
        {!blocked && (
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                const dm = await openDm([user.id])
                onDone()
                openHome(dm.id)
              })
            }
            className={`${btn} flex-1 bg-accent text-on-accent hover:bg-accent-hover`}
          >
            <MessageCircle size={16} /> Nachricht
          </button>
        )}
        {!friend && (
          <button disabled={busy} onClick={() => run(() => addFriend(user.username))} className={`${btn} ${compact ? '' : 'flex-1'} bg-surface-2 hover:bg-success hover:text-white`} title="Freund hinzufügen">
            <UserPlus size={16} /> {!compact && 'Freund hinzufügen'}
          </button>
        )}
        {friend?.kind === 'incoming' && (
          <button disabled={busy} onClick={() => run(() => acceptFriend(user.id))} className={`${btn} bg-success text-white hover:brightness-110`} title="Anfrage annehmen">
            <Check size={16} /> {!compact && 'Annehmen'}
          </button>
        )}
        {friend?.kind === 'outgoing' && (
          <button disabled className={`${btn} bg-surface-2 text-muted`} title="Anfrage gesendet">
            <Clock size={16} /> {!compact && 'Gesendet'}
          </button>
        )}
        {blocked && (
          <button disabled={busy} onClick={() => run(() => unblockUser(user.id))} className={`${btn} flex-1 bg-surface-2 hover:bg-surface`}>
            <Ban size={16} /> Blockierung aufheben
          </button>
        )}
        {!blocked && (
          <button onClick={(e) => setMenu(anchorOf(e.currentTarget))} className={`${btn} bg-surface-2 hover:bg-surface`} title="Mehr">
            <MoreHorizontal size={16} />
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      {menu && (
        <Floating anchor={menu} side="bottom" align="end" onClose={() => setMenu(null)}>
          <MenuPanel>
            {friend?.kind === 'friend' && (
              <MenuItem icon={<UserMinus size={15} />} label="Freund entfernen" danger onClick={() => (setMenu(null), setConfirm('remove'))} />
            )}
            {(friend?.kind === 'incoming' || friend?.kind === 'outgoing') && (
              <MenuItem icon={<UserX size={15} />} label={friend.kind === 'incoming' ? 'Anfrage ablehnen' : 'Anfrage zurückziehen'} onClick={() => (setMenu(null), void run(() => removeFriend(user.id)))} />
            )}
            <MenuItem icon={<Ban size={15} />} label="Blockieren" danger onClick={() => (setMenu(null), setConfirm('block'))} />
          </MenuPanel>
        </Floating>
      )}
      {confirm === 'remove' && (
        <ConfirmDialog title={`${displayName(user)} entfernen`} confirmLabel="Freund entfernen" onConfirm={() => removeFriend(user.id)} onClose={() => setConfirm(null)}>
          Willst du <strong className="text-fg">{displayName(user)}</strong> wirklich aus deiner Freundesliste entfernen?
        </ConfirmDialog>
      )}
      {confirm === 'block' && (
        <ConfirmDialog title={`${displayName(user)} blockieren`} confirmLabel="Blockieren" onConfirm={() => blockUser(user)} onClose={() => setConfirm(null)}>
          Blockierte Nutzer können dir keine Nachrichten schicken. Eine bestehende Freundschaft wird dabei entfernt.
        </ConfirmDialog>
      )}
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4 className="mb-1 text-[11px] font-bold uppercase tracking-wider text-faint">{title}</h4>
      <div className="text-sm text-fg">{children}</div>
    </div>
  )
}

function StatusLine({ userId }: { userId: string }) {
  const p = useStore((s) => s.presences[userId])
  if (!p?.custom_status) return null
  return <div className="mt-2 rounded-lg bg-surface-2 px-2.5 py-1.5 text-sm text-muted">💬 {p.custom_status}</div>
}

/** The user's profile effect over the whole card. */
export function CardEffect({ user }: { user: PublicUser }) {
  const id = effectOf(user)
  return id ? <ProfileEffect id={id} /> : null
}

const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v))

/**
 * Entrance of a profile card's content, after the card itself has opened: the banner settles, the
 * portrait rises in from the clicked face (`from`, capped at 112 x 96 px), the name and then the rows
 * follow one after the other. Plays again whenever `key` (the person) changes.
 */
function useCardIntro(ref: { current: HTMLElement | null }, key: string | undefined, from?: { x: number; y: number }) {
  useEffect(() => {
    if (!key) return
    // One frame later: the card is placed next to its anchor by then, so the direction can be measured.
    const id = requestAnimationFrame(() => {
      const card = ref.current
      if (!card) return
      const av = card.querySelector<HTMLElement>('.pf-av')
      const avBox = av?.getBoundingClientRect()
      play(card.querySelector('.pf-banner'), [{ transform: 'scale(1.16)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 620, easing: EASE.out, key: 'intro' })
      if (av && avBox) {
        const dx = from ? clamp(from.x - (avBox.left + avBox.width / 2), 112) : 0
        const dy = from ? clamp(from.y - (avBox.top + avBox.height / 2), 96) : 14
        const { frames, duration } = springFrames((t) => ({ opacity: Math.min(1, t * 3), transform: `translate(${dx * (1 - t)}px, ${dy * (1 - t)}px) scale(${0.5 + 0.5 * t})` }), { stiffness: 300, damping: 20 })
        play(av, frames, { duration, easing: 'linear', delay: 80, fill: 'backwards', key: 'intro' })
      }
      play(card.querySelector('.pf-name'), [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 440, delay: 150, fill: 'backwards', easing: EASE.out, key: 'intro' })
      stagger(card.querySelectorAll('[data-pf-rows] > *'), [{ opacity: 0, transform: 'translateY(9px)' }, { opacity: 1, transform: 'none' }], { step: 34, max: 8, delay: 200, duration: 400 })
    })
    return () => cancelAnimationFrame(id)
  }, [key, from?.x, from?.y]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** The portrait, name and status line of a profile card. In a space, a nickname is the big name. */
function Identity({ user, size, spaceId }: { user: PublicUser; size: 'sm' | 'lg'; spaceId?: string }) {
  const status = useStore((s) => s.presences[user.id]?.status ?? 'offline')
  const nickname = useStore((s) => nicknameIn(s.spaces, spaceId, user.id))
  return (
    <div className={`relative ${size === 'lg' ? '-mt-14 px-5' : '-mt-10 px-4'}`}>
      <div className="pf-av inline-block rounded-full border-[6px] border-[color:var(--pf-top,var(--lm-elevated))] bg-[var(--pf-top,var(--lm-elevated))]">
        <Avatar
          name={displayName(user)}
          src={user.avatar_url}
          size={size === 'lg' ? 104 : 76}
          status={status}
          ring="border-[color:var(--pf-top,var(--lm-elevated))]"
          decoration={decorationOf(user)}
          decoAnim="loop"
        />
      </div>
      <div className="mt-2">
        <h3 className={`pf-name font-display font-bold leading-tight ${size === 'lg' ? 'text-2xl' : 'text-xl'}`}>
          <StyledName user={user} live={false} anim="loop" spaceId={spaceId} />
        </h3>
        <div className="text-sm text-muted">
          {nickname && <span className="text-fg/80">{publicName(user)} · </span>}@{user.username} <span className="text-faint">· {STATUS_LABEL[status]}</span>
        </div>
        {user.pronouns && <div className="text-sm text-muted">{user.pronouns}</div>}
      </div>
    </div>
  )
}

/** "Spitzname ändern" for my own nickname, or anyone's for the space owner. */
function NicknameButton({ spaceId, userId, onOpen }: { spaceId: string; userId: string; onOpen: () => void }) {
  const allowed = useStore((s) => canEditNickname(s.spaces.find((x) => x.id === spaceId), s.me?.id, userId))
  if (!allowed) return null
  return (
    <button
      onClick={() => {
        onOpen()
        openNicknameDialog(spaceId, userId)
      }}
      className="flex w-full items-center justify-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm font-semibold transition-colors hover:bg-surface"
    >
      <Tag size={15} /> Spitzname ändern
    </button>
  )
}

/** Small profile card anchored to an avatar or name (driven by ui.popout). */
export function UserPopoutHost() {
  const popout = useUi((s) => s.popout)
  const close = useUi((s) => s.closePopout)
  const user = useUser(popout?.userId ?? null)
  const card = useRef<HTMLDivElement>(null)
  const spaceId = useViewSpaceId()
  useCardIntro(card, user?.id, popout ? { x: popout.x + popout.w / 2, y: popout.y + popout.h / 2 } : undefined)
  if (!popout) return null
  return (
    <Floating anchor={popout} side={popout.side ?? 'right'} onClose={close} gap={10} fx="card">
      <div ref={card} className="pf-card pf-popout glass relative w-[300px] overflow-hidden rounded-card border border-line bg-elevated shadow-2xl" {...(user ? themeProps(user) : {})}>
        {user ? (
          <>
            <ProfileFrame user={user} />
            <CardEffect user={user} />
            <Banner user={user} height={96} />
            <Identity user={user} size="sm" spaceId={spaceId} />
            <div data-pf-rows className="space-y-3 px-4 pt-1 pb-4">
              <Badges user={user} />
              <StatusLine userId={user.id} />
              <div className="h-px bg-line" />
              {user.bio && <Section title="Über mich">{<p className="pf-bio whitespace-pre-wrap break-words">{user.bio}</p>}</Section>}
              <Section title="Mitglied seit">{memberSince(user.created_at)}</Section>
              {user.id !== useStore.getState().me?.id && <FriendNick key={user.id} user={user} />}
              {user.id !== useStore.getState().me?.id && <Note key={user.id} userId={user.id} />}
              <ProfileActions key={user.id} user={user} compact onDone={close} />
              {spaceId && <NicknameButton spaceId={spaceId} userId={user.id} onOpen={close} />}
              <button
                onClick={() => useUi.getState().openProfile(user.id)}
                className="w-full text-center text-xs font-medium text-muted hover:text-fg hover:underline"
              >
                Vollständiges Profil anzeigen
              </button>
            </div>
          </>
        ) : (
          <div className="p-6 text-center text-sm text-muted">Profil wird geladen…</div>
        )}
      </div>
    </Floating>
  )
}

/** Servers we both are in (from the member lists this device already has), Discord's "Gemeinsame Server"; none for myself. */
const useSharedSpaces = (userId: string | null) =>
  useStore(useShallow((s) => (!userId || userId === s.me?.id ? [] : s.spaces.filter((sp) => sp.members?.some((m) => m.id === userId)))))

/** Full profile dialog (driven by ui.profileUserId). */
export function ProfileModalHost() {
  const userId = useUi((s) => s.profileUserId)
  const close = () => useUi.getState().openProfile(null)
  const user = useUser(userId)
  const sharedGroups = useStore(useShallow((s) => (userId ? Object.values(s.dms).filter((d) => d.kind === 'group_dm' && d.recipients.some((r) => r.id === userId)) : [])))
  const sharedSpaces = useSharedSpaces(userId)
  const friend = useStore((s) => (userId ? s.friends[userId] : undefined))
  const card = useRef<HTMLDivElement>(null)
  const spaceId = useViewSpaceId()
  useCardIntro(card, userId && user ? user.id : undefined)
  if (!userId) return null
  return (
    <Modal onClose={close} label="Profil" className="max-w-xl">
      {user ? (
        <div ref={card} className="pf-card pf-modal relative border-0" {...themeProps(user)}>
          <ProfileFrame user={user} />
          <CardEffect user={user} />
          <Banner user={user} height={150} />
          <Identity user={user} size="lg" spaceId={spaceId} />
          <div className="grid gap-5 px-5 pt-3 pb-5 sm:grid-cols-[1fr_200px]">
            <div data-pf-rows className="space-y-4">
              <Badges user={user} />
              <StatusLine userId={user.id} />
              <Section title="Über mich">
                {user.bio ? <p className="pf-bio whitespace-pre-wrap break-words">{user.bio}</p> : <p className="text-muted">Noch keine Beschreibung.</p>}
              </Section>
              <Section title="Mitglied seit">{memberSince(user.created_at)}</Section>
              {friend?.kind === 'friend' && <Section title="Befreundet seit">{memberSince(friend.since)}</Section>}
              {user.id !== useStore.getState().me?.id && <FriendNick key={user.id} user={user} />}
              {user.id !== useStore.getState().me?.id && <Note key={user.id} userId={user.id} />}
            </div>
            <div className="space-y-3">
              <ProfileActions key={user.id} user={user} onDone={close} />
              {spaceId && <NicknameButton spaceId={spaceId} userId={user.id} onOpen={close} />}
              {sharedSpaces.length > 0 && (
                <div className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">
                  <div className="mb-1">
                    {sharedSpaces.length} gemeinsame{sharedSpaces.length === 1 ? 'r' : ''} Server
                  </div>
                  {sharedSpaces.map((sp) => (
                    <button key={sp.id} onClick={() => (close(), useUi.getState().openSpace(sp.id))} className="block w-full truncate rounded px-1 py-0.5 text-left text-fg/80 hover:bg-surface hover:text-fg">
                      {sp.name}
                    </button>
                  ))}
                </div>
              )}
              {sharedGroups.length > 0 && (
                <div className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">
                  <div className="mb-1">
                    {sharedGroups.length} gemeinsame {sharedGroups.length === 1 ? 'Gruppe' : 'Gruppen'}
                  </div>
                  {sharedGroups.map((g) => (
                    <button key={g.id} onClick={() => (close(), useUi.getState().openHome(g.id))} className="block w-full truncate rounded px-1 py-0.5 text-left text-fg/80 hover:bg-surface hover:text-fg">
                      {g.name || g.recipients.map(displayName).join(', ')}
                    </button>
                  ))}
                </div>
              )}
              {user.accent_color && (
                <div className="flex items-center gap-2 text-xs text-muted">
                  <span className="h-4 w-4 rounded-full border border-line" style={{ background: user.accent_color }} /> Akzentfarbe {user.accent_color}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="p-10 text-center text-sm text-muted">Profil wird geladen…</div>
      )}
    </Modal>
  )
}

/** Right-hand profile panel in 1:1 DMs. */
export function DmProfilePanel({ userId, dmId, fill }: { userId: string; dmId?: string; fill?: boolean }) {
  const user = useUser(userId)
  const sharedGroups = useStore(useShallow((s) => Object.values(s.dms).filter((d) => d.kind === 'group_dm' && d.recipients.some((r) => r.id === userId))))
  const sharedSpaces = useSharedSpaces(userId)
  const friend = useStore((s) => s.friends[userId])
  const panel = useRef<HTMLElement>(null)
  useCardIntro(panel, user?.id)
  if (!user) return null
  return (
    <aside
      ref={panel}
      className={
        fill
          ? 'lm-side-panel relative min-h-0 min-w-0 flex-1 overflow-y-auto bg-sidebar'
          : 'lm-side-panel glass relative hidden w-[300px] shrink-0 overflow-y-auto border-l border-line bg-sidebar min-[1061px]:block'
      }
      {...themeProps(user)}
    >
      <CardEffect user={user} key={user.id} />
      {dmId && !fill && <MembersDockButtons id={dmId} what="Profil" className="absolute top-1.5 right-1.5 z-10 rounded-md bg-sidebar/80" />}
      <Banner user={user} height={120} />
      <Identity user={user} size="sm" />
      <div data-pf-rows className="space-y-4 px-4 pt-2 pb-6">
        <Badges user={user} />
        <StatusLine userId={user.id} />
        <div className="space-y-3 rounded-card bg-surface-2/70 p-3">
          {user.bio && <Section title="Über mich">{<p className="pf-bio whitespace-pre-wrap break-words">{user.bio}</p>}</Section>}
          <Section title="Mitglied seit">{memberSince(user.created_at)}</Section>
          {friend?.kind === 'friend' && <Section title="Befreundet seit">{memberSince(friend.since)}</Section>}
          {user.id !== useStore.getState().me?.id && <FriendNick key={user.id} user={user} />}
          <Note key={user.id} userId={user.id} />
        </div>
        {sharedSpaces.length > 0 && (
          <div className="rounded-card bg-surface-2/70 p-3">
            <h4 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-faint">Gemeinsame Server — {sharedSpaces.length}</h4>
            {sharedSpaces.map((sp) => (
              <button key={sp.id} onClick={() => useUi.getState().openSpace(sp.id)} className="block w-full truncate rounded-md px-2 py-1 text-left text-sm text-muted hover:bg-surface hover:text-fg">
                {sp.name}
              </button>
            ))}
          </div>
        )}
        {sharedGroups.length > 0 && (
          <div className="rounded-card bg-surface-2/70 p-3">
            <h4 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-faint">Gemeinsame Gruppen — {sharedGroups.length}</h4>
            {sharedGroups.map((g) => (
              <button key={g.id} onClick={() => useUi.getState().openHome(g.id)} className="block w-full truncate rounded-md px-2 py-1 text-left text-sm text-muted hover:bg-surface hover:text-fg">
                {g.name || g.recipients.map(displayName).join(', ')}
              </button>
            ))}
          </div>
        )}
        <button onClick={() => useUi.getState().openProfile(user.id)} className="w-full rounded-lg bg-surface-2 py-2 text-sm font-medium text-muted hover:text-fg">
          Vollständiges Profil anzeigen
        </button>
      </div>
    </aside>
  )
}
