// One message as its own window or dock panel (lib/dock 'msg:<channel>~<message>'): an announcement, an address
// or a list stays in view while the chat moves on. It stays live: edits and reactions show up here too.

import { CornerDownRight } from 'lucide-react'
import { openMessageLink } from '../lib/links'
import type { Message } from '../lib/protocol'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { MessageItem } from './MessageItem'

export function messageOf(s: ReturnType<typeof useStore.getState>, id: string): Message | undefined {
  const [channelId, messageId] = id.split('~')
  return s.messages[channelId]?.find((m) => m.id === messageId)
}

export function MessageWindow({ id }: { id: string }) {
  const message = useStore((s) => messageOf(s, id))
  const me = useStore((s) => s.me)
  const [channelId, messageId] = id.split('~')
  // Answering, editing or a quoted message happen in the chat itself.
  const toChat = (target: string | null = messageId) => {
    if (!openMessageLink(channelId, target)) toast('Diesen Kanal gibt es nicht mehr, oder du hast keinen Zugriff darauf.', { kind: 'error' })
  }
  const go = (
    <button type="button" onClick={() => toChat()} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-surface-2 hover:text-fg">
      <CornerDownRight size={14} /> Zur Nachricht
    </button>
  )
  if (!message)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-surface p-6 text-center text-sm text-muted">
        <p>Die Nachricht ist gerade nicht geladen (der Kanal war seit dem Start noch nicht offen) oder wurde gelöscht.</p>
        {go}
      </div>
    )
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-surface px-4 pt-1 pb-3">
      <div className="flex justify-end">{go}</div>
      <div className="-mt-[var(--lm-group-gap,17px)]">
        <MessageItem message={message} grouped={false} me={me} canModerate={false} editing={false} outside onEdit={() => toChat()} onReply={() => toChat()} onJump={(target) => toChat(target)} />
      </div>
    </div>
  )
}
