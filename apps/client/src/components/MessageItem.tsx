import { Bookmark, Copy, CornerUpLeft, Hash, Pencil, Pin, PinOff, Plus, SmilePlus, Trash2, Zap } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { deleteMessage, editMessage, togglePin, toggleReaction } from '../lib/actions'
import { sendMessage } from '../lib/connection'
import type { ReceiptStatus } from '../lib/receipts'
import { AttachmentList } from './Attachments'
import { ReceiptMark } from './Receipts'
import { ReactionGlyph } from './CustomEmoji'
import { StickerView } from './StickerPicker'
import { customIdOf, jumboCount, plainText, resolveShortcodes, stickerIdOf, useEmojiIndex } from '../lib/customEmoji'
import { quickReactions, pushRecent, findEmoji, shortName } from '../lib/emoji'
import type { Message, PublicUser } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { toggleBookmark, useBookmarks } from '../lib/bookmarks'
import { canPin } from '../lib/pins'
import { burst, replay, superBurst } from '../lib/fx'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { UserAvatar } from './Avatar'
import { StyledName } from './Cosmetics'
import { EmojiPicker } from './EmojiPicker'
import { Markdown, mentions } from './Markdown'
import { ConfirmDialog, Floating, MenuItem, MenuSeparator, anchorOf, copyText, useContextMenu } from './Overlay'
import { UserMenuItems } from './UserMenu'
import type { Anchor } from './Overlay'

export const timeOf = (t: number) => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })

export function stampOf(t: number) {
  const d = new Date(t)
  const today = new Date()
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return `Heute um ${timeOf(t)}`
  if (d.toDateString() === yesterday.toDateString()) return `Gestern um ${timeOf(t)}`
  return `${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })} ${timeOf(t)}`
}

const findUser = (name: string) => Object.values(useStore.getState().users).find((x) => x.username.toLowerCase() === name.toLowerCase())

const fullStamp = (t: number) => new Date(t).toLocaleString('de-DE', { dateStyle: 'full', timeStyle: 'short' })

interface Props {
  message: Message
  grouped: boolean
  me: PublicUser | null
  canModerate: boolean
  editing: boolean
  onEdit: (id: string | null) => void
  onReply: (id: string) => void
  onJump: (id: string) => void
  /** My own messages in DMs: ticks (a primitive, so marker updates only re-render rows whose status changed). */
  status?: ReceiptStatus
}

