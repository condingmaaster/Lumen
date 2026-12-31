/**
 * Drag & drop between places: a message or picture dragged onto another chat is forwarded there, a file onto
 * a chat, thread or DM row is sent there, onto a person straight to them by DM; text or a link lands in that
 * chat's input. Dropped onto an open chat, files and text go into its input as before (Composer).
 * Outside Lumen a dragged message is its text and a picture its file.
 */
import { uploadErrorText } from './uploadError'
import type { DragEvent as ReactDragEvent } from 'react'
import { chatNameOf, openInMain } from '../components/dockParts'
import { findChannel } from '../components/ChatView'
import { forwardTo } from '../components/ForwardDialog'
import { openDm, deleteMessage } from './actions'
import { MAX_ATTACHMENTS, fetchAttachment, uploadAttachment } from './attachments'
import { sendMessage } from './connection'
import { getDraft, setDraft } from './drafts'
import type { Attachment, Message } from './protocol'
import { useStore } from './store'
import { toast } from './toast'

export const MSG_TYPE = 'application/x-lumen-message'
export const FILE_TYPE = 'application/x-lumen-file'

interface MsgRef {
  channelId: string
  id: string
}
interface FileRef extends MsgRef {
  att: string
}

/* ---------------------------------------------------------------- sources */

/** Starts dragging a message: in Lumen it forwards, elsewhere it is its text. */
export function dragMessage(e: ReactDragEvent<HTMLElement>, m: Message) {
  source = m.channel_id
  const dt = e.dataTransfer
  dt.effectAllowed = 'copy'
  dt.setData(MSG_TYPE, JSON.stringify({ channelId: m.channel_id, id: m.id } satisfies MsgRef))
  dt.setData('text/plain', m.content)
  const row = e.currentTarget.closest<HTMLElement>('.lm-msg')
  if (row) dt.setDragImage(row, 24, 16)
}

/** Starts dragging a picture or file of a message: in Lumen it forwards, onto the desktop it is the file. */
export function dragAttachment(e: ReactDragEvent<HTMLElement>, m: Message | { channel_id: string; id: string }, a: Attachment, url: string | null) {
  source = m.channel_id
  // Desktop app: the system's own drag with a real file. Dropped back into Lumen it is a file like any other
  // (sent where it lands, or into that chat's input).
  const desk = (window as unknown as { lumenDesktop?: { startDrag?: (name: string, bytes: Uint8Array) => void } }).lumenDesktop
  if (desk?.startDrag && url) {
    e.preventDefault()
    void fetch(url)
      .then((r) => r.arrayBuffer())
      .then((b) => desk.startDrag!(a.filename, new Uint8Array(b)))
      .catch(() => {})
    return
  }
  const dt = e.dataTransfer
  dt.effectAllowed = 'copy'
  dt.setData(FILE_TYPE, JSON.stringify({ channelId: m.channel_id, id: m.id, att: a.id } satisfies FileRef))
  // Chromium/Electron: dropped on the desktop or in a file manager, the browser saves it under its name.
  if (url) dt.setData('DownloadURL', `${a.content_type || 'application/octet-stream'}:${(a.filename || 'datei').replace(/:/g, '_')}:${new URL(url, location.href).href}`)
  dt.setData('text/plain', a.filename || 'datei')
}

/* ---------------------------------------------------------------- targets */

type Kind = 'message' | 'file' | 'files' | 'text'

/** What is being dragged, from the types alone (the data itself is only readable on drop). */
function kindOf(dt: DataTransfer | null): Kind | null {
  const t = dt?.types ?? []
  if (t.includes(MSG_TYPE)) return 'message'
  if (t.includes(FILE_TYPE)) return 'file'
  if (t.includes('Files')) return 'files'
  if (t.includes('text/plain') || t.includes('text/uri-list')) return 'text'
  return null
}

/** A text channel, thread or conversation: something you can write into. */
function writable(id: string) {
  const s = useStore.getState()
  if (s.dms[id] || s.threads[id]) return true
  return findChannel(s.spaces, id)?.kind === 'text'
}

export interface DropTarget {
  el: HTMLElement
  chat?: string
  user?: string
  /** An open chat (its input is right there). */
  inChat: boolean
}

const SEL = '[data-drop-target], [data-intent-user], [data-intent-chat], [data-channel-row], [data-dm-row], [data-drop-chat]'

