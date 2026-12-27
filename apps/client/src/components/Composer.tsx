import { SendHorizontal, Smile, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { notifyTyping, resetTyping } from '../lib/actions'
import { sendMessage } from '../lib/connection'
import { pushRecent, replaceShortcodes, searchEmojis, shortName, shortcodeQuery } from '../lib/emoji'
import type { Emoji } from '../lib/emoji'
import type { PublicUser } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { UserAvatar } from './Avatar'
import { EmojiPicker } from './EmojiPicker'
import { Floating, anchorOf } from './Overlay'
import type { Anchor } from './Overlay'

const drafts = new Map<string, string>()
const MAX = 4000

type Suggestion = { kind: 'emoji'; emoji: Emoji } | { kind: 'user'; user: PublicUser }

interface Props {
  channelId: string
  placeholder: string
  /** Users that can be @mentioned here. */
  mentionable: PublicUser[]
  onEditLast: () => void
}

export function Composer({ channelId, placeholder, mentionable, onEditLast }: Props) {
  const [text, setText] = useState(() => drafts.get(channelId) ?? '')
  const [caret, setCaret] = useState(0)
  const [sel, setSel] = useState(0)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [picker, setPicker] = useState<Anchor | null>(null)
  const ref = useRef<HTMLTextAreaElement>(null)
  const pickerClosedAt = useRef(0)
  const conn = useStore((s) => s.conn)
  const replyId = useUi((s) => s.replyTo[channelId])
  const setReply = useUi((s) => s.setReply)
  const reply = useStore((s) => (replyId ? s.messages[channelId]?.find((m) => m.id === replyId) : undefined))
  const meId = useStore((s) => s.me?.id)
  const offline = conn !== 'online'

  // Restore draft and focus when switching channels.
  useEffect(() => {
    setText(drafts.get(channelId) ?? '')
    ref.current?.focus()
  }, [channelId])
  useEffect(() => {
    drafts.set(channelId, text)
  }, [channelId, text])
  useEffect(() => {
    if (replyId) ref.current?.focus()
  }, [replyId])
  // "Erwähnen" from a user menu inserts at the caret.
  useEffect(() => {
    const on = (e: Event) => {
      const value = (e as CustomEvent<string>).detail
      const el = ref.current
      if (!el) return
      const start = el.selectionStart ?? el.value.length
      const end = el.selectionEnd ?? el.value.length
      const next = el.value.slice(0, start) + value + el.value.slice(end)
      setText(next)
      requestAnimationFrame(() => {
        el.focus()
        el.setSelectionRange(start + value.length, start + value.length)
        setCaret(start + value.length)
      })
    }
    addEventListener('lumen:insert', on)
    return () => removeEventListener('lumen:insert', on)
  }, [])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 288)}px`
  }, [text])

  // Autocomplete for :shortcode and @mention right before the caret.
  const before = text.slice(0, caret)
  const emojiQ = shortcodeQuery(before)
  const mentionQ = /(^|\s)@([\w.-]{0,32})$/.exec(before)?.[2] ?? null
  const token = emojiQ !== null ? `:${emojiQ}` : mentionQ !== null ? `@${mentionQ}` : null
  const suggestions = useMemo<Suggestion[]>(() => {
    if (token === null || token === dismissed) return []
    if (emojiQ !== null) return searchEmojis(emojiQ, 8).map((emoji) => ({ kind: 'emoji' as const, emoji }))
    const q = (mentionQ ?? '').toLowerCase()
    return mentionable
      .filter((u) => u.id !== meId && (u.username.toLowerCase().startsWith(q) || (u.display_name ?? '').toLowerCase().startsWith(q)))
      .slice(0, 8)
      .map((user) => ({ kind: 'user' as const, user }))
  }, [token, dismissed, emojiQ, mentionQ, mentionable, meId])

  useEffect(() => setSel(0), [token])

  const insertAt = (start: number, end: number, value: string) => {
    const next = text.slice(0, start) + value + text.slice(end)
    setText(next)
    const pos = start + value.length
    requestAnimationFrame(() => {
      const el = ref.current
      if (!el) return
      el.focus()
      el.setSelectionRange(pos, pos)
      setCaret(pos)
    })
  }

  const accept = (s: Suggestion) => {
    if (!token) return
    const start = caret - token.length
    if (s.kind === 'emoji') {
      pushRecent(s.emoji.char)
      insertAt(start, caret, s.emoji.char + ' ')
    } else insertAt(start, caret, `@${s.user.username} `)
  }

  const submit = () => {
    const content = replaceShortcodes(text.trim())
    if (!content || offline || content.length > MAX) return
    sendMessage(channelId, content, reply ? replyId : undefined)
    setText('')
    setReply(channelId, undefined)
    resetTyping(channelId)
  }

  const syncCaret = () => setCaret(ref.current?.selectionStart ?? 0)

  return (
    <div className="relative px-4">
      {suggestions.length > 0 && (
        <div className="glass absolute right-4 bottom-full left-4 z-20 mb-2 overflow-hidden rounded-card border border-line bg-elevated p-1.5 shadow-2xl animate-in">
          <div className="px-2 pt-1 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-faint">
            {suggestions[0].kind === 'emoji' ? <>Emojis passend zu <span className="text-fg normal-case">{token}</span></> : 'Mitglieder'}
          </div>
          {suggestions.map((s, i) => (
            <button
              key={s.kind === 'emoji' ? s.emoji.char : s.user.id}
              onMouseDown={(e) => {
                e.preventDefault()
                accept(s)
              }}
              onMouseEnter={() => setSel(i)}
              className={`flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm ${i === sel ? 'bg-accent-soft text-fg' : 'text-muted'}`}
            >
              {s.kind === 'emoji' ? (
                <>
                  <span className="w-6 text-center text-xl leading-none">{s.emoji.char}</span>
                  <span className="font-medium">:{shortName(s.emoji)}:</span>
                  <span className="ml-auto truncate text-xs text-faint">{s.emoji.name}</span>
                </>
              ) : (
                <>
                  <UserAvatar user={s.user} size={24} />
                  <span className="font-medium text-fg">{displayName(s.user)}</span>
                  <span className="text-xs text-faint">@{s.user.username}</span>
                </>
              )}
            </button>
          ))}
        </div>
      )}

      {reply && (
        <div className="flex items-center gap-2 rounded-t-card border border-b-0 border-line bg-surface px-3 py-2 text-sm text-muted animate-in">
          <span className="min-w-0 flex-1 truncate">
            Antwort an <strong className="text-fg">{displayName(reply.author)}</strong>
            <span className="ml-2 text-faint">{reply.content.slice(0, 120)}</span>
          </span>
          <button onClick={() => setReply(channelId, undefined)} className="rounded-full p-0.5 text-faint hover:bg-surface-2 hover:text-fg" title="Antwort abbrechen (Esc)">
            <X size={16} />
          </button>
        </div>
      )}

      <div
        className={`glass flex items-end gap-2 border border-line bg-surface-2 px-3 py-2 transition-[border-color,box-shadow] focus-within:border-accent/60 focus-within:shadow-glow ${
          reply ? 'rounded-b-card' : 'rounded-card'
        }`}
      >
        <textarea
          ref={ref}
          rows={1}
          value={text}
          maxLength={MAX + 500}
          onChange={(e) => {
            setText(e.target.value)
            setCaret(e.target.selectionStart)
            setDismissed(null)
            if (e.target.value.trim()) notifyTyping(channelId)
          }}
          onSelect={syncCaret}
          onKeyDown={(e) => {
            if (suggestions.length) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setSel((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length)
                return
              }
              if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                e.preventDefault()
                accept(suggestions[sel])
                return
              }
              if (e.key === 'Escape') {
                e.preventDefault()
                setDismissed(token)
                return
              }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            } else if (e.key === 'Escape' && replyId) {
              setReply(channelId, undefined)
            } else if (e.key === 'ArrowUp' && !text) {
              e.preventDefault()
              onEditLast()
            }
          }}
          placeholder={offline ? 'Keine Verbindung – Nachrichten können gerade nicht gesendet werden' : placeholder}
          className="max-h-72 min-h-[28px] flex-1 resize-none bg-transparent py-1 leading-relaxed outline-none placeholder:text-faint"
        />
        {text.length > MAX - 200 && (
          <span className={`self-center text-xs tabular-nums ${text.length > MAX ? 'font-semibold text-danger' : 'text-faint'}`}>{MAX - text.length}</span>
        )}
        <button
          onClick={(e) => {
            if (Date.now() - pickerClosedAt.current < 250) return
            setPicker(picker ? null : anchorOf(e.currentTarget))
          }}
          className={`group/emoji p-1 transition-colors ${picker ? 'text-accent' : 'text-faint hover:text-fg'}`}
          title="Emoji auswählen"
        >
          <Smile size={22} className="transition-transform group-hover/emoji:scale-110 group-hover/emoji:rotate-6" />
        </button>
        <button
          onClick={submit}
          disabled={!text.trim() || offline || text.length > MAX}
          className="rounded-lg bg-accent p-1.5 text-on-accent shadow-glow transition-all hover:bg-accent-hover disabled:opacity-30 disabled:shadow-none"
          title="Senden"
        >
          <SendHorizontal size={18} />
        </button>
      </div>

      {picker && (
        <Floating
          anchor={picker}
          side="top"
          align="end"
          onClose={() => {
            pickerClosedAt.current = Date.now()
            setPicker(null)
          }}
        >
          <EmojiPicker
            onPick={(e) => {
              const el = ref.current
              const start = el?.selectionStart ?? text.length
              const end = el?.selectionEnd ?? text.length
              insertAt(start, end, e)
            }}
            onClose={() => {
              pickerClosedAt.current = Date.now()
              setPicker(null)
            }}
          />
        </Floating>
      )}
    </div>
  )
}