export const MessageItem = memo(function MessageItem({ message: m, grouped, me, canModerate, editing, onEdit, onReply, onJump, status }: Props) {
  const [reactAnchor, setReactAnchor] = useState<Anchor | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mine = m.author.id === me?.id
  const mentioned = !mine && (mentions(m.content, me?.username) || m.reply_to?.author.id === me?.id)
  const jumbo = jumboCount(m.content) > 0
  const sticker = stickerIdOf(m.content)
  const openPopout = useUi((s) => s.openPopout)
  const menu = useContextMenu()
  const authorMenu = useContextMenu()
  const actionable = !editing && !m.pending && !m.failed
  const saved = useBookmarks((s) => Object.hasOwn(s.items, m.id))

  // A fresh save lights the message up for a moment (the CSS keeps still with motion off or the saver on).
  const remember = () => {
    if (!toggleBookmark(m)) return
    const el = document.getElementById(`msg-${m.id}`)
    if (!el) return
    replay(el, 'lm-saved-glow')
    el.addEventListener('animationend', () => el.classList.remove('lm-saved-glow'), { once: true })
  }

  const react = (emoji: string, burst = false) => {
    if (!customIdOf(emoji)) pushRecent(emoji)
    toggleReaction(m, emoji, burst).catch((e) => setError(e instanceof Error ? e.message : 'Reaktion fehlgeschlagen'))
  }

  // Pinned for everyone in the channel (DMs: any member; spaces: the author or the space owner).
  const pinnable = actionable && canPin(m)
  const pin = () => togglePin(m).catch((e) => setError(e instanceof Error ? e.message : 'Anheften fehlgeschlagen'))

  const remove = (skipConfirm: boolean) => {
    if (skipConfirm) deleteMessage(m).catch((e) => setError(e.message))
    else setConfirmDelete(true)
  }

  const author = (
    <button onClick={(e) => openPopout(m.author.id, e.currentTarget)} onContextMenu={authorMenu.open} className="lm-author font-semibold text-fg hover:underline" style={m.author.accent_color ? { color: m.author.accent_color } : undefined}>
      <StyledName user={m.author} />
    </button>
  )

  return (
    <div
      id={`msg-${m.id}`}
      onContextMenu={(e) => {
        // Keep the native menu for selected text and links.
        if (!actionable || getSelection()?.toString() || (e.target as HTMLElement).closest('a')) return
        menu.open(e)
      }}
      onDoubleClick={(e) => {
        // Double-click on free message area starts a reply; text, links and controls keep their own behaviour.
        if (!actionable || getSelection()?.toString()) return
        if ((e.target as HTMLElement).closest('button, a, input, textarea, img, video, audio, [role="button"], [role="checkbox"], .lm-task, .lm-spoiler')) return
        onReply(m.id)
      }}
      data-mention={mentioned || undefined}
      className={`lm-msg group relative -mx-4 px-4 transition-colors ${menu.isOpen ? 'bg-surface-2/70' : ''} ${grouped ? 'py-0.5' : 'mt-[17px] pt-0.5 pb-0.5'} ${
        mentioned ? 'border-l-2 border-accent/70 bg-accent/[0.07] pl-[14px] hover:bg-accent/[0.11]' : 'hover:bg-surface-2/70'
      } ${editing ? 'bg-surface-2/70' : ''}`}
    >
      {m.reply_to && <ReplyQuote reply={m.reply_to} onJump={onJump} />}
      <div className="flex gap-4">
        <div className="w-10 shrink-0">
          {grouped ? (
            <span className="lm-time block pt-[3px] text-right text-[10px] leading-5 text-faint opacity-0 group-hover:opacity-100" title={fullStamp(m.created_at)}>
              {timeOf(m.created_at)}
            </span>
          ) : (
            <button onClick={(e) => openPopout(m.author.id, e.currentTarget)} onContextMenu={authorMenu.open} className="lm-msg-av mt-0.5 block rounded-full transition-transform active:translate-y-px">
              <UserAvatar user={m.author} size={40} />
            </button>
          )}
        </div>
        <div className="min-w-0 flex-1">
          {!grouped && (
            <div className="flex items-baseline gap-2 leading-snug">
              {author}
              <span className="lm-time text-xs text-faint" title={fullStamp(m.created_at)}>
                {stampOf(m.created_at)}
              </span>
              {m.pinned && <Pin size={12} className="shrink-0 self-center text-accent" aria-label="Angeheftet" />}
            </div>
          )}
          {editing ? (
            <EditBox message={m} onDone={() => onEdit(null)} />
          ) : sticker ? (
            <StickerView id={sticker} />
          ) : !m.content && m.attachments?.length ? (
            null
          ) : (
            <div className={`lm-body break-words whitespace-pre-wrap leading-relaxed ${m.pending ? 'text-faint' : m.failed ? 'text-danger/80' : 'text-fg/95'}`}>
              <Markdown
                text={m.content}
                self={me?.username.toLowerCase()}
                jumbo={jumbo}
                taskId={actionable ? m.id : undefined}
                known={(name) => !!findUser(name)}
                onMention={(name, el) => {
                  const u = findUser(name)
                  if (u) openPopout(u.id, el)
                }}
              />
              {m.edited_at && (
                <span className="ml-1 align-baseline text-[10px] text-faint select-none" title={`Bearbeitet: ${fullStamp(m.edited_at)}`}>
                  (bearbeitet)
                </span>
              )}
            </div>
          )}
          {!editing && m.attachments && <AttachmentList attachments={m.attachments} pending={m.pending} mine={mine} />}
          {m.failed && (
            <div className="text-xs text-danger">
              Nicht gesendet.{' '}
              <button
                className="underline hover:text-fg"
                onClick={() => {
                  useStore.getState().dropLocal(m.channel_id, m.id)
                  sendMessage(m.channel_id, m.content, m.reply_to?.id, m.attachments)
                }}
              >
                Erneut senden
              </button>{' '}
              ·{' '}
              <button className="underline hover:text-fg" onClick={() => useStore.getState().dropLocal(m.channel_id, m.id)}>
                Verwerfen
              </button>
            </div>
          )}
          {m.reactions.length > 0 && <Reactions message={m} meId={me?.id} onToggle={react} onAdd={(a) => setReactAnchor(a)} />}
          {error && (
            <div className="text-xs text-danger">
              {error}{' '}
              <button className="underline" onClick={() => setError(null)}>
                OK
              </button>
            </div>
          )}
        </div>
        {status && !editing && (
          <div className="-ml-2 flex w-5 shrink-0 items-end pb-0.5">
            <ReceiptMark message={m} status={status} />
          </div>
        )}
      </div>

      {!editing && !m.pending && !m.failed && (
        <div
          className={`lm-actions glass absolute -top-4 right-4 z-10 items-center rounded-xl border border-line bg-elevated p-0.5 shadow-card ${
            reactAnchor ? 'flex' : menu.isOpen ? 'hidden' : 'hidden group-hover:flex'
          }`}
        >
          {quickReactions()
            .slice(0, 3)
            .map((e) => (
              <BarButton key={e} label={`Mit ${e} reagieren`} onClick={() => react(e)}>
                <span className="text-[17px] leading-none">{e}</span>
              </BarButton>
            ))}
          <div className="mx-0.5 h-5 w-px bg-line" />
          <BarButton label="Reaktion hinzufügen" onClick={(el) => setReactAnchor(anchorOf(el))}>
            <SmilePlus size={18} />
          </BarButton>
          <BarButton label="Antworten" onClick={() => onReply(m.id)}>
            <CornerUpLeft size={18} className="lm-ico lm-ico-reply" />
          </BarButton>
          {mine && (
            <BarButton label="Bearbeiten" onClick={() => onEdit(m.id)}>
              <Pencil size={17} />
            </BarButton>
          )}
          <BarButton label={saved ? 'Aus Gemerkt entfernen' : 'Merken'} onClick={remember}>
            <Bookmark size={17} className={saved ? 'fill-[#ffcf74]/60 text-[#ffcf74]' : ''} />
          </BarButton>
          {pinnable && (
            <BarButton label={m.pinned ? 'Lösen' : 'Anheften'} onClick={pin}>
              {m.pinned ? <PinOff size={17} /> : <Pin size={17} />}
            </BarButton>
          )}
          <BarButton label="Text kopieren" onClick={() => void navigator.clipboard?.writeText(m.content)}>
            <Copy size={17} />
          </BarButton>
          {(mine || canModerate) && (
            <BarButton label="Löschen (Shift: ohne Nachfrage)" danger onClick={(_, ev) => remove(ev.shiftKey)}>
              <Trash2 size={17} />
            </BarButton>
          )}
        </div>
      )}

      {menu.render((close) => (
        <>
          <div className="mb-1 flex items-center justify-between gap-1 px-1 pb-1">
            {quickReactions()
              .slice(0, 4)
              .map((e) => (
                <button
                  key={e}
                  onClick={() => (close(), react(e))}
                  className="grid h-9 w-9 place-items-center rounded-full bg-surface-2 text-[19px] transition-transform hover:scale-110"
                >
                  {e}
                </button>
              ))}
          </div>
          <MenuItem icon={<SmilePlus size={16} />} label="Reaktion hinzufügen" onClick={() => (close(), setReactAnchor(anchorOf(document.getElementById(`msg-${m.id}`)!)))} />
          <MenuItem icon={<CornerUpLeft size={16} />} label="Antworten" onClick={() => (close(), onReply(m.id))} />
          {mine && <MenuItem icon={<Pencil size={16} />} label="Nachricht bearbeiten" onClick={() => (close(), onEdit(m.id))} />}
          <MenuItem icon={<Bookmark size={16} />} label={saved ? 'Aus Gemerkt entfernen' : 'Merken'} onClick={() => (close(), remember())} />
          {pinnable && <MenuItem icon={m.pinned ? <PinOff size={16} /> : <Pin size={16} />} label={m.pinned ? 'Lösen' : 'Anheften'} onClick={() => (close(), pin())} />}
          <MenuItem icon={<Copy size={16} />} label="Text kopieren" onClick={() => (close(), copyText(m.content))} />
          <MenuSeparator />
          <MenuItem icon={<Hash size={16} />} label="Nachrichten-ID kopieren" onClick={() => (close(), copyText(m.id))} />
          {(mine || canModerate) && (
            <MenuItem icon={<Trash2 size={16} />} label="Nachricht löschen" danger onClick={() => (close(), remove(false))} />
          )}
        </>
      ))}
      {authorMenu.render((close) => (
        <UserMenuItems user={m.author} close={close} />
      ))}
      {reactAnchor && <ReactionPopover anchor={reactAnchor} onPick={react} onClose={() => setReactAnchor(null)} />}
      {confirmDelete && (
        <ConfirmDialog title="Nachricht löschen" confirmLabel="Löschen" onConfirm={() => deleteMessage(m)} onClose={() => setConfirmDelete(false)}>
          <p className="mb-3">Willst du diese Nachricht wirklich löschen?</p>
          <div className="flex gap-3 rounded-lg border border-line bg-surface p-3 text-fg">
            <UserAvatar user={m.author} size={32} />
            <div className="min-w-0">
              <div className="text-sm font-semibold">
                {displayName(m.author)} <span className="text-xs font-normal text-faint">{stampOf(m.created_at)}</span>
              </div>
              <div className="line-clamp-4 break-words whitespace-pre-wrap">{m.content}</div>
            </div>
          </div>
          <p className="mt-3 text-xs text-faint">Tipp: Halte Shift gedrückt, um ohne Nachfrage zu löschen.</p>
        </ConfirmDialog>
      )}
    </div>
  )
})

