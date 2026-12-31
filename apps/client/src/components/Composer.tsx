import { AtSign, RotateCw, CalendarPlus, EyeOff, Hash, ListChecks, FileUp, Paperclip, PlusCircle, SendHorizontal, Smile, Sparkles, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { forComposer, leftWindow } from '../lib/dropTo'
import { LargeUploadError, MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES, SPOILER, formatSize, isSpoiler, uploadAttachment } from '../lib/attachments'
import { ApiError } from '../lib/api'
import { uploadErrorText, uploadRetryable } from '../lib/uploadError'
import { editMessage, notifyTyping, openDm, resetTyping, toggleReaction } from '../lib/actions'
import { mediaUrl, sendMessage } from '../lib/connection'
import { getDraft, setDraft, useDrafts } from '../lib/drafts'
import { emojiIndex, plainText, reactionKey, resolveShortcodes, stickerIdOf, stickerMarker, useEmojiIndex } from '../lib/customEmoji'
import { emojiByCode, emojiOnlyCount, findEmoji, pushRecent, searchEmojis, shortName, shortcodeQuery, withTone } from '../lib/emoji'
import type { Emoji } from '../lib/emoji'
import type { Attachment, Channel, CustomEmoji, PublicUser } from '../lib/protocol'
import { clockOpts, useReading } from '../lib/reading'
import { useNeedsSendButton } from '../lib/mobile'
import { useStore } from '../lib/store'
import { staleFocus, useUi } from '../lib/ui'
import { setNickname, useChannelSpaceId, useMemberNamer } from '../lib/nicknames'
import { runSlash, slashSuggestions } from '../lib/slash'
import type { SlashCommand } from '../lib/slash'
import { toast } from '../lib/toast'
import { MicButton, VoiceRecorder, canRecord } from './VoiceRecorder'
import { UserAvatar } from './Avatar'
import { EmojiImage } from './CustomEmoji'
import { EventDialog } from './EventDialog'
import { PollDialog } from './PollDialog'
import { ExpressionPicker } from './StickerPicker'
import { TextFxMenu } from './TextFxMenu'
import { LargeFilesDialog } from './LargeFilesDialog'
import { Floating, Portal, anchorOf } from './Overlay'
import type { Anchor } from './Overlay'
import { EASE, motionOk, play, springFrames } from '../lib/anim'
import { enterMessages } from '../lib/msgNav'
import { convertEmoticons } from '../lib/emoticons'
import { getStickerLists, pushRecentSticker } from '../lib/stickerLists'
import { shrinkImage } from '../lib/shrinkImage'
import { animating, launchSend, nowFrame, usePresence } from './chatFx'

const MAX = 4000
/** The composer focused last (channel or thread panel): "Erwähnen" inserts there. */
let lastComposer: HTMLTextAreaElement | null = null
const inserted = new WeakSet<Event>()

/** "Zitieren" from the message menu: the text as a "> " quote into the composer of that chat. */
export const quoteInComposer = (channelId: string, text: string) =>
  dispatchEvent(new CustomEvent('lumen:quote', { detail: { channelId, text } }))

/** "um 14:30 Uhr" / "morgen um 9:05 Uhr" (for the daily large-file limit). */
function clockText(at: number) {
  const d = new Date(at)
  const time = d.toLocaleTimeString('de-DE', clockOpts())
  return `${d.toDateString() === new Date().toDateString() ? '' : 'morgen '}um ${time} Uhr`
}

interface Upload {
  key: string
  channelId: string
  file: File
  /** Object URL for image thumbnails. */
  preview: string | null
  progress: number
  att?: Attachment
  error?: string
  /** The failure may pass on another go (server fault, no line); a refusal or a limit until some time does not. */
  retry?: boolean
  abort: AbortController
}

type Suggestion =
  | { kind: 'emoji'; emoji: Emoji }
  | { kind: 'custom'; emoji: CustomEmoji }
  | { kind: 'user'; user: PublicUser }
  | { kind: 'command'; command: SlashCommand }
  | { kind: 'channel'; channel: Channel }
  | { kind: 'all'; name: 'everyone' | 'here' }

interface Props {
  channelId: string
  placeholder: string
  /** Users that can be @mentioned here. */
  mentionable: PublicUser[]
  onEditLast: () => void
}

/** No photo being shrunk (lib/shrinkImage): new files can go straight into the list. */
const DONE = Promise.resolve()

export function Composer({ channelId, placeholder, mentionable, onEditLast }: Props) {
  const [text, setText] = useState(() => getDraft(channelId))
  const [caret, setCaret] = useState(0)
  const [sel, setSel] = useState(0)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [sent, setSent] = useState(0)
  const [picker, setPicker] = useState<Anchor | null>(null)
  const [fxMenu, setFxMenu] = useState<Anchor | null>(null)
  const [eventOpen, setEventOpen] = useState(false)
  const [pollOpen, setPollOpen] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  const pickerClosedAt = useRef(0)
  // Which tab the picker opens on; `n` remounts it when a shortcut switches tabs while it is open.
  const [pickerTab, setPickerTab] = useState<{ tab: 'emoji' | 'sticker'; n: number }>({ tab: 'emoji', n: 0 })
  const emojiBtn = useRef<HTMLButtonElement>(null)
  const conn = useStore((s) => s.conn)
  const replyId = useUi((s) => s.replyTo[channelId])
  const spaceId = useChannelSpaceId(channelId)
  const nameOf = useMemberNamer(spaceId)
  const setReply = useUi((s) => s.setReply)
  const reply = useStore((s) => (replyId ? s.messages[channelId]?.find((m) => m.id === replyId) : undefined))
  // B7: the reply bar slides up from behind the field and back down; it stays while it leaves.
  const replyBar = usePresence(reply, (el) =>
    play(el, [{ ...nowFrame(el, ['height', 'opacity', 'transform']), overflow: 'hidden' }, { height: '0px', opacity: 0, transform: 'translateY(12px)', overflow: 'hidden' }], {
      duration: 220,
      easing: EASE.in,
      fill: 'forwards',
      key: 'presence',
    }),
  )
  const shownReply = replyBar.shown
  const replyVisible = !!shownReply
  useLayoutEffect(() => {
    const el = replyBar.ref.current
    if (!replyVisible || replyBar.leaving || !el) return
    // Natural height including the top border (scrollHeight leaves borders out).
    const h = el.scrollHeight + el.offsetHeight - el.clientHeight
    const from = animating(el) ? nowFrame(el, ['height', 'opacity', 'transform']) : { height: '0px', opacity: 0, transform: 'translateY(100%)' }
    play(el, [{ ...from, overflow: 'hidden' }, { height: `${h}px`, opacity: 1, transform: 'none', overflow: 'hidden' }], { duration: 300, easing: EASE.out, key: 'presence' })
  }, [replyVisible, replyBar.leaving, replyBar.ref])
  const meId = useStore((s) => s.me?.id)
  const space = useStore((s) => s.spaces.find((x) => x.id === spaceId))
  // @everyone / @here count from the server owner and in group DMs (lib/everyone): only offered there.
  const canPingAll = useStore((s) => (space ? space.owner_id === s.me?.id : s.dms[channelId]?.kind === 'group_dm'))
  const offline = conn !== 'online'
  const { emojis: customEmojis, stickers } = useEmojiIndex()
  const stickerHints = useReading((s) => s.stickerHints)
  const spellcheck = useReading((s) => s.spellcheck)
  const sendButton = useReading((s) => s.sendButton)
  const forcedSend = useNeedsSendButton()
  const [allUploads, setUploads] = useState<Upload[]>([])
  const uploads = allUploads.filter((u) => u.channelId === channelId)
  const fileInput = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const uploading = uploads.some((u) => !u.att && !u.error)
  const ready = uploads.filter((u) => u.att).map((u) => u.att!)

  // Leaving the chat drops unsent files: stop their uploads and free the previews.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  const uploadsRef = useRef(allUploads)
  uploadsRef.current = allUploads
  const addedSinceRender = useRef(0)
  addedSinceRender.current = 0
  const shrinking = useRef<Promise<void>>(DONE)
  const pendingShrinks = useRef(0)
  useEffect(
    () => () =>
      uploadsRef.current.forEach((u) => {
        if (!u.att) u.abort.abort()
        if (u.preview) URL.revokeObjectURL(u.preview)
      }),
    [],
  )
  const patch = (key: string, p: Partial<Upload>) => setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...p } : u)))
  // A large upload hit the "files stored at once" limit: offer to delete some, then continue.
  const [limited, setLimited] = useState<{ upload: Upload; message: string } | null>(null)
  const runUpload = (u: Upload) => {
    uploadAttachment(u.channelId, u.file, (progress) => patch(u.key, { progress }), u.abort.signal)
      .then((att) => patch(u.key, { att, progress: 1 }))
      .catch((e) => {
        if (u.abort.signal.aborted) return
        if (e instanceof ApiError && e.code === 'large_count_limit') {
          patch(u.key, { error: 'Wartet auf Platz auf dem Server' })
          setLimited({ upload: u, message: e.message })
          return
        }
        let error = uploadErrorText(e)
        if (e instanceof LargeUploadError && e.retryAt) error += ` Wieder möglich ${clockText(e.retryAt)}.`
        patch(u.key, { error, retry: uploadRetryable(e) })
      })
  }
  const addFiles = (files: File[]) => {
    const room = MAX_ATTACHMENTS - uploads.length
    const take = files.slice(0, Math.max(room, 0))
    // Shrinking takes a moment per photo: one photo after the other (a few big ones at once would fill the
    // memory), and every drop waits for the one before, so the files keep the order they came in.
    if (!useReading.getState().shrinkUploads && shrinking.current === DONE) return queueFiles(take)
    pendingShrinks.current++
    shrinking.current = shrinking.current
      .then(async () => {
        const ready: File[] = []
        for (const f of take) {
          if (!alive.current) return
          ready.push(useReading.getState().shrinkUploads ? await shrinkImage(f) : f)
        }
        if (alive.current) queueFiles(ready)
      })
      // A failed drop must not stop the ones after it (nor end as an unhandled rejection).
      .catch(() => {})
      .finally(() => {
        if (--pendingShrinks.current === 0) shrinking.current = DONE
      })
  }
  const queueFiles = (files: File[]) => {
    // Counted again here: other files may have joined while photos were being shrunk (also ones added
    // since the last render, which the list in the ref does not have yet).
    const free = MAX_ATTACHMENTS - uploadsRef.current.filter((u) => u.channelId === channelId).length - addedSinceRender.current
    const take = files.slice(0, Math.max(free, 0))
    addedSinceRender.current += take.length
    for (const file of take) {
      const u: Upload = {
        key: crypto.randomUUID(),
        channelId,
        file,
        preview: /^image\/(png|jpeg|gif|webp)$/.test(file.type) ? URL.createObjectURL(file) : null,
        progress: 0,
        abort: new AbortController(),
      }
      setUploads((list) => [...list, u])
      runUpload(u)
    }
    ref.current?.focus()
  }
  // Spoiler like in Discord: the file name starts with "SPOILER_". The name is fixed once uploaded, so the
  // file goes up again under the other name (the server drops the unsent first upload by itself).
  const toggleSpoiler = (u: Upload) => reupload(u, isSpoiler(u.file.name) ? u.file.name.slice(SPOILER.length) || 'datei' : SPOILER + u.file.name)
  // Renaming before sending (Discord's pencil on an upload) goes the same way. The ending stays, so the file
  // still opens as what it is; the SPOILER_ mark too.
  const renameUpload = (u: Upload, wanted: string) => {
    const ext = fileEnding(u.file.name)
    // eslint-disable-next-line no-control-regex -- control characters do not belong in a file name
    let name = [...wanted.replace(/[\\/\u0000-\u001f]/g, '').trim()].slice(0, 120).join('')
    if (isSpoiler(name)) name = name.slice(SPOILER.length)
    if (ext && !name.toLowerCase().endsWith(ext.toLowerCase())) name += ext
    if (!name || name === ext) return
    if (isSpoiler(u.file.name)) name = SPOILER + name
    if (name !== u.file.name) reupload(u, name)
  }
  const reupload = (u: Upload, name: string) => {
    u.abort.abort()
    const next: Upload = { ...u, key: crypto.randomUUID(), file: new File([u.file], name, { type: u.file.type, lastModified: u.file.lastModified }), progress: 0, att: undefined, error: undefined, abort: new AbortController() }
    setUploads((list) => list.map((x) => (x.key === u.key ? next : x)))
    runUpload(next)
  }
  // Voice message: recorded in the bar over the input row, then uploaded and sent at once (as on Discord).
  const [voice, setVoice] = useState(false)
  const [voiceSending, setVoiceSending] = useState(false)
  useEffect(() => setVoice(false), [channelId])
  const sendVoice = (file: File) => {
    const to = channelId
    const replyTo = reply ? replyId : undefined
    setVoiceSending(true)
    uploadAttachment(to, file, () => {}, new AbortController().signal)
      .then((att) => {
        sendMessage(to, '', replyTo, [att])
        if (replyTo) setReply(to, undefined)
      })
      .catch((e) => toast(e instanceof Error ? e.message : 'Die Sprachnachricht ließ sich nicht senden.', { kind: 'error' }))
      .finally(() => setVoiceSending(false))
  }
  // The card of a failed upload offers another go (the server was down, the line dropped): same file, same place.
  const retryUpload = (u: Upload) => {
    // Only the card as it is now: renamed or removed meanwhile, nothing starts.
    const now = uploadsRef.current.find((x) => x.key === u.key)
    if (!now?.error) return
    const again: Upload = { ...now, progress: 0, error: undefined, retry: undefined, att: undefined, abort: new AbortController() }
    setUploads((list) => list.map((x) => (x.key === u.key ? again : x)))
    runUpload(again)
  }
  const removeUpload = (u: Upload) => {
    u.abort.abort()
    if (u.preview) URL.revokeObjectURL(u.preview)
    setUploads((list) => list.filter((x) => x.key !== u.key))
  }

  // Drop files anywhere in the window. Several chats can be open at once (docked, floating, a thread panel):
  // each input takes the drops on its own chat, the main one also those outside any chat. Rows, people and
  // tabs are lib/dropTo's (sent there straight away).
  useEffect(() => {
    let idle = 0
    const mine = (e: DragEvent) => {
      if (!forComposer(e)) return false
      const root = ref.current?.closest('[data-drop-chat]')
      const at = (e.target as Element | null)?.closest?.('[data-drop-chat]')
      return at ? at === root : !!root?.hasAttribute('data-drop-main')
    }
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return
      const yes = mine(e)
      if (yes) e.preventDefault()
      setDragging(yes)
      // No dragover for a moment: the drag left the window or ended elsewhere.
      clearTimeout(idle)
      idle = window.setTimeout(() => setDragging(false), 400)
    }
    const leave = (e: DragEvent) => leftWindow(e) && setDragging(false)
    const drop = (e: DragEvent) => {
      clearTimeout(idle)
      setDragging(false)
      if (!mine(e)) return
      e.preventDefault()
      addFilesRef.current(Array.from(e.dataTransfer?.files ?? []))
    }
    // A picture dragged in from another chat (lib/dropTo fetched the file).
    const root = ref.current?.closest('[data-drop-chat]')
    const add = (e: Event) => addFilesRef.current((e as CustomEvent<File[]>).detail)
    root?.addEventListener('lm-add-files', add)
    addEventListener('dragover', over)
    addEventListener('dragleave', leave)
    addEventListener('drop', drop)
    return () => {
      clearTimeout(idle)
      root?.removeEventListener('lm-add-files', add)
      removeEventListener('dragover', over)
      removeEventListener('dragleave', leave)
      removeEventListener('drop', drop)
    }
  }, [])
  const addFilesRef = useRef(addFiles)
  addFilesRef.current = addFiles

  // Restore draft and focus when switching channels.
  useEffect(() => {
    // The caret goes to the end of the other chat's draft, not where it stood in this one (the popups read text before it).
    const draft = getDraft(channelId)
    setText(draft)
    setCaret(draft.length)
    ref.current?.focus()
  }, [channelId])
  useEffect(() => {
    setDraft(channelId, text)
  }, [channelId, text])
  // Changed from outside (text dropped on this chat's row, the draft list): take it over, so the next
  // keystroke doesn't write the old text back. A blank text is stored as no draft, so it counts as equal.
  const storedDraft = useDrafts((s) => s.drafts[channelId] ?? '')
  useEffect(() => {
    setText((t) => (storedDraft !== (t.trim() ? t : '') ? storedDraft : t))
  }, [storedDraft])
  // "Schreiben" from a channel menu or the draft list: put the cursor in this composer.
  const focusRequest = useUi((s) => s.focusRequest)
  useEffect(() => {
    if (focusRequest?.kind !== 'composer' || focusRequest.channelId !== channelId) return
    if (!staleFocus(focusRequest)) ref.current?.focus()
    useUi.getState().requestFocus(null)
  }, [focusRequest, channelId])
  useEffect(() => {
    if (replyId) ref.current?.focus()
  }, [replyId])
  // "Erwähnen" from a user menu inserts at the caret (of the composer used last, when a thread is open too).
  useEffect(() => {
    const el0 = ref.current
    const mark = () => (lastComposer = el0)
    el0?.addEventListener('focus', mark)
    // Focused on mount before the listener was there.
    if (el0 && document.activeElement === el0) lastComposer = el0
    const on = (e: Event) => {
      const value = (e as CustomEvent<string>).detail
      const el = ref.current
      if (!el) return
      if (lastComposer && lastComposer !== el && lastComposer.isConnected) return
      // No composer used yet (or it closed): only the first one takes it, not every open chat.
      if (inserted.has(e)) return
      inserted.add(e)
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
    return () => {
      removeEventListener('lumen:insert', on)
      el0?.removeEventListener('focus', mark)
    }
  }, [])

  // "Zitieren": the quote goes in at the caret, on lines of its own; the caret ends up below it.
  useEffect(() => {
    const on = (e: Event) => {
      const { channelId: target, text: quoted } = (e as CustomEvent<{ channelId: string; text: string }>).detail
      const el = ref.current
      if (!el || target !== channelId) return
      const start = el.selectionStart ?? el.value.length
      const end = el.selectionEnd ?? el.value.length
      const lead = start > 0 && el.value[start - 1] !== '\n' ? '\n' : ''
      const room = MAX - (el.value.length - (end - start)) - lead.length - 1
      let block = quoted
        .trim()
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n')
      // Cut by whole characters, counted like MAX (an emoji takes two).
      if (block.length > room) {
        let cut = ''
        for (const ch of block) {
          if (cut.length + ch.length > room - 1) break
          cut += ch
        }
        block = cut + '…'
      }
      if (room < 3) return
      const value = `${lead}${block}\n`
      setText(el.value.slice(0, start) + value + el.value.slice(end))
      requestAnimationFrame(() => {
        el.focus()
        el.setSelectionRange(start + value.length, start + value.length)
        setCaret(start + value.length)
      })
    }
    addEventListener('lumen:quote', on)
    return () => removeEventListener('lumen:quote', on)
  }, [channelId])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 288)}px`
  }, [text])

  // Autocomplete for /command (at the very start), :shortcode, @mention and #channel right before the caret.
  const before = text.slice(0, caret)
  const inSpace = !!spaceId
  const slash = slashSuggestions(before, inSpace)
  const emojiQ = slash ? null : shortcodeQuery(before)
  const mentionQ = slash ? null : (/(^|\s)@([\p{L}\p{N}_.-]{0,32})$/u.exec(before)?.[2] ?? null)
  const channelQ = slash || !space ? null : (/(^|\s)#([\wäöüß-]{0,32})$/.exec(before)?.[2] ?? null)
  const token = slash
    ? `/${slash.query}`
    : emojiQ !== null
      ? `:${emojiQ}`
      : mentionQ !== null
        ? `@${mentionQ}`
        : channelQ !== null
          ? `#${channelQ}`
          : null
  const suggestions = useMemo<Suggestion[]>(() => {
    if (token === null || token === dismissed) return []
    if (slash) return slash.commands.map((command) => ({ kind: 'command' as const, command }))
    if (emojiQ !== null) {
      const q = emojiQ.toLowerCase()
      const custom = customEmojis
        .filter((e) => e.name.includes(q))
        .sort((a, b) => Number(b.name.startsWith(q)) - Number(a.name.startsWith(q)))
        .slice(0, 4)
        .map((emoji) => ({ kind: 'custom' as const, emoji }))
      return [...custom, ...searchEmojis(emojiQ, 8 - custom.length).map((emoji) => ({ kind: 'emoji' as const, emoji }))]
    }
    if (channelQ !== null) {
      const q = channelQ.toLowerCase()
      return (space?.categories ?? [])
        .flatMap((c) => c.channels)
        .filter((c) => c.kind === 'text' && c.name.startsWith(q))
        .slice(0, 8)
        .map((channel) => ({ kind: 'channel' as const, channel }))
    }
    const q = (mentionQ ?? '').toLowerCase()
    const users = mentionable
      .filter((u) => u.id !== meId && (u.username.toLowerCase().startsWith(q) || (u.display_name ?? '').toLowerCase().startsWith(q) || nameOf(u).toLowerCase().startsWith(q)))
      .slice(0, 8)
      .map((user) => ({ kind: 'user' as const, user }))
    const all = canPingAll && q ? (['everyone', 'here'] as const).filter((n) => n.startsWith(q)).map((name) => ({ kind: 'all' as const, name })) : []
    return [...users.slice(0, 8 - all.length), ...all]
    // eslint-disable-next-line react-hooks/exhaustive-deps -- slash follows token and inSpace
  }, [token, dismissed, emojiQ, mentionQ, channelQ, space, mentionable, meId, customEmojis, nameOf, inSpace, canPingAll])

  // A list that shrinks under the same token (people loaded meanwhile) starts over too: the highlight and Enter agree.
  useEffect(() => setSel(0), [token, suggestions.length])

  // Sticker suggestions (Discord's "Sticker-Vorschläge"): text that is just one word or emoji matching a sticker's
  // name or emoji offers those stickers; a click sends the sticker instead of the text. Never with files waiting,
  // which a sticker message would leave behind.
  const word = text.trim().toLowerCase()
  const stickerFits = useMemo(() => {
    if (!stickerHints || !word || word.length > 32 || /\s/.test(word) || !stickers.length) return []
    const bare = word.replace(/^:|:$/g, '')
    const { fav, recent } = getStickerLists()
    const mine = (id: string) => (fav.includes(id) ? 2 : recent.includes(id) ? 1 : 0)
    // A name matches from the start of one of its words, from 3 letters on ("ok" alone offers nothing).
    const named = (name: string) => [...bare].length >= 3 && name.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(bare))
    return stickers
      .filter((st) => (st.emoji && st.emoji.replace(/\uFE0F/g, '') === text.trim().replace(/\uFE0F/g, '')) || named(st.name))
      // Name from the start first, then my favourites, then the ones I sent lately.
      .sort((a, b) => Number(b.name.toLowerCase().startsWith(bare)) - Number(a.name.toLowerCase().startsWith(bare)) || mine(b.id) - mine(a.id))
      .slice(0, 4)
  }, [stickerHints, word, text, stickers])
  const sendSticker = (st: { id: string }) => {
    if (offline) return
    sendMessage(channelId, stickerMarker(st.id), reply ? replyId : undefined)
    pushRecentSticker(st.id, (x) => emojiIndex().stickerById.has(x))
    setReply(channelId, undefined)
    clearField()
  }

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
      insertAt(start, caret, withTone(s.emoji.char) + ' ')
    } else if (s.kind === 'custom') insertAt(start, caret, `:${s.emoji.name}: `)
    else if (s.kind === 'command') insertAt(start, caret, `/${s.command.name}${s.command.args ? ' ' : ''}`)
    else if (s.kind === 'channel') insertAt(start, caret, `#${s.channel.name} `)
    else if (s.kind === 'all') insertAt(start, caret, `@${s.name} `)
    else insertAt(start, caret, `@${s.user.username} `)
  }

  /** Clears the field after a command that sent nothing (or something else) from here. */
  const clearField = () => {
    setText('')
    setSent((n) => n + 1)
    resetTyping(channelId)
  }

  // Discord's two shorthands: "+:emoji:" (or +😂) reacts to the last message, "s/alt/neu" fixes my last one.
  // Anything that does not fit (an unknown emoji, no message yet) is sent as plain text, as Discord does.
  const offlineNote = () => (toast('Keine Verbindung – versuch es gleich nochmal.', { kind: 'error' }), true)
  const quickCommand = (t: string): boolean => {
    const list = useStore.getState().messages[channelId] ?? []
    const plus = /^\+(\S+)$/.exec(t)
    if (plus) {
      const target = [...list].reverse().find((m) => !m.pending)
      const key = reactionFor(plus[1])
      if (!target || !key) return false
      if (offline) return offlineNote()
      if (!key.startsWith('c:')) pushRecent(key)
      // A failed one brings the text back, so it can be tried again.
      toggleReaction(target, key).catch((e) => (setText((now) => now || t), toast(e instanceof Error ? e.message : 'Reaktion fehlgeschlagen', { kind: 'error' })))
      clearField()
      return true
    }
    const sub = /^s\/([^/\n]+)\/([^/\n]*)\/?$/.exec(t)
    if (!sub) return false
    // My last message with text: a picture or a sticker after it is skipped.
    const own = [...list].reverse().find((m) => m.author.id === meId && !m.pending && !m.failed && !!m.content.trim() && !stickerIdOf(m.content))
    if (!own) return false
    if (!own.content.includes(sub[1])) {
      toast(`„${sub[1]}“ steht nicht in deiner letzten Nachricht.`, { kind: 'error' })
      return true
    }
    const next = own.content.replace(sub[1], () => sub[2]).trim()
    if (!next || next.length > MAX) {
      toast(next ? `Die Nachricht würde zu lang (höchstens ${MAX} Zeichen).` : 'Danach wäre die Nachricht leer – zum Löschen nimm das Menü der Nachricht.', { kind: 'error' })
      return true
    }
    if (offline) return offlineNote()
    if (next !== own.content)
      editMessage(own, next).catch((e) => (setText((now) => now || t), toast(e instanceof Error ? e.message : 'Bearbeiten fehlgeschlagen', { kind: 'error' })))
    clearField()
    return true
  }

  const submit = () => {
    if (!ready.length && quickCommand(text.trim())) return
    const cmd = ready.length ? null : runSlash(text.trim(), inSpace)
    if (cmd?.kind === 'error') {
      toast(cmd.message, { kind: 'error' })
      return
    }
    if (cmd?.kind === 'insert') {
      insertAt(0, text.length, cmd.content)
      return
    }
    if (cmd?.kind === 'dm') {
      if (offline) return void offlineNote()
      // Files still on their way belong to this chat, not to the DM: send them first (or take them out).
      if (uploading) {
        toast('Erst die Anhänge hier fertig senden oder entfernen.', { kind: 'error' })
        return
      }
      const s = useStore.getState()
      const who = cmd.who.toLowerCase()
      const known = Object.values(s.users).filter((u) => u.id !== meId)
      const byName = known.filter((u) => (u.display_name ?? '').toLowerCase() === who)
      const user = known.find((u) => u.username.toLowerCase() === who) ?? (byName.length === 1 ? byName[0] : undefined)
      if (!user) {
        toast(`Niemanden namens „${cmd.who}“ gefunden.`, { kind: 'error' })
        return
      }
      const content = resolveShortcodes(convertEmoticons(cmd.content))
      if (content.length > MAX) {
        toast(`Die Nachricht ist zu lang (höchstens ${MAX} Zeichen).`, { kind: 'error' })
        return
      }
      const t = text
      clearField()
      setReply(channelId, undefined)
      openDm([user.id])
        .then((dm) => {
          if (content) sendMessage(dm.id, content)
          useUi.getState().openHome(dm.id)
        })
        .catch((e) => (setText((now) => now || t), toast(e instanceof Error ? e.message : 'Direktnachricht fehlgeschlagen', { kind: 'error' })))
      return
    }
    if (cmd?.kind === 'action') {
      if (cmd.name === 'umfrage') setPollOpen(true)
      else if (cmd.name === 'event') setEventOpen(true)
      else if (spaceId && meId) {
        const name = cmd.arg
        void setNickname(spaceId, meId, name || null).then((err) =>
          toast(err ?? (name ? `Dein Spitzname hier ist jetzt „${name}“.` : 'Dein Spitzname hier ist zurückgesetzt.'), { kind: err ? 'error' : 'ok' }),
        )
      }
      clearField()
      return
    }
    const content = cmd ? cmd.content : resolveShortcodes(convertEmoticons(text.trim()))
    // Commands and server emoji (:name: becomes <:name:id>) make the text longer than the counter showed.
    if (content.length > MAX) {
      toast(`${cmd ? 'Mit dem Befehl' : 'Mit den Server-Emojis'} wird die Nachricht zu lang (höchstens ${MAX} Zeichen).`, { kind: 'error' })
      return
    }
    if ((!content && !ready.length) || uploading || offline || content.length > MAX) return
    // Photos still being made smaller aren't in the list yet, and a failed file would quietly stay behind.
    if (pendingShrinks.current > 0) return toast('Die Bilder werden noch vorbereitet, einen Moment.')
    if (uploads.some((u) => u.error)) return toast('Eine Datei ist nicht hochgeladen. Versuch es erneut oder nimm sie raus.', { kind: 'error' })
    sendMessage(channelId, content, reply ? replyId : undefined, ready)
    // B2: the text lifts off as a ghost (measured before the field clears) and lands in its new row.
    const list = useStore.getState().messages[channelId]
    const sentMsg = list?.[list.length - 1]
    if (sentMsg?.author.id === meId && sentMsg.content === content && sentMsg.nonce) launchSend(channelId, sentMsg.nonce, ref.current, text.trim())
    setUploads((list) =>
      list.filter((u) => {
        const sent = u.channelId === channelId && !!u.att
        if (sent && u.preview) URL.revokeObjectURL(u.preview)
        return !sent
      }),
    )
    setText('')
    setSent((n) => n + 1)
    setReply(channelId, undefined)
    resetTyping(channelId)
  }

  // Ctrl+B / Ctrl+E / Ctrl+Shift+S: wrap the selection (or the caret) in markers and keep the selection inside them.
  /** Puts the marker around the selection, or takes it away again when the selection already has it. */
  const wrap = (open: string, close = open) => {
    const el = ref.current
    if (!el) return
    const start = el.selectionStart
    const end = el.selectionEnd
    // "*" (italic) next to "**" (bold): only an odd number of stars on both sides means italic is there already.
    const stars = (s: string) => s.length - s.replace(/^\*+/, '').length
    const wrapped =
      open === '*' && close === '*'
        ? stars([...text.slice(0, start)].reverse().join('')) % 2 === 1 && stars(text.slice(end)) % 2 === 1
        : text.slice(start - open.length, start) === open && text.slice(end, end + close.length) === close
    const next = wrapped
      ? text.slice(0, start - open.length) + text.slice(start, end) + text.slice(end + close.length)
      : text.slice(0, start) + open + text.slice(start, end) + close + text.slice(end)
    if (next.length > MAX) return
    const shift = wrapped ? -open.length : open.length
    setText(next)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + shift, end + shift)
      setCaret(start + shift)
      setHasSel(end > start)
    })
  }

  /** "> " in front of every selected line (or off again when they all have it). */
  const quoteLines = () => {
    const el = ref.current
    if (!el) return
    const from = el.selectionStart ? text.lastIndexOf('\n', el.selectionStart - 1) + 1 : 0
    const nl = text.indexOf('\n', Math.max(el.selectionEnd - 1, from))
    const to = nl < 0 ? text.length : nl
    const lines = text.slice(from, to).split('\n')
    const quoted = lines.every((l) => l.startsWith('> '))
    const block = lines.map((l) => (quoted ? l.slice(2) : `> ${l}`)).join('\n')
    const next = text.slice(0, from) + block + text.slice(to)
    if (next.length > MAX) return
    setText(next)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(from, from + block.length)
      setCaret(from)
      setHasSel(block.length > 0)
    })
  }

  // A selection in the composer shows the formatting bar above it.
  const [hasSel, setHasSel] = useState(false)
  const syncCaret = () => {
    const el = ref.current
    setCaret(el?.selectionStart ?? 0)
    setHasSel(!!el && el.selectionEnd > el.selectionStart)
  }

  return (
    <div className="lm-composer relative px-4">
      {hasSel && suggestions.length === 0 && <FormatBar wrap={wrap} quote={quoteLines} />}
      {suggestions.length === 0 && !hasSel && !uploads.length && !offline && stickerFits.length > 0 && (
        <div className="glass absolute bottom-full left-4 z-20 mb-2 rounded-card border border-line bg-elevated p-1.5 shadow-2xl animate-in">
          <div className="px-1.5 pb-1 text-[11px] font-bold uppercase tracking-wider text-faint">Sticker senden</div>
          <div className="flex gap-1.5">
            {stickerFits.map((st) => (
              <button
                key={st.id}
                type="button"
                title={`Sticker „${st.name}“ senden`}
                onMouseDown={(e) => {
                  e.preventDefault()
                  sendSticker(st)
                }}
                // Keyboard (focused button, Enter or Space): a click without a pointer press before it.
                onClick={(e) => e.detail === 0 && sendSticker(st)}
                className="grid h-20 w-20 place-items-center rounded-lg p-1 hover:bg-accent-soft"
              >
                <img src={mediaUrl(st.url) ?? ''} alt={st.name} draggable={false} className="max-h-full max-w-full object-contain" />
              </button>
            ))}
          </div>
        </div>
      )}
      {suggestions.length > 0 && (
        <div className="glass absolute right-4 bottom-full left-4 z-20 mb-2 overflow-hidden rounded-card border border-line bg-elevated p-1.5 shadow-2xl animate-in">
          <div className="px-2 pt-1 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-faint">
            {suggestions[0].kind === 'command' ? (
              'Befehle'
            ) : suggestions[0].kind === 'channel' ? (
              'Kanäle'
            ) : suggestions[0].kind !== 'user' && suggestions[0].kind !== 'all' ? (
              <>
                Emojis passend zu <span className="text-fg normal-case">{token}</span>
              </>
            ) : (
              'Mitglieder'
            )}
          </div>
          {suggestions.map((s, i) => (
            <button
              key={s.kind === 'emoji' ? s.emoji.char : s.kind === 'custom' ? s.emoji.id : s.kind === 'command' ? s.command.name : s.kind === 'channel' ? s.channel.id : s.kind === 'all' ? s.name : s.user.id}
              onMouseDown={(e) => {
                e.preventDefault()
                accept(s)
              }}
              onMouseEnter={() => setSel(i)}
              className={`flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm ${i === sel ? 'bg-accent-soft text-fg' : 'text-muted'}`}
            >
              {s.kind === 'command' ? (
                <>
                  <span className="w-6 text-center font-mono text-base leading-none text-faint">/</span>
                  <span className="shrink-0 font-medium text-fg">
                    {s.command.name}
                    {s.command.args && <span className="ml-1.5 font-normal text-faint">{s.command.args}</span>}
                  </span>
                  <span className="ml-auto truncate pl-3 text-xs text-faint">{s.command.description}</span>
                </>
              ) : s.kind === 'channel' ? (
                <>
                  <Hash size={18} className="w-6 shrink-0 text-faint" />
                  <span className="font-medium text-fg">{s.channel.name}</span>
                </>
              ) : s.kind === 'all' ? (
                <>
                  <AtSign size={18} className="w-6 shrink-0 text-faint" />
                  <span className="font-medium text-fg">@{s.name}</span>
                  <span className="ml-auto truncate pl-3 text-xs text-faint">{s.name === 'everyone' ? 'Alle, die hier mitlesen' : 'Alle, die gerade online sind'}</span>
                </>
              ) : s.kind === 'custom' ? (
                <>
                  <EmojiImage emoji={s.emoji} big className="!h-6 !w-6" />
                  <span className="font-medium">:{s.emoji.name}:</span>
                  <span className="ml-auto truncate text-xs text-faint">Eigenes Emoji</span>
                </>
              ) : s.kind === 'emoji' ? (
                <>
                  <span className="w-6 text-center text-xl leading-none">{withTone(s.emoji.char)}</span>
                  <span className="font-medium">:{shortName(s.emoji)}:</span>
                  <span className="ml-auto truncate text-xs text-faint">{s.emoji.name}</span>
                </>
              ) : (
                <>
                  <UserAvatar user={s.user} size={24} />
                  <span className="font-medium text-fg">{nameOf(s.user)}</span>
                  <span className="text-xs text-faint">@{s.user.username}</span>
                </>
              )}
            </button>
          ))}
        </div>
      )}

      {shownReply && (
        <div
          ref={replyBar.bind}
          className="flex items-center gap-2 rounded-t-card border border-b-0 border-line bg-surface px-3 py-2 text-sm text-muted"
        >
          <span className="min-w-0 flex-1 truncate">
            Antwort an <strong className="text-fg">{nameOf(shownReply.author)}</strong>
            <span className="ml-2 text-faint">{[...plainText(shownReply.content)].slice(0, 120).join('')}</span>
          </span>
          <button
            onClick={() => setReply(channelId, undefined)}
            tabIndex={replyBar.leaving ? -1 : undefined}
            className="rounded-full p-0.5 text-faint hover:bg-surface-2 hover:text-fg"
            title="Antwort abbrechen (Esc)"
          >
            <X size={16} />
          </button>
        </div>
      )}

      <div
        className={`lm-write glass relative border border-line bg-surface-2 transition-[border-color,box-shadow] focus-within:border-accent/60 focus-within:shadow-glow ${
          shownReply ? 'rounded-b-card' : 'rounded-card'
        }`}
      >
        <span className="lm-focusline" aria-hidden />
        {uploads.length > 0 && (
          <div className="flex gap-2 overflow-x-auto border-b border-line px-3 pt-3 pb-2.5">
            {limited && (
              <LargeFilesDialog
                message={limited.message}
                onFreed={() => {
                  const u = limited.upload
                  setLimited(null)
                  patch(u.key, { error: undefined, progress: 0 })
                  runUpload(u)
                }}
                onClose={() => {
                  patch(limited.upload.key, { error: 'Zu viele große Dateien auf dem Server' })
                  setLimited(null)
                }}
              />
            )}
            {uploads.map((u) => (
              <UploadCard key={u.key} u={u} onRemove={() => removeUpload(u)} onRetry={u.error && u.retry && limited?.upload.key !== u.key ? () => retryUpload(u) : undefined} onSpoiler={u.file.size <= MAX_ATTACHMENT_BYTES ? () => toggleSpoiler(u) : undefined} onRename={u.file.size <= MAX_ATTACHMENT_BYTES ? (name) => renameUpload(u, name) : undefined} />
            ))}
          </div>
        )}
        <div className={`relative flex items-end gap-2 px-3 py-2 ${voice ? '[&>:not([role=group])]:invisible' : ''}`}>
        {voice && <VoiceRecorder onSend={sendVoice} onClose={() => (setVoice(false), ref.current?.focus())} />}
        <button
          onClick={() => fileInput.current?.click()}
          disabled={offline || uploads.length >= MAX_ATTACHMENTS}
          className="group/plus p-1 text-faint transition-colors hover:text-fg disabled:opacity-40"
          title="Datei hochladen (bis 5 GB)"
        >
          <PlusCircle size={22} className="transition-transform group-hover/plus:rotate-90" />
        </button>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
        <textarea
          ref={ref}
          rows={1}
          spellCheck={spellcheck}
          value={text}
          maxLength={MAX + 500}
          onChange={(e) => {
            setText(e.target.value)
            setCaret(e.target.selectionStart)
            setHasSel(false)
            setDismissed(null)
            if (e.target.value.trim()) notifyTyping(channelId)
          }}
          onSelect={syncCaret}
          onBlur={() => setHasSel(false)}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.files)
            if (offline) return
            if (!files.length) {
              // Too long for a message (as in Discord): the pasted text comes along as "message.txt" instead.
              const pasted = e.clipboardData.getData('text/plain')
              const { selectionStart: from, selectionEnd: to } = e.currentTarget
              // A link pasted over selected words makes them a [masked link](url), as in Discord.
              const url = pasted.trim()
              const words = text.slice(from, to)
              // Not inside `code` or an existing [link](…), and only while the message stays short enough.
              const inCode = (text.slice(0, from).match(/`/g)?.length ?? 0) % 2 === 1
              const inLink = /\[$|\]\($/.test(text.slice(0, from)) || /^\]/.test(text.slice(to))
              const fits = text.length + url.length + 4 <= MAX
              if (to > from && fits && !inCode && !inLink && /^https?:\/\/[^\s<>()]+$/.test(url) && !/^https?:\/\//.test(words.trim()) && !/[\n[\]]/.test(words) && words.trim() && words.length <= 200) {
                e.preventDefault()
                insertAt(from, to, `[${words}](${url})`)
                return
              }
              const sel = to - from
              if (text.length - sel + pasted.length <= MAX || uploads.length >= MAX_ATTACHMENTS) return
              e.preventDefault()
              addFiles([new File([pasted], 'message.txt', { type: 'text/plain' })])
              toast('Der Text ist zu lang für eine Nachricht und kommt als Datei mit.')
              return
            }
            e.preventDefault()
            addFiles(files)
          }}
          onKeyDown={(e) => {
            // An IME composition (keyCode 229 on some browsers) owns Tab, Enter and the arrows until it commits.
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.nativeEvent.isComposing) {
              const k = e.key.toLowerCase()
              // Ctrl+Shift+U: pick a file to upload (Discord's shortcut).
              if (e.shiftKey && k === 'u') {
                e.preventDefault()
                if (!offline && uploads.length < MAX_ATTACHMENTS) fileInput.current?.click()
                return
              }
              const fmt = e.shiftKey
                ? k === 's'
                  ? '||'
                  : k === 'x'
                    ? '~~'
                    : null
                : k === 'b'
                  ? '**'
                  : k === 'i'
                    ? '*'
                    : k === 'u'
                      ? '__'
                      : k === 'e'
                        ? '`'
                        : null
              // Ctrl+I / Ctrl+U without a selection open the mentions and the member list (navKeys), as in Discord.
              const t = e.currentTarget
              if (fmt && !e.shiftKey && (k === 'i' || k === 'u') && t.selectionStart === t.selectionEnd) return
              // Ctrl+E (without a selection) / Ctrl+S: emoji or sticker picker, as in Discord.
              if (!e.shiftKey && ((k === 'e' && t.selectionStart === t.selectionEnd) || k === 's')) {
                e.preventDefault()
                if (emojiBtn.current) {
                  const tab = k === 'e' ? 'emoji' : 'sticker'
                  // Same tab while open: keep it as it is (search, scroll).
                  setPickerTab((p) => (picker && p.tab === tab ? p : { tab, n: p.n + 1 }))
                  if (!picker) setPicker(anchorOf(emojiBtn.current))
                }
                return
              }
              if (fmt) {
                e.preventDefault()
                wrap(fmt)
                return
              }
            }
            if (suggestions.length) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setSel((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length)
                return
              }
              // Tab only completes a clear pick; with several @ or # matches it keeps its normal focus move.
              const clear = suggestions.length === 1 || (suggestions[0].kind !== 'user' && suggestions[0].kind !== 'channel')
              // "/shrug" typed out in full: Enter sends it rather than completing it again.
              // The list can shrink under the selection (a channel renamed meanwhile): stay on its last entry.
              const cur = suggestions[Math.min(sel, suggestions.length - 1)]
              const typedOut = (cur.kind === 'command' && token === `/${cur.command.name}`) || (cur.kind === 'all' && token === `@${cur.name}`)
              // A bare "#" is common in ordinary text ("Platz #"): Enter sends it, only Tab or a click picks a channel.
              const bareHash = cur.kind === 'channel' && token === '#'
              if ((e.key === 'Tab' && !e.shiftKey && clear) || (e.key === 'Enter' && !e.shiftKey && !typedOut && !bareHash)) {
                e.preventDefault()
                accept(cur)
                return
              }
              if (e.key === 'Escape') {
                e.preventDefault()
                setDismissed(token)
                return
              }
            }
            // Shift+Tab: into the messages above, newest first (lib/msgNav), as in Discord.
            if (e.key === 'Tab' && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && enterMessages(e.currentTarget)) {
              e.preventDefault()
              return
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            } else if (e.key === 'Escape' && replyId) {
              setReply(channelId, undefined)
            } else if (e.key === 'ArrowUp' && !text && !e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
              // Plain ↑ only: Alt+Shift+↑ (unread channel) and the like belong to other shortcuts.
              e.preventDefault()
              onEditLast()
            }
          }}
          placeholder={offline ? 'Keine Verbindung – Nachrichten können gerade nicht gesendet werden' : placeholder}
          className="max-h-72 min-h-[28px] flex-1 resize-none bg-transparent py-1 leading-relaxed lm-caret caret-[var(--lm-accent-2)] outline-none placeholder:text-faint placeholder:transition-opacity focus:placeholder:opacity-70"
        />
        {text.length > MAX - 200 && (
          <span className={`self-center text-xs tabular-nums ${text.length > MAX ? 'font-semibold text-danger' : 'text-faint'}`}>{MAX - text.length}</span>
        )}
        <button
          onClick={() => setEventOpen(true)}
          disabled={offline}
          className="group/event lm-c-extra p-1 text-faint transition-colors hover:text-fg disabled:opacity-40"
          title="Termin mit Zusagen erstellen"
        >
          <CalendarPlus size={20} className="transition-transform group-hover/event:scale-110" />
        </button>
        <button
          onClick={() => setPollOpen(true)}
          disabled={offline}
          className="group/poll lm-c-extra p-1 text-faint transition-colors hover:text-fg disabled:opacity-40"
          title="Umfrage erstellen"
        >
          <ListChecks size={20} className="transition-transform group-hover/poll:scale-110" />
        </button>
        <button
          onClick={(e) => setFxMenu(fxMenu ? null : anchorOf(e.currentTarget))}
          className={`group/fx lm-c-extra p-1 transition-colors ${fxMenu ? 'text-accent' : 'text-faint hover:text-fg'}`}
          title="Texteffekt (markierten Text umschließen)"
        >
          <Sparkles size={20} className="transition-transform group-hover/fx:scale-110 group-hover/fx:-rotate-6" />
        </button>
        <button
          ref={emojiBtn}
          onClick={(e) => {
            if (Date.now() - pickerClosedAt.current < 250) return
            setPickerTab((p) => ({ tab: 'emoji', n: p.n + 1 }))
            setPicker(picker ? null : anchorOf(e.currentTarget))
          }}
          className={`group/emoji p-1 transition-colors ${picker ? 'text-accent' : 'text-faint hover:text-fg'}`}
          title="Emoji und Sticker"
        >
          <Smile size={22} className="transition-transform group-hover/emoji:scale-110 group-hover/emoji:rotate-6" />
        </button>
        {!text.trim() && !uploads.length && canRecord() && <MicButton onClick={() => setVoice(true)} disabled={offline || voiceSending} />}
        {(sendButton || forcedSend) && <button
          onClick={submit}
          disabled={(!text.trim() && !ready.length) || uploading || offline || text.length > MAX}
          data-live={text.trim() ? '' : undefined}
          className="lm-send rounded-lg bg-accent p-1.5 text-on-accent shadow-glow transition-all hover:bg-accent-hover disabled:opacity-30 disabled:shadow-none"
          title={uploading ? 'Warte, bis alles hochgeladen ist' : 'Senden'}
        >
          <SendHorizontal key={sent} size={18} className={sent ? 'lm-fly' : undefined} />
        </button>}
        </div>
      </div>

      {dragging && !offline && (
        <Portal>
          <div className="pointer-events-none fixed inset-0 z-[80] grid place-items-center bg-black/55 p-6 animate-in">
            <div className="lm-hero flex w-full max-w-sm flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-accent/70 px-8 py-10 text-center shadow-glow animate-pop">
              <span className="grid h-16 w-16 place-items-center rounded-2xl bg-accent text-on-accent shadow-glow">
                <FileUp size={32} />
              </span>
              <div className="font-display text-xl font-bold text-fg">Loslassen zum Hochladen</div>
              <div className="text-sm text-muted">Bilder und Dateien bis 5 GB · liegen nur auf dem Server, bis alle sie haben (max. 7 Tage, über 100 MB 24 Stunden)</div>
            </div>
          </div>
        </Portal>
      )}

      {eventOpen && <EventDialog channelId={channelId} onClose={() => setEventOpen(false)} />}
      {pollOpen && <PollDialog channelId={channelId} onClose={() => setPollOpen(false)} />}

      {fxMenu && (
        <Floating anchor={fxMenu} side="top" align="end" onClose={() => setFxMenu(null)}>
          <TextFxMenu
            onPick={(id) => {
              setFxMenu(null)
              wrap(`{${id}:`, '}')
            }}
          />
        </Floating>
      )}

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
          <ExpressionPicker
            key={pickerTab.n}
            initialTab={pickerTab.tab}
            onPickEmoji={(e) => {
              const el = ref.current
              const start = el?.selectionStart ?? text.length
              const end = el?.selectionEnd ?? text.length
              insertAt(start, end, e)
            }}
            onPickSticker={(st) => {
              if (offline) return
              sendMessage(channelId, stickerMarker(st.id), reply ? replyId : undefined)
              pushRecentSticker(st.id, (x) => emojiIndex().stickerById.has(x))
              setReply(channelId, undefined)
              resetTyping(channelId)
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

/** ".png", ".tar.gz" – nothing for ".bashrc" or names with no ending. */
const fileEnding = (name: string) => /.(\.tar)?\.[^.\s/\\]{1,10}$/i.exec(name)?.[0].slice(1) ?? ''

/** B11: the card springs in, fills with its progress and gets a shine once it's up. */
function UploadCard({ u, onRemove, onRetry, onSpoiler, onRename }: { u: Upload; onRemove: () => void; onRetry?: () => void; onSpoiler?: () => void; onRename?: (name: string) => void }) {
  const spoiler = isSpoiler(u.file.name)
  const shownName = spoiler ? u.file.name.slice(SPOILER.length) : u.file.name
  const [renaming, setRenaming] = useState(false)
  const nameInput = useRef<HTMLInputElement>(null)
  // The name part selected, the ending not (as a file manager renames).
  useLayoutEffect(() => {
    const el = nameInput.current
    if (!renaming || !el) return
    el.focus()
    el.setSelectionRange(0, shownName.length - fileEnding(shownName).length)
  }, [renaming, shownName])
  const finishRename = (value: string | null) => {
    // Enter or Esc first, then the blur of the vanishing field: only the first one counts.
    if (!renaming || nameInput.current?.dataset.done) return
    if (nameInput.current) nameInput.current.dataset.done = '1'
    setRenaming(false)
    if (value !== null) onRename?.(value)
  }
  const card = useRef<HTMLDivElement>(null)
  const shine = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const { frames, duration } = springFrames((t) => ({ opacity: Math.min(1, t * 1.7), transform: `translateY(${10 * (1 - t)}px) scale(${0.84 + 0.16 * t})` }), { stiffness: 320, damping: 22 })
    play(card.current, frames, { duration, easing: 'linear', key: 'enter' })
  }, [])
  const done = !!u.att
  const wasDone = useRef(done)
  useLayoutEffect(() => {
    if (done === wasDone.current) return
    wasDone.current = done
    if (!done || !motionOk()) return
    play(shine.current, [{ transform: 'translateX(-130%)', opacity: 1 }, { transform: 'translateX(130%)', opacity: 1 }], { duration: 720, easing: EASE.release, key: 'shine' })
    // A fast upload finishes while the card still springs in: the shine is enough then.
    if (card.current && !animating(card.current)) {
      play(card.current, [{ transform: 'none' }, { transform: 'scale(1.03)', offset: 0.35 }, { transform: 'none' }], { duration: 380, easing: EASE.out, key: 'done' })
    }
  }, [done])
  return (
    <div ref={card} className={`group/up relative flex w-44 shrink-0 flex-col overflow-hidden rounded-xl border bg-surface ${u.error ? 'border-danger/60' : 'border-line'}`}>
      <span
        aria-hidden
        className="lm-up-fill pointer-events-none absolute inset-0 z-[1] bg-accent/15"
        style={{ transform: `scaleX(${done ? 1 : Math.max(u.progress, 0.04)})`, opacity: done || u.error ? 0 : 1 }}
      />
      <span ref={shine} aria-hidden className="lm-up-shine pointer-events-none absolute inset-0 z-[2]" />
      <div className="grid h-24 place-items-center bg-app/50">
        {u.preview ? (
          <img src={u.preview} alt="" className={`h-full w-full object-cover ${spoiler ? 'blur-lg' : ''}`} />
        ) : (
          <Paperclip size={28} className="text-accent" />
        )}
      </div>
      <div className="px-2 py-1.5">
        {renaming ? (
          <input
            ref={nameInput}
            defaultValue={shownName}
            maxLength={120}
            aria-label="Dateiname"
            onBlur={(e) => finishRename(e.currentTarget.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') {
                e.preventDefault()
                finishRename(e.currentTarget.value)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                finishRename(null)
              }
            }}
            className="w-full rounded border border-accent/60 bg-app px-1 text-xs text-fg outline-none"
          />
        ) : onRename ? (
          <button type="button" onClick={() => setRenaming(true)} className="block w-full truncate text-left text-xs font-medium text-fg hover:underline" title={`${u.file.name} – klicken zum Umbenennen`}>
            {u.file.name || 'Datei'}
          </button>
        ) : (
          <div className="truncate text-xs font-medium text-fg" title={u.file.name}>
            {u.file.name || 'Datei'}
          </div>
        )}
        <div className={`truncate text-[11px] ${u.error ? 'text-danger' : 'text-faint'}`} title={u.error}>
          {u.error ?? (u.att ? formatSize(u.file.size) : `${Math.round(u.progress * 100)} % · ${formatSize(u.file.size)}`)}
        </div>
        {onRetry && (
          <button type="button" onClick={onRetry} className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline">
            <RotateCw size={11} /> Erneut versuchen
          </button>
        )}
      </div>
      {!u.att && !u.error && (
        <div className="absolute inset-x-0 bottom-0 z-[3] h-1 bg-line">
          <div className="h-full bg-accent transition-[width] duration-200" style={{ width: `${Math.max(u.progress * 100, 4)}%` }} />
        </div>
      )}
      <button
        onClick={onRemove}
        className="absolute top-1.5 right-1.5 z-[3] rounded-full bg-black/60 p-1 text-white opacity-90 transition-opacity hover:bg-danger group-hover/up:opacity-100"
        title="Entfernen"
      >
        <X size={14} />
      </button>
      {onSpoiler && (
        <button
          onClick={onSpoiler}
          aria-pressed={spoiler}
          className={`absolute top-1.5 right-9 z-[3] rounded-full p-1 text-white opacity-90 transition-opacity group-hover/up:opacity-100 ${spoiler ? 'bg-accent' : 'bg-black/60 hover:bg-black/80'}`}
          title={spoiler ? 'Kein Spoiler mehr' : 'Als Spoiler markieren'}
        >
          <EyeOff size={14} />
        </button>
      )}
      {spoiler && <span className="absolute top-1.5 left-1.5 z-[3] rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">SPOILER</span>}
    </div>
  )
}

