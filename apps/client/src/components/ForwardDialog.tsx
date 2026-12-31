// "Weiterleiten": a message goes to another channel, thread or DM as a quote with a "Weitergeleitet aus" line whose
// message link becomes a chip back to the original. A new ordinary message, so nothing new on the gateway; files
// stay with the original (the quote says how many there were).

import { useReading } from '../lib/reading'
import { Hash, MessageCircle, MessagesSquare, Send } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { sendMessage } from '../lib/connection'
import { sendFiles } from '../lib/dropTo'
import { messageLink } from '../lib/links'
import { foldText } from '../lib/search'
import { publicMemberName } from '../lib/nicknames'
import type { Message } from '../lib/protocol'
import { useStore } from '../lib/store'
import type { LumenState } from '../lib/store'
import { isActiveThread } from '../lib/threads'
import { inputClass } from './ChannelDialog'
import { dmTitle } from './DmList'
import { Modal, ModalHeader } from './Overlay'

/** Same limit as the composer and the gateway. */
const MAX_MESSAGE_LEN = 4000

/** Something shared into Lumen from outside (another app, the phone's share menu, "Senden an"). */
export interface SharedIn {
  text: string
  files: File[]
}

const useForward = create<{ message: Message | null; share: SharedIn | null }>(() => ({ message: null, share: null }))

export const openForward = (m: Message) => useForward.setState({ message: m, share: null })
/** "Teilen nach …": the same picker, then the text and files go there as a new message. */
export const openShareIn = (share: SharedIn) => useForward.setState({ message: null, share })
const closeForward = () => useForward.setState({ message: null, share: null })

export function ForwardDialogHost() {
  const { message, share } = useForward()
  if (message) return <ForwardDialog key={message.id} message={message} onClose={closeForward} />
  if (share) return <ForwardDialog share={share} onClose={closeForward} />
  return null
}

interface Target {
  id: string
  name: string
  hint: string
  icon: ReactNode
}

/** Every text channel, active thread and DM, in sidebar-ish order (spaces first). */
function targetsOf(s: Pick<LumenState, 'spaces' | 'threads' | 'dms' | 'me'>): Target[] {
  const out: Target[] = []
  for (const sp of s.spaces) {
    for (const cat of sp.categories)
      for (const ch of cat.channels) {
        if (ch.kind !== 'text') continue
        out.push({ id: ch.id, name: ch.name, hint: sp.name, icon: <Hash size={16} /> })
        for (const t of Object.values(s.threads))
          if (t.parent_id === ch.id && isActiveThread(t)) out.push({ id: t.id, name: t.name, hint: `${sp.name} · #${ch.name}`, icon: <MessagesSquare size={16} /> })
      }
  }
  for (const dm of Object.values(s.dms)) out.push({ id: dm.id, name: dmTitle(dm, s.me), hint: 'Direktnachricht', icon: <MessageCircle size={16} /> })
  return out
}

/** The forwarded text: my comment, the original as a quote, then where it came from. */
export function forwardText(m: Message, author: string, comment: string): string {
  const source = `-# Weitergeleitet von ${author} aus ${messageLink(m.channel_id, m.id)}`
  let original = m.content.trim()
  if (!original && m.poll) original = `Umfrage: ${m.poll.question}`
  if (!original && m.event) original = `Event: ${m.event.title}`
  const files = m.attachments?.length ?? 0
  const head = comment.trim() ? `${comment.trim()}\n` : ''
  const tail = `${files ? `\n> 📎 ${files === 1 ? '1 Anhang' : `${files} Anhänge`} (in der Originalnachricht)` : ''}\n${source}`
  // Too long for one message: the quote gets shortened, the comment and the source line stay. Every quoted
  // line costs "> " on top of its text.
  const room = MAX_MESSAGE_LEN - [...head].length - [...tail].length
  let quote = ''
  let used = 0
  for (const line of original.split('\n')) {
    const add = [...`${quote ? '\n' : ''}> ${line}`]
    if (used + add.length > room) {
      const left = room - used - 1
      if (left > 3) quote += add.slice(0, left).join('') + '…'
      break
    }
    quote += add.join('')
    used += add.length
  }
  return `${head}${quote}${tail}`
}