function BarButton({
  label,
  onClick,
  children,
  danger,
}: {
  label: string
  onClick: (el: HTMLElement, ev: React.MouseEvent) => void
  children: ReactNode
  danger?: boolean
}) {
  return (
    <button
      title={label}
      aria-label={label}
      onClick={(e) => onClick(e.currentTarget, e)}
      className={`grid h-8 w-8 place-items-center rounded-md text-muted transition-colors ${danger ? 'hover:bg-danger/15 hover:text-danger' : 'hover:bg-surface-2 hover:text-fg'}`}
    >
      {children}
    </button>
  )
}

function ReplyQuote({ reply, onJump }: { reply: NonNullable<Message['reply_to']>; onJump: (id: string) => void }) {
  const openPopout = useUi((s) => s.openPopout)
  return (
    <div className="lm-quote relative mb-0.5 ml-[18px] flex items-center gap-1.5 pl-9 text-[13px] leading-5 text-muted">
      <span className="absolute top-[9px] left-0 h-3 w-8 rounded-tl-md border-t-2 border-l-2 border-line" />
      <UserAvatar user={reply.author} size={16} />
      <button onClick={(e) => openPopout(reply.author.id, e.currentTarget)} className="shrink-0 font-semibold text-fg/90 hover:underline">
        @{displayName(reply.author)}
      </button>
      <button onClick={() => onJump(reply.id)} className="min-w-0 truncate text-left hover:text-fg">
        {plainText(reply.content) || <em>Originalnachricht gelöscht</em>}
      </button>
    </div>
  )
}