/** Discord's selection bar: formats the selected text (a second click takes the format off again). */
function FormatBar({ wrap, quote }: { wrap: (open: string, close?: string) => void; quote: () => void }) {
  const items: { label: string; title: string; run: () => void; className?: string }[] = [
    { label: 'B', title: 'Fett (Strg+B)', run: () => wrap('**'), className: 'font-bold' },
    { label: 'I', title: 'Kursiv (Strg+I)', run: () => wrap('*'), className: 'italic font-serif' },
    { label: 'U', title: 'Unterstrichen (Strg+U)', run: () => wrap('__'), className: 'underline' },
    { label: 'S', title: 'Durchgestrichen (Strg+Shift+X)', run: () => wrap('~~'), className: 'line-through' },
    { label: '‖', title: 'Spoiler (Strg+Shift+S)', run: () => wrap('||') },
    { label: '</>', title: 'Code (Strg+E)', run: () => wrap('`'), className: 'font-mono text-[11px]' },
    { label: '❝', title: 'Zitat', run: quote },
  ]
  return (
    <div
      role="toolbar"
      aria-label="Formatierung"
      className="glass absolute bottom-full left-6 z-20 mb-1.5 flex items-center gap-0.5 rounded-lg border border-line bg-elevated p-1 shadow-xl animate-in"
    >
      {items.map((it) => (
        <button
          key={it.title}
          type="button"
          title={it.title}
          aria-label={it.title}
          // Keeps the selection in the textarea.
          onMouseDown={(e) => e.preventDefault()}
          onClick={it.run}
          className={`grid h-7 min-w-7 place-items-center rounded-md px-1 text-[13px] text-muted transition-colors hover:bg-surface-2 hover:text-fg ${it.className ?? ''}`}
        >
          {it.label}
        </button>
      ))}
    </div>
  )
}

/** The reaction a "+…" shorthand means: `:name:` (a server emoji first, as when typing) or one emoji itself; null if none. */
function reactionFor(token: string): string | null {
  const code = /^:([a-z0-9_+-]{2,}):$/i.exec(token)?.[1]
  if (code) {
    const custom = emojiIndex().emojiByName.get(code.toLowerCase())
    if (custom) return reactionKey(custom)
    const e = emojiByCode(code)
    return e ? withTone(e.char) : null
  }
  return emojiOnlyCount(token, 1) === 1 && findEmoji(token) ? token : null
}