/** The chat or person under an element, if something can be dropped there. */
export function dropTargetAt(node: EventTarget | null): DropTarget | null {
  const el = (node as Element | null)?.closest?.<HTMLElement>(SEL)
  if (!el) return null
  const d = el.dataset
  if (d.dropChat) return writable(d.dropChat) ? { el, chat: d.dropChat, inChat: true } : null
  if (d.intentUser) return d.intentUser === useStore.getState().me?.id ? dropTargetAt(el.parentElement) : { el, user: d.intentUser, inChat: false }
  const chat = d.dropTarget ?? d.channelRow ?? d.intentChat ?? d.flipId
  if (!chat || !writable(chat)) return dropTargetAt(el.parentElement)
  return { el, chat, inChat: false }
}

/** True when this drop belongs to an open chat's own input (files into the Composer, as before). */
export function forComposer(e: DragEvent) {
  const kind = kindOf(e.dataTransfer)
  if (kind !== 'files') return false
  const t = dropTargetAt(e.target)
  return !t || t.inChat
}

/** Where the drop goes and what happens, or null when this place doesn't take it. */
function planOf(t: DropTarget | null, kind: Kind | null, source: string | null, onInput: boolean): string | null {
  if (!t || !kind) return null
  const s = useStore.getState()
  const name = t.user ? (s.users[t.user]?.display_name ?? s.users[t.user]?.username ?? 'Person') : t.chat ? chatNameOf(s, { channelId: t.chat, thread: !!s.threads[t.chat] }).name : ''
  const where = t.user ? name : s.dms[t.chat!] ? name : `#${name}`
  if (kind === 'files') return t.inChat ? null : `Senden an ${where}`
  if (kind === 'text') return t.inChat ? (onInput ? null : 'Ins Eingabefeld') : `In den Entwurf für ${where}`
  if (t.chat && t.chat === source) return null
  // A picture onto an open chat goes into its input (to send with a few words), like a file from the desktop.
  if (kind === 'file' && t.inChat) return `Anhängen in ${where}`
  return `Weiterleiten an ${where}`
}

/* ---------------------------------------------------------------- actions */

function undoToast(text: string, chat: string, nonce: string | undefined) {
  toast(text, {
    kind: 'ok',
    ttl: 6000,
    action: nonce
      ? {
          label: 'Rückgängig',
          run: () => {
            const m = useStore.getState().messages[chat]?.find((x) => x.nonce === nonce || x.id === nonce)
            if (m && !m.pending) void deleteMessage(m)
            else toast('Noch unterwegs – gleich nochmal versuchen.')
          },
        }
      : undefined,
  })
}

async function chatOf(t: DropTarget): Promise<string | null> {
  if (t.chat) return t.chat
  if (!t.user) return null
  try {
    return (await openDm([t.user])).id
  } catch {
    toast('Die Direktnachricht ließ sich nicht öffnen.', { kind: 'error' })
    return null
  }
}

/** Uploads files to a chat and sends them in one message (with an optional text), with "Rückgängig". */
export async function sendFiles(chat: string, files: File[], label: string, text = '') {
  if (!files.length) return undoToast(`Gesendet: ${label}`, chat, sendMessage(chat, text))
  const list = files.slice(0, MAX_ATTACHMENTS)
  if (files.length > list.length) toast(`Höchstens ${MAX_ATTACHMENTS} Dateien auf einmal – die übrigen wurden nicht gesendet.`)
  toast(list.length === 1 ? `„${list[0].name}“ wird gesendet …` : `${list.length} Dateien werden gesendet …`)
  // One file failing stops the others: the message goes with all of them or none, and nothing keeps uploading for it.
  const stop = new AbortController()
  try {
    const atts = await Promise.all(
      list.map((f) =>
        uploadAttachment(chat, f, () => {}, stop.signal).catch((e) => {
          stop.abort()
          throw e
        }),
      ),
    )
    undoToast(`Gesendet: ${label}`, chat, sendMessage(chat, text, undefined, atts))
  } catch (e) {
    toast(uploadErrorText(e), { kind: 'error' })
  }
}

function findMessage(r: MsgRef) {
  return useStore.getState().messages[r.channelId]?.find((m) => m.id === r.id) ?? null
}

async function fileOf(r: FileRef): Promise<File | null> {
  const a = findMessage(r)?.attachments?.find((x) => x.id === r.att)
  if (!a) return null
  const blob = await fetchAttachment(a).catch(() => null)
  return blob ? new File([blob], a.filename, { type: a.content_type || blob.type }) : null
}

/** Puts text at the caret of an open chat's input (as if typed, so undo and the draft follow). */
function intoInput(root: HTMLElement, text: string) {
  const input = root.querySelector<HTMLTextAreaElement>('textarea')
  if (!input) return
  input.focus()
  if (!document.execCommand('insertText', false, text)) input.value += text
}

function parse<T>(dt: DataTransfer, type: string): T | null {
  try {
    return JSON.parse(dt.getData(type)) as T
  } catch {
    return null
  }
}

