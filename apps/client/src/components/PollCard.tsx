// Polls ("Umfragen") on a message: the question, one bar per answer (share of voters, my vote
// marked, voter names on hover), the voter count and, for the author, "Umfrage beenden".

import { Check, CornerDownRight, ListChecks, Lock, PictureInPicture2 } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { closePoll, togglePollVote } from '../lib/actions'
import { EASE, play } from '../lib/anim'
import { checkBurst } from '../lib/fx'
import { displayName } from '../lib/protocol'
import type { Message, Poll, PublicUser } from '../lib/protocol'
import { saverOn } from '../lib/saver'
import { useStore } from '../lib/store'
import { panelKey, popChat } from '../lib/dock'
import { openMessageLink } from '../lib/links'
import { isMobile } from '../lib/mobile'
import { dockable } from './dockParts'
import './poll.css'

const MAX_NAMES = 12

function namesOf(ids: string[], users: Record<string, PublicUser>, meId?: string) {
  const names = ids.slice(0, MAX_NAMES).map((id) => (id === meId ? 'Du' : users[id] ? displayName(users[id]) : 'Jemand'))
  return ids.length > MAX_NAMES ? `${names.join(', ')} und ${ids.length - MAX_NAMES} weitere` : names.join(', ')
}

function OptionRow({
  text,
  voters,
  pct,
  mine,
  leading,
  disabled,
  names,
  onVote,
}: {
  text: string
  voters: number
  pct: number
  mine: boolean
  leading: boolean
  disabled: boolean
  names: string
  onVote: (el: HTMLElement) => void
}) {
  const bar = useRef<HTMLDivElement>(null)
  const last = useRef(pct)

  // The bar glides to its new share (not on first render, not with motion off or the saver on).
  useLayoutEffect(() => {
    if (last.current === pct) return
    const from = last.current
    last.current = pct
    if (saverOn()) return
    play(bar.current, [{ width: `${from}%` }, { width: `${pct}%` }], { duration: 420, easing: EASE.out, key: 'poll-bar' })
  }, [pct])

  return (
    <button
      type="button"
      // aria-disabled instead of disabled: the voter names (title) still show on a closed poll.
      onClick={(e) => !disabled && onVote(e.currentTarget)}
      aria-disabled={disabled || undefined}
      title={voters ? `${voters} ${voters === 1 ? 'Stimme' : 'Stimmen'}: ${names}` : 'Noch keine Stimmen'}
      aria-pressed={mine}
      className="lm-poll-option group/opt relative flex w-full items-center gap-2 overflow-hidden rounded-lg border border-line bg-surface/60 px-3 py-2 text-left text-sm transition-colors hover:border-accent/50 aria-disabled:cursor-default aria-disabled:hover:border-line"
      data-mine={mine || undefined}
      data-leading={leading || undefined}
    >
      <div ref={bar} className="lm-poll-bar absolute inset-y-0 left-0" style={{ width: `${pct}%` }} aria-hidden />
      <span
        className={`relative grid size-4 shrink-0 place-items-center border transition-colors ${mine ? 'border-accent bg-accent text-on-accent' : 'border-faint/60'}`}
        style={{ borderRadius: 'var(--lm-poll-mark-radius, 9999px)' }}
      >
        {mine && <Check size={12} strokeWidth={3} />}
      </span>
      <span className="relative min-w-0 flex-1 break-words">{text}</span>
      <span className="relative shrink-0 text-xs font-semibold text-muted tabular-nums">{pct}%</span>
    </button>
  )
}

/** "poll:<channel>~<message>": a poll as a window or docked panel, to follow the votes while chatting elsewhere. */
export const pollPanel = (m: Message) => panelKey('poll', `${m.channel_id}~${m.id}`)
export function pollOf(s: ReturnType<typeof useStore.getState>, id: string): Message | undefined {
  const [channelId, messageId] = id.split('~')
  return s.messages[channelId]?.find((m) => m.id === messageId)
}

