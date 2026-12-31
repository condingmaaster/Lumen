import { MessagesSquare } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { plainText } from '../lib/customEmoji'
import { EASE, play } from '../lib/anim'
import { MAX_THREAD_NAME_LEN } from '../lib/protocol'
import type { Message, Thread } from '../lib/protocol'
import { useStore } from '../lib/store'
import { closeThread, createThread, defaultThreadName, deleteThread, openThreadDialog, renameThread, useThreadDialog } from '../lib/threads'
import { useUi } from '../lib/ui'
import { useMemberNamer } from '../lib/nicknames'
import { UserAvatar } from './Avatar'
import { ChatView } from './ChatView'
import { inputClass } from './ChannelDialog'
import { ConfirmDialog, Modal, ModalHeader, hasOpenLayer } from './Overlay'

/**
 * The open thread beside its parent channel (Discord's side panel): the ordinary chat view in thread
 * mode. Desktop: a column on the right that slides in; phones: the whole main view, with a back button.
 */
export function ThreadPanel({ threadId, mobile }: { threadId: string; mobile: boolean }) {
  const ref = useRef<HTMLElement>(null)
  const exists = useStore((s) => !!s.threads[threadId])

  useLayoutEffect(() => {
    play(ref.current, mobile ? [{ opacity: 0.3, transform: 'translateX(18px)' }, { opacity: 1, transform: 'none' }] : [{ opacity: 0, transform: 'translateX(28px)' }, { opacity: 1, transform: 'none' }], {
      duration: 300,
      easing: EASE.out,
      key: 'thread',
    })
  }, [threadId, mobile])

  // Escape closes the panel, unless something else wants it (a menu, a reply, a typed text, the search).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || hasOpenLayer()) return
      const t = e.target as HTMLElement | null
      if (t?.closest?.('input, textarea, [contenteditable="true"]') && !ref.current?.contains(t)) return
      if ((t as HTMLTextAreaElement | null)?.value) return
      if (useUi.getState().replyTo[threadId]) return
      closeThread()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [threadId])

  // Gone (deleted, or purged after a reconnect): close instead of showing an empty panel.
  useEffect(() => {
    if (!exists && useStore.getState().conn === 'online') closeThread()
  }, [exists])

  return (
    <aside
      ref={ref}
      aria-label="Thread"
      className={`lm-thread flex min-h-0 min-w-0 flex-col border-l border-line bg-surface shadow-[-12px_0_32px_-24px_rgba(0,0,0,.6)] ${mobile ? 'flex-1' : 'w-[420px] shrink-0 max-[1280px]:w-[360px]'}`}
    >
      <ChatView key={threadId} channelId={threadId} thread />
    </aside>
  )
}

/** "Thread starten", "Thread umbenennen" and "Thread löschen" (menus close before the dialog opens). */
export function ThreadDialogHost() {
  const dialog = useThreadDialog((s) => s.dialog)
  const thread = useStore((s) => (dialog && dialog.mode !== 'create' ? s.threads[dialog.threadId] : undefined))
  const close = () => openThreadDialog(null)
  if (!dialog) return null
  if (dialog.mode === 'create') return <CreateThreadDialog key={dialog.message.id} message={dialog.message} onClose={close} />
  if (!thread) return null
  if (dialog.mode === 'rename') return <RenameThreadDialog key={thread.id} thread={thread} onClose={close} />
  return (
    <ConfirmDialog title="Thread löschen" confirmLabel="Thread löschen" onConfirm={() => deleteThread(thread)} onClose={close}>
      Willst du den Thread <strong className="text-fg">„{thread.name}“</strong>{thread.message_count === 0 ? '' : thread.message_count === 1 ? ' mit seiner Antwort' : ` mit allen seinen ${thread.message_count} Antworten`} wirklich löschen? Das
      kann nicht rückgängig gemacht werden. Die ursprüngliche Nachricht bleibt im Kanal.
    </ConfirmDialog>
  )
}

function NameField({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const left = MAX_THREAD_NAME_LEN - [...value].length
  return (
    <label className="block">
      <span className="mb-2 flex items-center justify-between text-[11px] font-bold tracking-wider text-faint uppercase">
        Thread-Name
        <span className={`tabular-nums normal-case ${left < 10 ? 'text-warning' : ''}`}>{left}</span>
      </span>
      {/* Cut by characters like the counter and the check (maxLength would count an emoji twice). */}
      <input autoFocus value={value} onChange={(e) => onChange([...e.target.value].slice(0, MAX_THREAD_NAME_LEN).join(''))} onFocus={(e) => e.currentTarget.select()} placeholder={placeholder} className={inputClass} />
    </label>
  )
}

function DialogButtons({ busy, label, onClose }: { busy: boolean; label: string; onClose: () => void }) {
  return (
    <div className="flex items-center justify-end gap-2 border-t border-line bg-surface px-5 py-3">
      <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-medium text-muted hover:text-fg hover:underline">
        Abbrechen
      </button>
      <button disabled={busy} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent shadow-glow transition-colors hover:bg-accent-hover disabled:opacity-50">
        {label}
      </button>
    </div>
  )
}

function CreateThreadDialog({ message, onClose }: { message: Message; onClose: () => void }) {
  const fallback = defaultThreadName(message)
  const [name, setName] = useState(fallback)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameOf = useMemberNamer(useStore((s) => s.spaces.find((sp) => sp.categories.some((c) => c.channels.some((ch) => ch.id === message.channel_id)))?.id))
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await createThread(message, name.trim() || fallback)
      onClose()
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Das hat nicht geklappt.')
      setBusy(false)
    }
  }
  return (
    <Modal onClose={onClose} label="Thread starten">
      <form onSubmit={(e) => void submit(e)}>
        <ModalHeader title="Thread starten" subtitle="Eine eigene Unterhaltung zu dieser Nachricht, rechts neben dem Kanal." onClose={onClose} />
        <div className="space-y-3 px-5 pb-5">
          <div className="flex gap-3 rounded-xl border border-line bg-surface p-3">
            <UserAvatar user={message.author} size={28} />
            <div className="min-w-0 text-sm">
              <div className="font-semibold">{nameOf(message.author)}</div>
              <div className="line-clamp-3 break-words whitespace-pre-wrap text-muted">{plainText(message.content) || fallback}</div>
            </div>
          </div>
          <NameField value={name} onChange={setName} placeholder={fallback} />
          {error && <p className="text-sm text-danger">{error}</p>}
        </div>
        <DialogButtons busy={busy} label="Thread starten" onClose={onClose} />
      </form>
    </Modal>
  )
}

function RenameThreadDialog({ thread, onClose }: { thread: Thread; onClose: () => void }) {
  const [name, setName] = useState(thread.name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await renameThread(thread, name)
      onClose()
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Das hat nicht geklappt.')
      setBusy(false)
    }
  }
  return (
    <Modal onClose={onClose} label="Thread umbenennen">
      <form onSubmit={(e) => void submit(e)}>
        <ModalHeader
          title="Thread umbenennen"
          subtitle={
            <span className="inline-flex items-center gap-1.5">
              <MessagesSquare size={14} /> {thread.name}
            </span>
          }
          onClose={onClose}
        />
        <div className="space-y-2 px-5 pb-5">
          <NameField value={name} onChange={setName} placeholder={thread.name} />
          {error && <p className="text-sm text-danger">{error}</p>}
        </div>
        <DialogButtons busy={busy} label="Speichern" onClose={onClose} />
      </form>
    </Modal>
  )
}