async function run(t: DropTarget, kind: Kind, dt: DataTransfer, label: string) {
  if (kind === 'text') {
    const text = dt.getData('text/plain') || dt.getData('text/uri-list').split('\n').find((l) => l && !l.startsWith('#')) || ''
    if (!text) return
    if (t.inChat) return intoInput(t.el, text)
    const chat = await chatOf(t)
    if (!chat) return
    const old = getDraft(chat)
    setDraft(chat, old ? `${old} ${text}` : text)
    toast(`${label}: gemerkt`, { kind: 'ok', action: { label: 'Öffnen', run: () => openInMain({ channelId: chat, thread: !!useStore.getState().threads[chat] }) } })
    return
  }
  if (kind === 'files') {
    const files = Array.from(dt.files)
    const chat = files.length ? await chatOf(t) : null
    if (chat) await sendFiles(chat, files, label.replace(/^Senden an /, ''))
    return
  }
  if (kind === 'file') {
    const ref = parse<FileRef>(dt, FILE_TYPE)
    const file = ref && (await fileOf(ref))
    if (!file) return toast('Die Datei ist auf diesem Gerät nicht mehr da.', { kind: 'error' })
    if (t.inChat) {
      t.el.dispatchEvent(new CustomEvent('lm-add-files', { detail: [file] }))
      return
    }
    const chat = await chatOf(t)
    if (chat) await sendFiles(chat, [file], label.replace(/^Weiterleiten an /, ''))
    return
  }
  const ref = parse<MsgRef>(dt, MSG_TYPE)
  const m = ref && findMessage(ref)
  if (!m) return
  const chat = await chatOf(t)
  if (!chat || chat === m.channel_id) return
  undoToast(label.replace(/^Weiterleiten/, 'Weitergeleitet'), chat, forwardTo(chat, m))
}

/* ---------------------------------------------------------------- feedback */

let hit: HTMLElement | null = null
let labelEl: HTMLDivElement | null = null
let idle = 0
/** The chat a message or picture was picked up from (it isn't forwarded back to itself). */
let source: string | null = null

function show(t: DropTarget | null, text: string | null, x: number, y: number) {
  const el = text ? t!.el : null
  if (hit !== el) {
    hit?.classList.remove('lm-drop-hit')
    el?.classList.add('lm-drop-hit')
    hit = el
  }
  if (!text) {
    labelEl?.remove()
    labelEl = null
    return
  }
  if (!labelEl) {
    labelEl = document.createElement('div')
    labelEl.className = 'lm-drag-chip lm-drop-chip'
    document.body.append(labelEl)
  }
  if (labelEl.textContent !== text) labelEl.textContent = text
  labelEl.style.transform = `translate(${x + 16}px, ${y + 20}px)`
}

const clear = () => show(null, null, 0, 0)

/** A dragleave that left the window (not just one element for the next). */
export const leftWindow = (e: DragEvent) => !e.relatedTarget && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth || e.clientY >= innerHeight)

if (typeof window !== 'undefined') {
  // Any other drag (text, from outside) has no source chat; ours set it in dragMessage / dragAttachment.
  addEventListener('dragstart', (e) => {
    const t = e.dataTransfer?.types ?? []
    if (!t.includes(MSG_TYPE) && !t.includes(FILE_TYPE)) source = null
  })
  addEventListener(
    'dragover',
    (e) => {
      const kind = kindOf(e.dataTransfer)
      const onInput = !!(e.target as Element | null)?.closest?.('textarea, input, [contenteditable="true"]')
      const t = dropTargetAt(e.target)
      const text = planOf(t, kind, source, onInput)
      show(t, text, e.clientX, e.clientY)
      clearTimeout(idle)
      idle = window.setTimeout(clear, 400)
      if (!text) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    },
    true,
  )
  addEventListener('dragleave', (e) => leftWindow(e) && clear(), true)
  addEventListener('dragend', () => (clear(), (source = null)), true)
  addEventListener(
    'drop',
    (e) => {
      const kind = kindOf(e.dataTransfer)
      const onInput = !!(e.target as Element | null)?.closest?.('textarea, input, [contenteditable="true"]')
      const t = dropTargetAt(e.target)
      const text = planOf(t, kind, source, onInput)
      const from = source
      clear()
      source = null
      if (!text || !t || !kind || !e.dataTransfer) {
        // A message or picture of Lumen dropped where nothing takes it: nothing happens (not even text into an input).
        if (from && kind !== 'text' && onInput) e.preventDefault()
        return
      }
      e.preventDefault()
      e.stopPropagation()
      void run(t, kind, e.dataTransfer, text)
    },
    true,
  )
}
