import { pingsAll, useSuppressEveryone } from '../lib/everyone'
import { AlarmClock, Bookmark, ChevronRight, Copy, CornerUpLeft, Forward, GripVertical, Hash, Link, MailOpen, MessagesSquare, Pencil, PictureInPicture2, Pin, PinOff, Plus, Share2, SmilePlus, TextQuote, Trash2, Users, Volume2, Zap } from 'lucide-react'
import { nameColorVars } from '../lib/cosmetics'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { deleteMessage, editMessage, markUnreadFrom, togglePin, toggleReaction } from '../lib/actions'
import { mediaUrl, sendMessage } from '../lib/connection'
import type { ReceiptStatus } from '../lib/receipts'
import { AttachmentList } from './Attachments'
import { BotTag } from './BotTag'
import { EventCardView } from './EventCard'
import { PollCardView } from './PollCard'
import { ReceiptMark } from './Receipts'
import { ReactionGlyph } from './CustomEmoji'
import { StickerView } from './StickerPicker'
import { customIdOf, jumboCount, plainText, resolveShortcodes, stickerIdOf, useEmojiIndex } from '../lib/customEmoji'
import { quickReactions, pushRecent, findEmoji, shortName } from '../lib/emoji'
import type { Message, PublicUser, Thread } from '../lib/protocol'
import { canStartThread, lastActivity, openThread, startThreadFrom } from '../lib/threads'
import { cancelReminder, remindLater, toggleBookmark, useBookmarks } from '../lib/bookmarks'
import { canPin } from '../lib/pins'
import { burst, replay, superBurst } from '../lib/fx'
import { EASE, flip, height, motionOk, play, settled, springFrames } from '../lib/anim'
import { takeSlot } from './chatFx'
import { messageLink } from '../lib/links'
import { quoteInComposer } from './Composer'
import { openForward } from './ForwardDialog'
import { composerNear, stepMessage } from '../lib/msgNav'
import { clockOpts, useReading } from '../lib/reading'
import { convertEmoticons } from '../lib/emoticons'
import { useStore } from '../lib/store'
import { dmKeyOf, dockable } from './dockParts'
import { panelKey, popChat } from '../lib/dock'
import { dragMessage } from '../lib/dropTo'
import { canShareOut, shareOut } from '../lib/shareIn'
import { useUi } from '../lib/ui'
import { memberName, useChannelSpaceId, useMemberName } from '../lib/nicknames'
import { canSpeak, speak } from '../lib/speak'
import { toast } from '../lib/toast'
import { UserAvatar } from './Avatar'
import { StyledName } from './Cosmetics'
import { EmojiPicker } from './EmojiPicker'
import { Markdown, mentions } from './Markdown'
import { hasKeyword, useKeywords } from '../lib/keywords'
import { ConfirmDialog, Floating, MenuItem, MenuSeparator, Modal, ModalHeader, anchorOf, copyText, useContextMenu } from './Overlay'
import { UserMenuItems } from './UserMenu'
import { VideoEmbeds } from './VideoEmbed'
import { swipeReply } from '../lib/swipeReply'
import type { Anchor } from './Overlay'

export const timeOf = (t: number) => new Date(t).toLocaleTimeString('de-DE', clockOpts())

/** "8:00" tomorrow morning, from now. */
const tomorrowAt8 = () => {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(8, 0, 0, 0)
  return d.getTime() - Date.now()
}

const REMIND_TIMES: [string, () => number][] = [
  ['In 20 Minuten', () => 20 * 60_000],
  ['In 1 Stunde', () => 3600_000],
  ['In 3 Stunden', () => 3 * 3600_000],
  ['Morgen um 8 Uhr', tomorrowAt8],
]

/** "Später erinnern" in the message menu: opens the times in place; with a reminder set, takes it away again. */
function RemindItems({ m, close }: { m: Message; close: () => void }) {
  const remindAt = useBookmarks((s) => s.items[m.id]?.remindAt)
  const [choose, setChoose] = useState(false)
  if (remindAt)
    return (
      <MenuItem
        icon={<AlarmClock size={16} />}
        label="Erinnerung löschen"
        hint={<span className="shrink-0 text-xs opacity-70">{stampOf(remindAt)}</span>}
        onClick={() => (close(), cancelReminder(m.id))}
      />
    )
  if (!choose) return <MenuItem icon={<AlarmClock size={16} />} label="Später erinnern …" onClick={() => setChoose(true)} />
  return (
    <div className="my-0.5 rounded-md bg-surface-2/60 py-0.5">
      {REMIND_TIMES.map(([label, ms]) => (
        <MenuItem key={label} icon={<AlarmClock size={16} />} label={label} onClick={() => (close(), remindLater(m, ms()), toast(`Ich erinnere dich ${label[0].toLowerCase()}${label.slice(1)}.`, { kind: 'ok' }))} />
      ))}
    </div>
  )
}