function Reactions({
  message,
  meId,
  onToggle,
  onAdd,
}: {
  message: Message
  meId?: string
  onToggle: (emoji: string, burst?: boolean) => void
  onAdd: (a: Anchor) => void
}) {
  const users = useStore((s) => s.users)
  const { emojiById } = useEmojiIndex()
  // Pop + sparks when one of my reactions appears (chip click, quick bar or picker); a super reaction bursts for everyone.
  const row = useRef<HTMLDivElement>(null)
  const mineBefore = useRef<Set<string> | null>(null)
  const burstBefore = useRef<Map<string, number>>(new Map())
  useEffect(() => {
    const now = new Set(message.reactions.filter((r) => !!meId && r.user_ids.includes(meId)).map((r) => r.emoji))
    const before = mineBefore.current
    mineBefore.current = now
    const supers = new Map(message.reactions.map((r) => [r.emoji, r.burst_user_ids?.length ?? 0]))
    const supersBefore = burstBefore.current
    burstBefore.current = supers
    if (!before) return
    const chipOf = (emoji: string) => row.current?.querySelector(`[data-emoji="${CSS.escape(emoji)}"]`)
    for (const emoji of now) {
      if (before.has(emoji)) continue
      const chip = chipOf(emoji)
      if (!chip) continue
      replay(chip, 'lm-pop')
      if (!supers.get(emoji)) burst(chip, emoji)
    }
    for (const [emoji, n] of supers) {
      if (n <= (supersBefore.get(emoji) ?? 0)) continue
      const chip = chipOf(emoji)
      if (chip) superBurst(chip)
    }
  }, [message.reactions, meId])
  return (
    <div ref={row} className="mt-1 flex flex-wrap items-center gap-1">
      {message.reactions.map((r) => {
        const custom = customIdOf(r.emoji)
        // A deleted custom emoji has nothing left to show.
        if (custom && !emojiById.has(custom)) return null
        const mine = !!meId && r.user_ids.includes(meId)
        const supers = r.burst_user_ids?.length ?? 0
        const names = r.user_ids.map((id) => (id === meId ? 'Du' : users[id] ? displayName(users[id]) : 'Jemand'))
        const e = findEmoji(r.emoji)
        const label = custom ? `:${emojiById.get(custom)?.name}:` : e ? `:${shortName(e)}:` : r.emoji
        return (
          <button
            key={r.emoji}
            onClick={(ev) => onToggle(r.emoji, ev.shiftKey)}
            title={`${names.slice(0, 6).join(', ')}${names.length > 6 ? ` und ${names.length - 6} weitere` : ''} ${names.length === 1 && names[0] !== 'Du' ? 'hat' : 'haben'} mit ${label} reagiert${supers ? ` (${supers} Super)` : ''} · Shift+Klick: Super-Reaktion`}
            data-mine={mine || undefined}
            data-super={supers > 0 || undefined}
            data-emoji={r.emoji}
            className={`lm-react flex h-7 items-center gap-1.5 rounded-lg border px-2 text-sm transition-colors animate-in ${
              mine ? 'border-accent/70 bg-accent-soft text-fg' : 'border-transparent bg-surface-2 text-muted hover:border-line'
            }`}
          >
            <ReactionGlyph emoji={r.emoji} />
            <span className={`text-xs font-semibold tabular-nums ${mine ? 'text-accent' : ''}`}>{r.user_ids.length}</span>
          </button>
        )
      })}
      <button
        onClick={(e) => onAdd(anchorOf(e.currentTarget))}
        title="Reaktion hinzufügen"
        className="lm-react grid h-7 w-8 place-items-center rounded-lg bg-surface-2 text-faint opacity-0 transition-opacity group-hover:opacity-100 hover:text-fg"
      >
        <SmilePlus size={16} />
      </button>
    </div>
  )
}

