// Ticks on my own messages in DMs and group DMs (sending, sent, delivered, read) and the
// "Gelesen von …" / "Zugestellt an …" details behind them.

import { clockOpts } from '../lib/reading'
import { Check, CheckCheck, Clock } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Message, PublicUser } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { progressOf, seesReads } from '../lib/receipts'
import type { ReceiptStatus } from '../lib/receipts'
import { useStore } from '../lib/store'
import { UserAvatar } from './Avatar'
import { Floating, useAnchor } from './Overlay'
import type { Anchor } from './Overlay'

const LABEL: Record<ReceiptStatus, string> = {
  sending: 'Wird gesendet',
  sent: 'Gesendet',
  delivered: 'Zugestellt',
  read: 'Gelesen',
}

function whenOf(t: number) {
  const d = new Date(t)
  const time = d.toLocaleTimeString('de-DE', clockOpts())
  if (d.toDateString() === new Date().toDateString()) return `heute ${time}`
  return `${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })} ${time}`
}

interface Row {
  user: PublicUser
  read: boolean
  delivered: boolean
  /** Only known when the member's marker points at exactly this message; later messages move it on. */
  at: number | null
}

function rowsOf(message: Message): { rows: Row[]; showRead: boolean } {
  const s = useStore.getState()
  const states = s.readStates[message.channel_id] ?? {}
  const showRead = seesReads(s)
  const rows = (s.dms[message.channel_id]?.recipients ?? []).map((user) => {
    const r = states[user.id]
    const p = progressOf(r, message.id, showRead)
    const at = p.read ? (r?.read_id === message.id ? r.read_at : null) : p.delivered && r?.delivered_id === message.id ? r.delivered_at : null
    return { user, ...p, at }
  })
  return { rows, showRead }
}

/** One line for the tooltip, e.g. "Gelesen von Lena, Max · Zugestellt an Tim". */
function summary(message: Message, status: ReceiptStatus) {
  if (status === 'sending') return LABEL.sending
  const { rows } = rowsOf(message)
  const names = (list: Row[]) => list.map((r) => displayName(r.user)).join(', ')
  if (rows.length === 1) {
    const [r] = rows
    return r.at ? `${LABEL[status]} · ${whenOf(r.at)}` : LABEL[status]
  }
  const read = rows.filter((r) => r.read)
  const delivered = rows.filter((r) => !r.read && r.delivered)
  const parts = [read.length && `Gelesen von ${names(read)}`, delivered.length && `Zugestellt an ${names(delivered)}`].filter(Boolean)
  return parts.length ? parts.join(' · ') : LABEL.sent
}

export function ReceiptMark({ message, status }: { message: Message; status: ReceiptStatus }) {
  // useAnchor: a click on the tick while the list is open closes it, instead of closing and reopening.
  const { anchor, toggle, close } = useAnchor()
  const Icon = status === 'sending' ? Clock : status === 'sent' ? Check : CheckCheck
  return (
    <>
      <button
        type="button"
        aria-label={LABEL[status]}
        aria-haspopup={status === 'sending' ? undefined : 'dialog'}
        disabled={status === 'sending'}
        data-status={status}
        // Built on hover only, so marker updates don't re-render every row.
        onMouseEnter={(e) => (e.currentTarget.title = summary(message, status))}
        onClick={(e) => toggle(e.currentTarget)}
        className={`lm-receipt grid h-5 w-5 place-items-center rounded-md transition-colors enabled:hover:bg-surface-2 ${
          status === 'read' ? 'text-accent' : status === 'sending' ? 'text-faint/70' : 'text-faint hover:text-muted'
        }`}
      >
        <Icon size={status === 'sending' ? 12 : 15} strokeWidth={2.25} />
      </button>
      {anchor && <ReceiptDetails message={message} anchor={anchor} onClose={close} />}
    </>
  )
}

function ReceiptDetails({ message, anchor, onClose }: { message: Message; anchor: Anchor; onClose: () => void }) {
  // Re-read on every marker change while open.
  useStore((s) => s.readStates[message.channel_id])
  const { rows, showRead } = rowsOf(message)
  const read = rows.filter((r) => r.read)
  const delivered = rows.filter((r) => !r.read && r.delivered)
  const waiting = rows.filter((r) => !r.delivered)
  return (
    <Floating anchor={anchor} side="top" align="end" onClose={onClose}>
      <div role="dialog" aria-label="Nachrichtenstatus" className="glass w-64 rounded-xl border border-line bg-elevated p-1.5 text-sm shadow-2xl">
        <Section icon={<CheckCheck size={14} className="text-accent" />} title="Gelesen von" rows={read} />
        <Section icon={<CheckCheck size={14} className="text-faint" />} title="Zugestellt an" rows={delivered} />
        <Section icon={<Check size={14} className="text-faint" />} title="Noch nicht zugestellt" rows={waiting} />
        {!showRead && (
          <p className="px-2 pt-1 pb-1 text-xs text-faint">
            Deine Lesebestätigungen sind aus, darum siehst du auch nicht, wer gelesen hat.
          </p>
        )}
      </div>
    </Floating>
  )
}

function Section({ icon, title, rows }: { icon: ReactNode; title: string; rows: Row[] }) {
  if (!rows.length) return null
  return (
    <div className="py-1 not-first:border-t not-first:border-line">
      <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-bold tracking-wide text-faint uppercase">
        {icon}
        {title}
      </div>
      {rows.map((r) => (
        <div key={r.user.id} className="flex items-center gap-2 rounded-md px-2 py-1">
          <UserAvatar user={r.user} size={20} />
          <span className="min-w-0 flex-1 truncate text-fg">{displayName(r.user)}</span>
          {r.at && <span className="shrink-0 text-xs text-faint tabular-nums">{whenOf(r.at)}</span>}
        </div>
      ))}
    </div>
  )
}