export function stampOf(t: number) {
  const d = new Date(t)
  const today = new Date()
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return `Heute um ${timeOf(t)}`
  if (d.toDateString() === yesterday.toDateString()) return `Gestern um ${timeOf(t)}`
  // Only reminders lie ahead.
  if (d.toDateString() === new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).toDateString()) return `Morgen um ${timeOf(t)}`
  return `${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })} ${timeOf(t)}`
}

/** "vor 5 Min." for recent times, else the usual stamp. */
export function agoOf(t: number, now = Date.now()) {
  const min = Math.floor((now - t) / 60_000)
  if (min < 1) return 'gerade eben'
  if (min < 60) return `vor ${min} Min.`
  if (min < 24 * 60) return `vor ${Math.floor(min / 60)} Std.`
  return stampOf(t)
}

const findUser = (name: string) => Object.values(useStore.getState().users).find((x) => x.username.toLowerCase() === name.toLowerCase())

const fullStamp = (t: number) => `${new Date(t).toLocaleDateString('de-DE', { dateStyle: 'full' })} um ${timeOf(t)}`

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
  /** Shown outside the chat (a message window): no "msg-<id>" anchor, so jumps in the chat still find the chat's copy. */
  outside?: boolean
}

export const MessageItem = memo(function MessageItem({ message: m, grouped, me, canModerate, editing, onEdit, onReply, onJump, status, outside }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const [reactAnchor, setReactAnchor] = useState<Anchor | null>(null)
  // "Reaktionen ansehen": the emoji whose list is open first.
  const [whoReacted, setWhoReacted] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mine = m.author.id === me?.id
  const suppressedAll = useSuppressEveryone((s) => s.spaces)
  // A boolean selector: it follows the server list (owner) arriving later without re-rendering on every change.
  const pingAll = useStore(() => pingsAll(m, suppressedAll))
  const mentioned = !mine && (mentions(m.content, me?.username) || m.reply_to?.author.id === me?.id || pingAll)
  const keywords = useKeywords((s) => s.words)
  const keyword = !mine && !mentioned && hasKeyword(m.content, keywords)
  const jumbo = jumboCount(m.content) > 0
  const sticker = stickerIdOf(m.content)
  const openPopout = useUi((s) => s.openPopout)
  const menu = useContextMenu()
  const authorMenu = useContextMenu()
  const spaceId = useChannelSpaceId(m.channel_id)
  const actionable = !editing && !m.pending && !m.failed
  const saved = useBookmarks((s) => Object.hasOwn(s.items, m.id))
  const embeds = useReading((s) => s.embeds)
  // Read so the times follow the 12/24-hour setting at once.
  useReading((s) => s.clock12)
  const showReactions = useReading((s) => s.reactions)
  const smallAvatar = useReading((s) => s.compact && s.compactAvatars)
  // Threads: the one hanging off this message (the stored object, so only its own changes re-render).
  const thread = useStore((s) => {
    const id = s.threadByRoot[m.id]
    return id ? s.threads[id] : undefined
  })
  const threadable = useStore((s) => actionable && canStartThread(s, m))
  const threadLabel = thread ? 'Thread öffnen' : 'Thread starten'

  // B5: the edit box grows out of the text and folds back into it; a saved (or remote) edit fades in.
  const slot = useRef<HTMLDivElement>(null)
  const wasEditing = useRef(editing)
  const editFrom = useRef(m.content)
  const shownContent = useRef(m.content)
  useLayoutEffect(() => {
    const el = slot.current
    const contentChanged = shownContent.current !== m.content
    shownContent.current = m.content
    if (wasEditing.current === editing) {
      // Edited elsewhere (or on another device) while the text was showing.
      if (contentChanged && !editing && el) showEdited(el)
      return
    }
    wasEditing.current = editing
    if (!el) return
    const from = takeSlot(m.id)
    if (from !== undefined) height(el, from, { duration: editing ? 300 : 260, easing: EASE.out })
    if (editing) {
      editFrom.current = m.content
      play(el.firstElementChild, [{ opacity: 0, transform: 'translateY(-4px) scale(.99)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: EASE.out, key: 'edit' })
    } else if (m.content !== editFrom.current) showEdited(el)
    else play(el.querySelector('.lm-body'), [{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: EASE.out, key: 'edit' })
  }, [editing, m.content, m.id])

  // A fresh save lights the message up for a moment (the CSS keeps still with motion off or the saver on).
  const remember = () => {
    if (!toggleBookmark(m)) return
    const el = root.current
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

  // Phones: swipe the message to the left to answer it.
  const replyRef = useRef(onReply)
  replyRef.current = onReply
  const swipe = useMemo(() => swipeReply(() => replyRef.current(m.id)), [m.id])

  const author = (
    <button data-intent-user={m.author.id} {...dockable(() => dmKeyOf(m.author.id))} onClick={(e) => openPopout(m.author.id, e.currentTarget)} onContextMenu={authorMenu.open} className="lm-author lm-namec font-semibold text-fg hover:underline" style={nameColorVars(m.author.accent_color)}>
      <StyledName user={m.author} spaceId={spaceId} />
    </button>
  )

  return (
    <div
      ref={root}
      id={outside ? undefined : `msg-${m.id}`}
      onContextMenu={(e) => {
        // Keep the native menu for selected text and links.
        if (!actionable || getSelection()?.toString() || (e.target as HTMLElement).closest('a')) return
        menu.open(e)
      }}
      onClick={(e) => {
        // Alt+click: unread from this message on (as in Discord).
        if (!e.altKey || !actionable || m.pending || (e.target as HTMLElement).closest('button, a, input, textarea')) return
        e.preventDefault()
        markUnreadFrom(m)
      }}
      onKeyDown={(e) => {
        // Keyboard walk (lib/msgNav): only while the message itself has the focus, not one of its controls.
        if (e.target !== e.currentTarget || e.nativeEvent.isComposing) return
        const el = e.currentTarget
        const plain = !e.altKey && !e.ctrlKey && !e.metaKey
        const k = e.key.toLowerCase()
        const act = (run: () => void) => (e.preventDefault(), run())
        if (plain && !e.shiftKey && stepMessage(el, e.key)) return e.preventDefault()
        // Esc is not taken: it still marks the chat read or leaves reading mode (navKeys).
        if (e.key === 'Escape') return void composerNear(el)?.focus()
        const typing = () => e.key.length === 1 && e.key !== ' ' && plain && composerNear(el)?.focus()
        if (!actionable) return void typing()
        if (e.key === 'Enter' && e.altKey && !e.ctrlKey && !e.metaKey) return act(() => markUnreadFrom(m))
        if ((e.key === 'Backspace' || e.key === 'Delete') && !e.altKey && !e.ctrlKey && !e.metaKey && (mine || canModerate)) return act(() => remove(e.shiftKey))
        if (!plain || e.key.length !== 1) return
        if (k === 'r') return act(() => onReply(m.id))
        if (k === 'e' && mine) return act(() => onEdit(m.id))
        if (k === '+' || k === '=') return act(() => setReactAnchor(anchorOf(el)))
        if (k === 'p' && pinnable) return act(pin)
        if (k === 't' && threadable) return act(() => startThreadFrom(m))
        if (k === 'c') return act(() => copyText(m.content))
        if (k === 's') return act(remember)
        if (k === 'f') return act(() => openForward(m))
        // Any other typing goes on in the message field, as with nothing focused.
        typing()
      }}
      onDoubleClick={(e) => {
        // Double-click on free message area starts a reply; text, links and controls keep their own behaviour.
        // Cards opened from the message (portals) bubble here too: only the message itself counts.
        if (!actionable || getSelection()?.toString() || !e.currentTarget.contains(e.target as Node)) return
        if ((e.target as HTMLElement).closest('button, a, input, textarea, img, video, audio, [role="button"], [role="checkbox"], .lm-task, .lm-spoiler, .lm-uemoji')) return
        onReply(m.id)
      }}
      {...(actionable ? swipe : undefined)}
      data-mention={mentioned || undefined}
      data-keyword={keyword || undefined}
      data-grouped={grouped || undefined}
      className={`lm-msg group relative -mx-4 px-4 transition-colors outline-none focus-visible:bg-surface-2/70 focus-visible:shadow-[inset_2px_0_0_var(--lm-accent-2)] ${menu.isOpen ? 'bg-surface-2/70' : ''} ${grouped ? 'py-0.5' : 'mt-[var(--lm-group-gap,17px)] pt-0.5 pb-0.5'} ${
        mentioned
          ? 'border-l-2 border-accent/70 bg-accent/[0.07] pl-[14px] hover:bg-accent/[0.11]'
          : keyword
            ? 'border-l-2 border-warning/70 bg-warning/[0.07] pl-[14px] hover:bg-warning/[0.11]'
            : 'hover:bg-surface-2/70'
      } ${editing ? 'bg-surface-2/70' : ''}`}
    >
      {m.reply_to && <ReplyQuote reply={m.reply_to} onJump={onJump} spaceId={spaceId} />}
      <div className="flex gap-4">
        <div className="lm-msg-gutter w-10 shrink-0">
          {grouped ? (
            <span className="lm-time block pt-[3px] text-right text-[10px] leading-5 text-faint opacity-0 group-hover:opacity-100" title={fullStamp(m.created_at)}>
              {timeOf(m.created_at)}
            </span>
          ) : (
            <button data-intent-user={m.author.id} {...dockable(() => dmKeyOf(m.author.id))} onClick={(e) => openPopout(m.author.id, e.currentTarget)} onContextMenu={authorMenu.open} className="lm-msg-av mt-0.5 block rounded-full transition-transform active:translate-y-px">
              <UserAvatar user={m.author} size={smallAvatar ? 20 : 40} />
            </button>
          )}
        </div>
        <div className="min-w-0 flex-1">
          {!grouped && (
            <div className="lm-msg-head flex items-baseline gap-2 leading-snug">
              {author}
              {m.author.bot && <BotTag />}
              <span className="lm-time text-xs text-faint" title={fullStamp(m.created_at)}>
                {stampOf(m.created_at)}
              </span>
              {m.pinned && <Pin size={12} className="shrink-0 self-center text-accent" aria-label="Angeheftet" />}
            </div>
          )}
          <div ref={slot} className="lm-slot">
          {editing ? (
            <EditBox message={m} onDone={() => onEdit(null)} />
          ) : sticker ? (
            <StickerView id={sticker} />
          ) : !m.content && (m.attachments?.length || m.event || m.poll) ? (
            null
          ) : (
            <div className={`lm-body break-words whitespace-pre-wrap leading-relaxed ${m.pending ? 'text-faint' : m.failed ? 'text-danger/80' : 'text-fg/95'}`}>
              <Markdown
                text={m.content}
                self={me?.username.toLowerCase()}
                jumbo={jumbo}
                taskId={actionable ? m.id : undefined}
                // @everyone / @here only stand out where they really reach everyone.
                known={(name) => (/^(everyone|here)$/i.test(name) ? pingAll : !!findUser(name))}
                onMention={(name, el) => {
                  const u = findUser(name)
                  if (u) openPopout(u.id, el)
                }}
              />
              {m.edited_at && (
                <span className="lm-edited ml-1 inline-block align-baseline text-[10px] text-faint select-none" title={`Bearbeitet: ${fullStamp(m.edited_at)}`}>
                  (bearbeitet)
                </span>
              )}
            </div>
          )}
          </div>
          {!editing && m.event && <EventCardView message={m} event={m.event} meId={me?.id} />}
          {!editing && m.poll && <PollCardView message={m} poll={m.poll} meId={me?.id} />}
          {!editing && !m.pending && m.content && embeds && <VideoEmbeds text={m.content} />}
          {!editing && m.attachments && <AttachmentList attachments={m.attachments} pending={m.pending} mine={mine} msg={m} />}
          {m.failed && (
            <div className="text-xs text-danger">
              Nicht gesendet.{' '}
              <button
                className="underline hover:text-fg"
                onClick={() => {
                  useStore.getState().dropLocal(m.channel_id, m.id)
                  sendMessage(m.channel_id, m.content, m.reply_to?.id, m.attachments, m.event && { title: m.event.title, starts_at: m.event.starts_at, place: m.event.place }, m.poll && { question: m.poll.question, options: m.poll.options.map((o) => o.text), multi: m.poll.multi })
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
          {/* Not before the server has the message: a reaction would go to its temporary id. */}
          {!m.pending && !m.failed && showReactions && <Reactions message={m} meId={me?.id} onToggle={react} onAdd={(a) => setReactAnchor(a)} onView={setWhoReacted} />}
          {thread && <ThreadChip thread={thread} />}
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
            reactAnchor ? 'flex' : menu.isOpen ? 'hidden' : 'hidden group-hover:flex group-focus-visible:flex'
          }`}
        >
          <span
            draggable
            onDragStart={(e) => dragMessage(e, m)}
            title="Ziehen: auf einen anderen Chat oder eine Person = weiterleiten, in andere Apps = als Text"
            aria-hidden
            className="lm-msg-grip grid h-8 w-6 place-items-center rounded-md text-faint hover:bg-surface-2 hover:text-fg"
          >
            <GripVertical size={16} />
          </span>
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
          {threadable && (
            <BarButton label={threadLabel} onClick={() => startThreadFrom(m)}>
              <MessagesSquare size={17} />
            </BarButton>
          )}
          {pinnable && (
            <BarButton label={m.pinned ? 'Lösen' : 'Anheften'} onClick={pin}>
              {m.pinned ? <PinOff size={17} /> : <Pin size={17} />}
            </BarButton>
          )}
          <BarButton label="Text kopieren" onClick={() => copyText(m.content)}>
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
          <MenuItem icon={<SmilePlus size={16} />} label="Reaktion hinzufügen" onClick={() => (close(), setReactAnchor(anchorOf(root.current!)))} />
          {m.reactions.length > 0 && <MenuItem icon={<Users size={16} />} label="Reaktionen ansehen" onClick={() => (close(), setWhoReacted(m.reactions[0].emoji))} />}
          <MenuItem icon={<CornerUpLeft size={16} />} label="Antworten" onClick={() => (close(), onReply(m.id))} />
          {m.content.trim() && <MenuItem icon={<TextQuote size={16} />} label="Zitieren" onClick={() => (close(), quoteInComposer(m.channel_id, m.content))} />}
          {threadable && <MenuItem icon={<MessagesSquare size={16} />} label={threadLabel} onClick={() => (close(), startThreadFrom(m))} />}
          {mine && <MenuItem icon={<Pencil size={16} />} label="Nachricht bearbeiten" onClick={() => (close(), onEdit(m.id))} />}
          {!m.pending && !m.failed && <MenuItem icon={<Forward size={16} />} label="Weiterleiten" onClick={() => (close(), openForward(m))} />}
          <MenuItem icon={<Bookmark size={16} />} label={saved ? 'Aus Gemerkt entfernen' : 'Merken'} onClick={() => (close(), remember())} />
          {!m.pending && !m.failed && <MenuItem icon={<PictureInPicture2 size={16} />} label="Als Fenster öffnen" onClick={() => (close(), popChat(panelKey('msg', `${m.channel_id}~${m.id}`)))} />}
          {!m.pending && !m.failed && <RemindItems m={m} close={close} />}
          {pinnable && <MenuItem icon={m.pinned ? <PinOff size={16} /> : <Pin size={16} />} label={m.pinned ? 'Lösen' : 'Anheften'} onClick={() => (close(), pin())} />}
          <MenuItem icon={<Copy size={16} />} label="Text kopieren" onClick={() => (close(), copyText(m.content))} />
          {m.content.trim() && canShareOut() && <MenuItem icon={<Share2 size={16} />} label="Teilen …" onClick={() => (close(), void shareOut({ text: m.content }))} />}
          {canSpeak() && m.content.trim() && <MenuItem icon={<Volume2 size={16} />} label="Vorlesen" onClick={() => (close(), speak(m.content))} />}
          <MenuItem icon={<MailOpen size={16} />} label="Ab hier ungelesen" onClick={() => (close(), markUnreadFrom(m))} />
          <MenuSeparator />
          <MenuItem icon={<Link size={16} />} label="Nachrichtenlink kopieren" onClick={() => (close(), copyText(messageLink(m.channel_id, m.id)))} />
          <MenuItem icon={<Hash size={16} />} label="Nachrichten-ID kopieren" onClick={() => (close(), copyText(m.id))} />
          {(mine || canModerate) && (
            <MenuItem icon={<Trash2 size={16} />} label="Nachricht löschen" danger onClick={() => (close(), remove(false))} />
          )}
        </>
      ))}
      {authorMenu.render((close) => (
        <UserMenuItems user={m.author} close={close} />
      ))}
      {whoReacted !== null && <ReactionsDialog message={m} initial={whoReacted} onClose={() => setWhoReacted(null)} />}
      {reactAnchor && <ReactionPopover anchor={reactAnchor} onPick={react} onClose={() => setReactAnchor(null)} />}
      {confirmDelete && (
        <ConfirmDialog title="Nachricht löschen" confirmLabel="Löschen" onConfirm={() => deleteMessage(m)} onClose={() => setConfirmDelete(false)}>
          <p className="mb-3">Willst du diese Nachricht wirklich löschen?</p>
          <div className="flex gap-3 rounded-lg border border-line bg-surface p-3 text-fg">
            <UserAvatar user={m.author} size={32} />
            <div className="min-w-0">
              <div className="text-sm font-semibold">
                {memberName(spaceId, m.author)} <span className="text-xs font-normal text-faint">{stampOf(m.created_at)}</span>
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

/** Under a thread's root message: name, reply count and last activity; opens the thread. */
function ThreadChip({ thread }: { thread: Thread }) {
  const open = useUi((s) => s.thread === thread.id)
  const n = thread.message_count
  const at = lastActivity(thread)
  return (
    <button
      type="button"
      onClick={() => openThread(thread.id)}
      {...dockable(thread.id, { thread: true })}
      data-intent-chat={thread.id}
      title={`Thread „${thread.name}“ öffnen`}
      className={`lm-thread-chip group/thread mt-1.5 flex max-w-full items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-sm transition-colors ${
        open ? 'border-accent/60 bg-accent/15' : 'border-line bg-surface-2/70 hover:border-accent/40 hover:bg-accent/10'
      }`}
    >
      <MessagesSquare size={16} className="shrink-0 text-accent" />
      <span className="min-w-0 truncate font-semibold">{thread.name}</span>
      <span className="shrink-0 font-semibold text-accent">
        {n} {n === 1 ? 'Antwort' : 'Antworten'}
      </span>
      <span className="hidden shrink-0 text-xs text-faint sm:inline" title={fullStamp(at)}>
        {agoOf(at)}
      </span>
      <ChevronRight size={15} className="shrink-0 text-faint transition-transform group-hover/thread:translate-x-0.5" />
    </button>
  )
}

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

function ReplyQuote({ reply, onJump, spaceId }: { reply: NonNullable<Message['reply_to']>; onJump: (id: string) => void; spaceId?: string }) {
  const openPopout = useUi((s) => s.openPopout)
  const name = useMemberName(spaceId, reply.author)
  return (
    <div className="lm-quote relative mb-0.5 ml-[18px] flex items-center gap-1.5 pl-9 text-[13px] leading-5 text-muted">
      <span className="absolute top-[9px] left-0 h-3 w-8 rounded-tl-md border-t-2 border-l-2 border-line" />
      <UserAvatar user={reply.author} size={16} />
      <button data-intent-user={reply.author.id} {...dockable(() => dmKeyOf(reply.author.id))} onClick={(e) => openPopout(reply.author.id, e.currentTarget)} className="shrink-0 font-semibold text-fg/90 hover:underline">
        @{name}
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
  onView,
}: {
  message: Message
  meId?: string
  onToggle: (emoji: string, burst?: boolean) => void
  onAdd: (a: Anchor) => void
  /** Right click on a chip: everyone who reacted with it. */
  onView: (emoji: string) => void
}) {
  // Mounted for every row (so the first reaction can animate too); only rows with reactions follow the users.
  const users = useStore((s) => (message.reactions.length ? s.users : NO_USERS))
  const spaceId = useChannelSpaceId(message.channel_id)
  const { emojiById } = useEmojiIndex()
  // B6: a new chip springs open (peak 119 %), mine gets a bump and sparks, a super reaction bursts for
  // everyone; a removed chip shrinks away and the others slide over (FLIP). Positions are kept relative
  // to the message, so scrolling in between doesn't matter.
  const row = useRef<HTMLDivElement>(null)
  const mineBefore = useRef<Set<string> | null>(null)
  const burstBefore = useRef<Map<string, number>>(new Map())
  const chipsBefore = useRef<Map<string, ChipSnap> | null>(null)
  useLayoutEffect(() => {
    const box = row.current
    const msg = box?.closest('.lm-msg')
    if (!box || !msg) return
    // Read every rect first, then animate.
    const base = msg.getBoundingClientRect()
    const chips = new Map<string, ChipSnap>()
    for (const el of box.querySelectorAll<HTMLElement>('[data-emoji], [data-react-add]')) {
      const r = el.getBoundingClientRect()
      // The row is hidden while there are no reactions: nothing to slide from.
      if (!r.width) continue
      chips.set(el.dataset.emoji ?? '+', { el, left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height })
    }
    const chipsOld = chipsBefore.current
    chipsBefore.current = chips
    const now = new Set(message.reactions.filter((r) => !!meId && r.user_ids.includes(meId)).map((r) => r.emoji))
    const before = mineBefore.current
    mineBefore.current = now
    const supers = new Map(message.reactions.map((r) => [r.emoji, r.burst_user_ids?.length ?? 0]))
    const supersBefore = burstBefore.current
    burstBefore.current = supers
    if (!before || !chipsOld) return
    for (const [emoji, old] of chipsOld) if (emoji !== '+' && !chips.has(emoji)) leaveChip(old, base)
    const moved = new Set<string>()
    for (const [emoji, cur] of chips) {
      const old = chipsOld.get(emoji)
      if (!old) {
        if (emoji !== '+') popChip(cur.el)
      } else if (Math.abs(old.left - cur.left) > 0.5 || Math.abs(old.top - cur.top) > 0.5) {
        moved.add(emoji)
        flip(cur.el, { left: base.left + old.left, top: base.top + old.top, width: cur.width, height: cur.height }, { duration: 320, easing: EASE.out })
      }
    }
    for (const emoji of now) {
      if (before.has(emoji)) continue
      const chip = chips.get(emoji)?.el
      if (!chip) continue
      // A chip that also slides keeps its slide (both would fight over the transform).
      if (chipsOld.has(emoji) && !moved.has(emoji)) bumpChip(chip)
      if (!supers.get(emoji)) burst(chip, emoji)
    }
    for (const [emoji, n] of supers) {
      if (n <= (supersBefore.get(emoji) ?? 0)) continue
      const chip = chips.get(emoji)?.el
      if (chip) superBurst(chip)
    }
  }, [message.reactions, meId])
  return (
    <div ref={row} className={message.reactions.length ? 'mt-1 flex flex-wrap items-center gap-1' : 'hidden'}>
      {message.reactions.map((r) => {
        const custom = customIdOf(r.emoji)
        // A deleted custom emoji has nothing left to show.
        if (custom && !emojiById.has(custom)) return null
        const mine = !!meId && r.user_ids.includes(meId)
        const supers = r.burst_user_ids?.length ?? 0
        const names = r.user_ids.map((id) => (id === meId ? 'Du' : users[id] ? memberName(spaceId, users[id]) : 'Jemand'))
        const e = findEmoji(r.emoji)
        const label = custom ? `:${emojiById.get(custom)?.name}:` : e ? `:${shortName(e)}:` : r.emoji
        return (
          <button
            key={r.emoji}
            onClick={(ev) => onToggle(r.emoji, ev.shiftKey)}
            onContextMenu={(ev) => {
              ev.preventDefault()
              ev.stopPropagation()
              onView(r.emoji)
            }}
            title={`${names.slice(0, 6).join(', ')}${names.length > 6 ? ` und ${names.length - 6} weitere` : ''} ${names.length === 1 && names[0] !== 'Du' ? 'hat' : 'haben'} mit ${label} reagiert${supers ? ` (${supers} Super)` : ''} · Shift+Klick: Super-Reaktion · Rechtsklick: alle ansehen`}
            data-tip-glyph={custom ? undefined : r.emoji}
            data-tip-img={custom ? (mediaUrl(emojiById.get(custom)?.url ?? '') ?? undefined) : undefined}
            data-mine={mine || undefined}
            data-super={supers > 0 || undefined}
            data-emoji={r.emoji}
            className={`lm-react flex h-7 items-center gap-1.5 rounded-lg border px-2 text-sm transition-colors ${
              mine ? 'border-accent/70 bg-accent-soft text-fg' : 'border-transparent bg-surface-2 text-muted hover:border-line'
            }`}
          >
            <ReactionGlyph emoji={r.emoji} />
            <RollingCount n={r.user_ids.length} className={`text-xs font-semibold tabular-nums ${mine ? 'text-accent' : ''}`} />
          </button>
        )
      })}
      <button
        onClick={(e) => onAdd(anchorOf(e.currentTarget))}
        data-react-add
        title="Reaktion hinzufügen"
        className="lm-react grid h-7 w-8 place-items-center rounded-lg bg-surface-2 text-faint opacity-50 transition-opacity group-hover:opacity-100 hover:text-fg"
      >
        <SmilePlus size={16} />
      </button>
    </div>
  )
}

const NO_USERS: Record<string, PublicUser> = {}

/** Everyone who reacted, emoji by emoji (Discord's "Reaktionen ansehen"); the hover text only names six. */
function ReactionsDialog({ message, initial, onClose }: { message: Message; initial: string; onClose: () => void }) {
  const users = useStore((s) => s.users)
  const spaceId = useChannelSpaceId(message.channel_id)
  const { emojiById } = useEmojiIndex()
  const [pick, setPick] = useState(initial)
  const shown = message.reactions.filter((r) => !customIdOf(r.emoji) || emojiById.has(customIdOf(r.emoji)!))
  const cur = shown.find((r) => r.emoji === pick) ?? shown[0]
  useEffect(() => {
    if (!cur) onClose()
  }, [cur, onClose])
  if (!cur) return null
  return (
    <Modal onClose={onClose} label="Reaktionen" className="max-w-md">
      <ModalHeader title="Reaktionen" onClose={onClose} />
      <div className="flex gap-1 overflow-x-auto px-5 pb-2" role="tablist">
        {shown.map((r) => (
          <button
            key={r.emoji}
            role="tab"
            aria-selected={r === cur}
            onClick={() => setPick(r.emoji)}
            className={`flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2 text-sm ${r === cur ? 'border-accent/70 bg-accent-soft text-fg' : 'border-transparent bg-surface-2 text-muted hover:border-line'}`}
          >
            <ReactionGlyph emoji={r.emoji} />
            <span className="text-xs font-semibold tabular-nums">{r.user_ids.length}</span>
          </button>
        ))}
      </div>
      <ul className="max-h-[50vh] overflow-y-auto px-3 pb-4">
        {cur.user_ids.map((id) => {
          const u = users[id]
          return (
            <li key={id} className="flex items-center gap-3 rounded-lg px-2 py-1.5">
              {u ? <UserAvatar user={u} size={32} /> : <span className="h-8 w-8 rounded-full bg-surface-2" />}
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate font-medium">{u ? memberName(spaceId, u) : 'Jemand'}</span>
                {u && <span className="block truncate text-xs text-faint">@{u.username}</span>}
              </span>
              {cur.burst_user_ids?.includes(id) && <span className="text-xs font-semibold text-accent">Super</span>}
            </li>
          )
        })}
      </ul>
    </Modal>
  )
}

interface ChipSnap {
  el: HTMLElement
  /** Relative to the message row. */
  left: number
  top: number
  width: number
  height: number
}

/** Spring from nothing to full size with a 119 % peak. */
function popChip(el: HTMLElement) {
  const { frames } = springFrames((t) => ({ transform: `scale(${Math.max(0, t)})`, opacity: Math.min(1, t * 2) }), { stiffness: 400, damping: 18.7 })
  play(el, frames, { duration: 560, easing: 'linear', key: 'pop' })
}

/** My reaction joined an existing chip: a short bump to 119 % at 40 % (350 ms E). */
function bumpChip(el: HTMLElement) {
  play(el, [{ transform: 'none' }, { transform: 'scale(1.19)', offset: 0.4 }, { transform: 'none' }], { duration: 350, easing: EASE.out, key: 'pop' })
}

/** A removed chip: a copy at its last place on <body> shrinks away (the real one is already gone). */
function leaveChip(old: ChipSnap, base: DOMRect) {
  if (!motionOk()) return
  const ghost = old.el.cloneNode(true) as HTMLElement
  ghost.setAttribute('aria-hidden', 'true')
  ghost.removeAttribute('data-emoji')
  Object.assign(ghost.style, {
    position: 'fixed',
    left: `${base.left + old.left}px`,
    top: `${base.top + old.top}px`,
    width: `${old.width}px`,
    height: `${old.height}px`,
    margin: '0',
    pointerEvents: 'none',
    zIndex: '5',
  })
  document.body.append(ghost)
  const a = play(ghost, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.35)', opacity: 0 }], { duration: 220, easing: EASE.in, fill: 'forwards' })
  void settled(a).then(() => ghost.remove())
}

/** A count that rolls like a counter: the old number leaves upward (or downward when it shrinks). */
function RollingCount({ n, className }: { n: number; className: string }) {
  const [state, setState] = useState<{ n: number; old: number | null; dir: number }>({ n, old: null, dir: 1 })
  if (state.n !== n) setState({ n, old: motionOk() ? state.n : null, dir: n > state.n ? 1 : -1 })
  const cur = useRef<HTMLSpanElement>(null)
  const prev = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (state.old === null) return
    const d = state.dir
    play(cur.current, [{ transform: `translateY(${d * 100}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 280, easing: EASE.out, key: 'roll' })
    const a = play(prev.current, [{ transform: 'none', opacity: 1 }, { transform: `translateY(${-d * 100}%)`, opacity: 0 }], { duration: 280, easing: EASE.out, fill: 'forwards', key: 'roll' })
    let stale = false
    void settled(a).then(() => !stale && setState((s) => (s.old === null ? s : { ...s, old: null })))
    return () => {
      stale = true
    }
  }, [state])
  return (
    <span className={`lm-count ${className}`}>
      <span ref={cur}>{n}</span>
      {state.old !== null && (
        <span ref={prev} aria-hidden>
          {state.old}
        </span>
      )}
    </span>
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

/** A saved or remote edit: the new text fades in from the accent, "(bearbeitet)" flashes up. */
function showEdited(slot: HTMLElement) {
  const body = slot.querySelector<HTMLElement>('.lm-body')
  if (!body || !motionOk()) return
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--lm-accent').trim() || '#8b5cf6'
  const color = getComputedStyle(body).color
  play(body, [{ opacity: 0.15, color: accent }, { opacity: 1, color: accent, offset: 0.35 }, { opacity: 1, color }], { duration: 760, easing: EASE.appear, key: 'edit' })
  const tag = slot.querySelector('.lm-edited')
  if (!tag) return
  const faint = getComputedStyle(tag).color
  play(
    tag,
    [
      { opacity: 0, transform: 'scale(.6)', color: accent },
      { opacity: 1, transform: 'scale(1.2)', color: accent, offset: 0.3 },
      { opacity: 1, transform: 'none', color: accent, offset: 0.55 },
      { opacity: 1, transform: 'none', color: faint },
    ],
    { duration: 1100, easing: EASE.out, key: 'edit' },
  )
}

function EditBox({ message, onDone }: { message: Message; onDone: () => void }) {
  const [text, setText] = useState(message.content)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const spellcheck = useReading((s) => s.spellcheck)
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  // Before paint (and before the row measures its grow-open target).
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 300)}px`
  }, [text])

  const save = async () => {
    // Untouched text stays as it is, even with emoticons sent unconverted earlier (else it would count as edited).
    if (text.trim() === message.content) return onDone()
    const content = resolveShortcodes(convertEmoticons(text.trim()))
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
        spellCheck={spellcheck}
        maxLength={4000}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // Enter/Esc while an input method is composing belong to it (as in the composer).
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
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