export function PollWindow({ id }: { id: string }) {
  const message = useStore((s) => pollOf(s, id))
  const meId = useStore((s) => s.me?.id)
  const [channelId, messageId] = id.split('~')
  const go = (
    <button type="button" onClick={() => openMessageLink(channelId, messageId)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-surface-2 hover:text-fg">
      <CornerDownRight size={14} /> Zur Nachricht
    </button>
  )
  if (!message?.poll)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-surface p-6 text-center text-sm text-muted">
        <p>Die Umfrage ist gerade nicht geladen (der Kanal war seit dem Start noch nicht offen).</p>
        {go}
      </div>
    )
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-surface px-3 pt-2 pb-3">
      <div className="flex items-center justify-between gap-2 text-xs text-faint">
        <span className="truncate">von {displayName(message.author)}</span>
        {go}
      </div>
      <PollCardView message={message} poll={message.poll} meId={meId} inWindow />
    </div>
  )
}

export function PollCardView({ message, poll, meId, inWindow }: { message: Message; poll: Poll; meId?: string; inWindow?: boolean }) {
  const users = useStore((s) => s.users)
  const [error, setError] = useState<string | null>(null)
  const voters = new Set(poll.options.flatMap((o) => o.voter_ids))
  const total = voters.size
  const most = Math.max(0, ...poll.options.map((o) => o.voter_ids.length))
  const mine = message.author.id === meId
  const voted = !!meId && voters.has(meId)
  const locked = poll.closed || !!message.pending || !!message.failed

  const vote = (option: number, el: HTMLElement) => {
    setError(null)
    togglePollVote(message, option).then(
      (now) => now && checkBurst(el),
      (e) => setError(e instanceof Error ? e.message : 'Abstimmen fehlgeschlagen'),
    )
  }

  const close = () => {
    setError(null)
    closePoll(message).catch((e) => setError(e instanceof Error ? e.message : 'Beenden fehlgeschlagen'))
  }

  return (
    <div
      className="lm-poll mt-1.5 max-w-md rounded-card border border-line bg-surface-2/70 px-4 py-3"
      data-voted={voted || undefined}
      data-closed={poll.closed || undefined}
      style={poll.multi ? ({ '--lm-poll-mark-radius': '4px' } as CSSProperties) : undefined}
    >
      <div className="flex items-center gap-1.5 text-xs font-semibold text-faint">
        {poll.closed ? <Lock size={14} /> : <ListChecks size={14} />}
        <span className="flex-1">{poll.closed ? 'Umfrage beendet' : poll.multi ? 'Umfrage · mehrere Antworten möglich' : 'Umfrage · eine Antwort'}</span>
        {!inWindow && !isMobile() && !message.pending && (
          <button
            type="button"
            {...dockable(pollPanel(message))}
            onClick={() => popChat(pollPanel(message))}
            title="Als Fenster (Stimmen verfolgen, während du woanders schreibst; an den Rand ziehen = andocken)"
            aria-label="Umfrage als Fenster"
            className="-my-1 rounded-md p-1 text-faint opacity-60 transition-opacity hover:bg-surface hover:text-fg hover:opacity-100 focus-visible:opacity-100"
          >
            <PictureInPicture2 size={14} />
          </button>
        )}
      </div>
      <h3 className="mt-1 font-display text-base font-bold break-words">{poll.question}</h3>
      <div className="mt-2.5 space-y-1.5">
        {poll.options.map((o, i) => {
          const pct = total ? Math.round((o.voter_ids.length / total) * 100) : 0
          return (
            <OptionRow
              key={i}
              text={o.text}
              voters={o.voter_ids.length}
              pct={pct}
              mine={!!meId && o.voter_ids.includes(meId)}
              leading={poll.closed && most > 0 && o.voter_ids.length === most}
              disabled={locked}
              names={namesOf(o.voter_ids, users, meId)}
              onVote={(el) => vote(i, el)}
            />
          )
        })}
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-3 text-sm text-muted">
        <span className="tabular-nums">
          {total} {total === 1 ? 'Person hat' : 'Personen haben'} abgestimmt
        </span>
        {mine && !poll.closed && !message.pending && !message.failed && (
          <button onClick={close} className="rounded-lg px-2 py-1 text-xs font-medium text-faint transition-colors hover:bg-surface hover:text-fg">
            Umfrage beenden
          </button>
        )}
      </div>
      {error && <div className="mt-1.5 text-xs text-danger">{error}</div>}
    </div>
  )
}