/** Who wrote it, as shown where it was written (nickname on that server). */
function authorOf(m: Message, s: Pick<LumenState, 'spaces' | 'threads'>) {
  const spaceId = s.spaces.find((sp) => sp.categories.some((c) => c.channels.some((ch) => ch.id === m.channel_id)))?.id ?? s.threads[m.channel_id]?.space_id
  // Goes into the sent text: never the private nickname you gave them.
  return publicMemberName(spaceId, m.author, s.spaces)
}

/** Forwards a message to a channel, thread or DM; returns the nonce of the sent copy. */
export function forwardTo(target: string, m: Message, comment = '') {
  return sendMessage(target, forwardText(m, authorOf(m, useStore.getState()), comment))
}

function ForwardDialog({ message, share, onClose }: { message?: Message; share?: SharedIn; onClose: () => void }) {
  const state = useStore(useShallow((s) => ({ spaces: s.spaces, threads: s.threads, dms: s.dms, me: s.me })))
  const targets = useMemo(() => targetsOf(state), [state])
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const [comment, setComment] = useState('')
  // Accent-folded like the quick switcher: "uber" finds "Über".
  const q = foldText(query.trim())
  const shown = q ? targets.filter((t) => foldText(t.name).includes(q) || foldText(t.hint).includes(q)) : targets
  // A pick the search has since hidden doesn't count: Enter would send somewhere the user can't see.
  const target = picked && shown.some((t) => t.id === picked) ? picked : null

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!target) return
    send(target)
  }
  const send = (to: string) => {
    if (message) forwardTo(to, message, comment)
    else if (share) {
      const name = targets.find((t) => t.id === to)?.name ?? 'Chat'
      const label = state.dms[to] ? name : `#${name}`
      // Cut by whole characters (the server counts them so), never through an emoji.
      const text = [...[comment.trim(), share.text.trim()].filter(Boolean).join('\n')].slice(0, MAX_MESSAGE_LEN).join('')
      void sendFiles(to, share.files, label, text)
    }
    onClose()
  }
  const verb = message ? 'Weiterleiten' : 'Teilen'

  return (
    <Modal onClose={onClose} label={verb}>
      <ModalHeader title={verb} subtitle={message ? 'Wohin soll die Nachricht?' : share!.files.length ? `Wohin ${share!.files.length === 1 ? 'soll die Datei' : `sollen die ${share!.files.length} Dateien`}?` : 'Wohin soll das?'} onClose={onClose} />
      <form onSubmit={submit} className="space-y-3 px-5 pb-5">
        <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Kanal oder Person suchen" className={inputClass} />
        <div role="listbox" aria-label="Ziel" className="max-h-[38vh] space-y-0.5 overflow-y-auto rounded-xl border border-line p-1">
          {shown.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted">Nichts gefunden.</p>
          ) : (
            shown.map((t) => (
              <button
                key={t.id}
                type="button"
                role="option"
                aria-selected={picked === t.id}
                onClick={() => setPicked(t.id)}
                onDoubleClick={() => send(t.id)}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors ${
                  picked === t.id ? 'bg-accent-soft text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg'
                }`}
              >
                <span className="shrink-0 text-faint">{t.icon}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{t.name}</span>
                <span className="max-w-[45%] shrink-0 truncate text-xs text-faint">{t.hint}</span>
              </button>
            ))
          )}
        </div>
        <div className="lm-blockquote max-h-24 overflow-hidden text-sm whitespace-pre-line text-muted">
          {message
            ? message.content.trim() || (message.poll ? `Umfrage: ${message.poll.question}` : message.event ? `Event: ${message.event.title}` : 'Anhang')
            : [share!.text.trim(), ...share!.files.map((f) => `📎 ${f.name}`)].filter(Boolean).join('\n') || 'Leer'}
        </div>
        <input value={comment} onChange={(e) => setComment(e.target.value)} spellCheck={useReading.getState().spellcheck} placeholder="Eigene Nachricht dazu (optional)" maxLength={500} className={inputClass} />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-muted hover:text-fg">
            Abbrechen
          </button>
          <button type="submit" disabled={!target} className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent shadow-glow transition-colors hover:bg-accent-hover disabled:opacity-40">
            <Send size={15} /> {verb}
          </button>
        </div>
      </form>
    </Modal>
  )
}