/** Quick-react row with 6 favourites; "more" swaps to the full picker. The bolt makes the next pick a super reaction. */
export function ReactionPopover({ anchor, onPick, onClose }: { anchor: Anchor; onPick: (e: string, burst?: boolean) => void; onClose: () => void }) {
  const [full, setFull] = useState(false)
  const [quick] = useState(() => quickReactions())
  const [burst, setBurst] = useState(false)
  const toggle = (
    <button
      onClick={() => setBurst((v) => !v)}
      aria-pressed={burst}
      title="Super-Reaktion: leuchtet und sprüht Funken"
      className={`grid h-9 shrink-0 place-items-center rounded-full px-2 transition-colors ${burst ? 'bg-[#ffc861] text-black' : 'text-muted hover:bg-surface-2 hover:text-fg'}`}
    >
      <Zap size={18} />
    </button>
  )
  return (
    <Floating anchor={anchor} side={full ? 'left' : 'top'} align={full ? 'start' : 'end'} onClose={onClose}>
      {full ? (
        <div className="flex flex-col items-end gap-1.5">
          <div className="glass flex items-center gap-1 rounded-full border border-line bg-elevated p-1 pr-2 text-xs text-muted shadow-2xl">
            {toggle}
            <span>{burst ? 'Super-Reaktion an' : 'Super-Reaktion'}</span>
          </div>
          <EmojiPicker mode="reaction" onPick={(e) => onPick(e, burst)} onClose={onClose} />
        </div>
      ) : (
        <div className="glass flex items-center gap-0.5 rounded-full border border-line bg-elevated p-1 shadow-2xl">
          {quick.map((e) => (
            <button
              key={e}
              onClick={() => {
                onPick(e, burst)
                onClose()
              }}
              className="grid h-9 w-9 place-items-center rounded-full text-[22px] transition-transform hover:scale-125 hover:bg-surface-2"
            >
              {e}
            </button>
          ))}
          <div className="mx-0.5 h-6 w-px bg-line" />
          {toggle}
          <button onClick={() => setFull(true)} title="Mehr Emojis" className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg">
            <Plus size={20} />
          </button>
        </div>
      )}
    </Floating>
  )
}

function EditBox({ message, onDone }: { message: Message; onDone: () => void }) {
  const [text, setText] = useState(message.content)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 300)}px`
  }, [text])

  const save = async () => {
    const content = resolveShortcodes(text.trim())
    if (!content) return setError('Leere Nachrichten kannst du löschen statt speichern.')
    if (content === message.content) return onDone()
    setBusy(true)
    try {
      await editMessage(message, content)
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Speichern fehlgeschlagen')
      setBusy(false)
    }
  }

  return (
    <div className="mt-1">
      <textarea
        ref={ref}
        value={text}
        disabled={busy}
        maxLength={4000}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            void save()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            onDone()
          }
        }}
        rows={1}
        className="w-full resize-none rounded-lg border border-line bg-surface-2 px-3 py-2 leading-relaxed outline-none focus:border-accent"
      />
      <div className="mt-1 text-xs text-muted">
        Escape zum{' '}
        <button onClick={onDone} className="text-accent hover:underline">
          Abbrechen
        </button>{' '}
        · Enter zum{' '}
        <button onClick={() => void save()} className="text-accent hover:underline">
          Speichern
        </button>
        {error && <span className="ml-2 text-danger">{error}</span>}
      </div>
    </div>
  )
}
