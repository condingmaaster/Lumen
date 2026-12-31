import { clockOpts } from '../lib/reading'
import { Check, Copy, MessageSquareText, Pencil, Radio, Settings, Smile, X } from 'lucide-react'
import { useState } from 'react'
import { setCustomStatus, setOwnPresence, setStatusUntil } from '../lib/actions'
import { usePrefs } from '../lib/prefs'
import type { OwnStatus } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { useStore } from '../lib/store'
import { useUi } from '../lib/ui'
import { decorationOf, themeProps } from '../lib/cosmetics'
import { Avatar, STATUS_LABEL, StatusDot } from './Avatar'
import { ProfileFrame, StyledName } from './Cosmetics'
import { Banner, CardEffect } from './Profile'
import { Floating, Modal, ModalHeader, useAnchor } from './Overlay'
import { EmojiPicker } from './EmojiPicker'
import { toast } from '../lib/toast'
import { toggleStreamer, useStreamerActive } from '../lib/streamer'

const OPTIONS: { id: OwnStatus; hint?: string }[] = [
  { id: 'online' },
  { id: 'idle' },
  { id: 'dnd', hint: 'Du erhältst keine Desktop-Benachrichtigungen.' },
  { id: 'invisible', hint: 'Du wirkst offline, kannst Lumen aber normal nutzen.' },
]

const shownStatus = (s: OwnStatus) => (s === 'invisible' ? 'offline' : s)

const cut128 = (t: string) => [...t].slice(0, 128).join('')

export function UserBar() {
  const me = useStore((s) => s.me)
  const conn = useStore((s) => s.conn)
  const status = usePrefs((s) => s.status)
  const custom = usePrefs((s) => s.customStatus)
  // Automatic "Abwesend" (lib/autoIdle.ts) shows here too, as everyone else sees it.
  const autoIdle = useStore((s) => status === 'online' && !!s.me && s.presences[s.me.id]?.status === 'idle')
  const openSettings = useUi((s) => s.openSettings)
  const { anchor: menu, toggle, close: closeMenu } = useAnchor()
  const [editCustom, setEditCustom] = useState(false)
  const streamer = useStreamerActive()
  if (!me) return null

  const sub = conn !== 'online' ? (conn === 'connecting' ? 'Verbinde…' : 'Offline') : custom || STATUS_LABEL[autoIdle ? 'idle' : status]

  return (
    <footer className="lm-self flex items-center gap-1 border-t border-line bg-surface/80 px-2 py-1.5">
      <button
        onClick={(e) => toggle(e.currentTarget)}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg py-1 pr-1 pl-0.5 text-left transition-colors hover:bg-surface-2"
        title="Status ändern"
      >
        <span data-self-avatar className="shrink-0">
          <Avatar name={displayName(me)} src={me.avatar_url} size={34} status={conn === 'online' ? (autoIdle ? 'idle' : shownStatus(status)) : 'offline'} ring="border-app" decoration={decorationOf(me)} />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-sm font-semibold">{displayName(me)}</div>
          <div className="truncate text-xs text-muted">{sub}</div>
        </div>
      </button>
      {streamer && (
        <button
          onClick={() => openSettings('streamer')}
          onContextMenu={(e) => {
            e.preventDefault()
            toggleStreamer()
          }}
          title="Streamer-Modus ist an (Rechtsklick: ausschalten)"
          className="lm-streamer-pill flex shrink-0 items-center gap-1 rounded-md bg-danger px-1.5 py-1 text-[10px] font-bold tracking-wide text-white uppercase"
        >
          <Radio size={12} /> Live
        </button>
      )}
      <button onClick={() => openSettings('account')} title="Benutzereinstellungen" className="group rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-fg">
        <Settings size={19} className="lm-gear" />
      </button>

      {menu && (
        <Floating anchor={menu} side="top" align="start" onClose={() => closeMenu()}>
          {/* Same look as the profile card others see: banner, theme, frame and profile effect. */}
          <div className="pf-card glass relative w-[280px] overflow-hidden rounded-card border border-line bg-elevated shadow-2xl" {...themeProps(me)}>
            <ProfileFrame user={me} />
            <CardEffect user={me} />
            <Banner user={me} height={80} />
            <div className="relative -mt-8 px-3">
              <div className="inline-block rounded-full border-4 border-elevated">
                <Avatar name={displayName(me)} src={me.avatar_url} size={56} status={shownStatus(status)} ring="border-elevated" decoration={decorationOf(me)} decoAnim="loop" />
              </div>
              <StyledName user={me} live={false} anim="loop" className="block font-display text-lg font-bold leading-tight" />
              <div className="text-sm text-muted">@{me.username}</div>
            </div>
            <div className="m-2 rounded-lg bg-surface p-1">
              {OPTIONS.map((o) => (
                <button
                  key={o.id}
                  onClick={() => {
                    setOwnPresence(o.id)
                    closeMenu()
                  }}
                  className="flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-2"
                >
                  <StatusDot status={shownStatus(o.id)} size={8} ring="border-surface" className={`mt-0.5 ${o.id === 'invisible' ? 'opacity-70' : ''}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{STATUS_LABEL[o.id]}</span>
                    {o.hint && <span className="block text-xs text-faint">{o.hint}</span>}
                  </span>
                  {status === o.id && <Check size={16} className="mt-0.5 text-accent" />}
                </button>
              ))}
              {status !== 'online' && <StatusEnd />}
              <div className="my-1 h-px bg-line" />
              <button
                onClick={() => {
                  closeMenu()
                  setEditCustom(true)
                }}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-2"
              >
                <MessageSquareText size={16} className="text-muted" />
                <span className="min-w-0 flex-1 truncate">{custom ? custom : 'Benutzerdefinierten Status festlegen'}</span>
                {custom ? <Pencil size={14} className="text-faint" /> : null}
              </button>
              <button
                onClick={() => {
                  closeMenu()
                  openSettings('profile')
                }}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-2"
              >
                <Pencil size={16} className="text-muted" /> Profil bearbeiten
              </button>
              <button
                onClick={() => {
                  void navigator.clipboard?.writeText(me.username)
                  closeMenu()
                }}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-2"
              >
                <Copy size={16} className="text-muted" /> Benutzernamen kopieren
              </button>
              <button
                onClick={() => {
                  toggleStreamer()
                  closeMenu()
                }}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-2"
              >
                <Radio size={16} className={streamer ? 'text-danger' : 'text-muted'} />
                <span className="min-w-0 flex-1">Streamer-Modus</span>
                {streamer && <Check size={16} className="text-accent" />}
              </button>
            </div>
          </div>
        </Floating>
      )}
      {editCustom && <CustomStatusDialog onClose={() => setEditCustom(false)} />}
    </footer>
  )
}

const STATUS_ENDS: [string, number][] = [
  ['15 Minuten', 15 * 60_000],
  ['1 Stunde', 3_600_000],
  ['8 Stunden', 8 * 3_600_000],
  ['24 Stunden', 24 * 3_600_000],
  ['3 Tage', 3 * 24 * 3_600_000],
]

/** Discord's "Für 1 Stunde …" under Abwesend / Nicht stören / Unsichtbar: back to Online by itself. */
function StatusEnd() {
  const until = usePrefs((s) => s.statusUntil)
  const left = until === null ? null : new Date(until).toLocaleString('de-DE', { weekday: 'short', ...clockOpts() })
  return (
    <label className="mt-1 flex items-center gap-2 rounded-md px-2 py-1 text-xs text-muted">
      <span className="min-w-0 flex-1">{left ? `Online ab ${left}` : 'Zurück zu Online'}</span>
      <select
        value=""
        onChange={(e) => setStatusUntil(e.target.value === 'never' ? null : Date.now() + Number(e.target.value))}
        className="shrink-0 rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-xs text-fg outline-none focus:border-accent"
      >
        <option value="" disabled>
          {until === null ? 'Nie' : 'Ändern …'}
        </option>
        {STATUS_ENDS.map(([label, ms]) => (
          <option key={label} value={ms}>
            nach {label}
          </option>
        ))}
        {until !== null && <option value="never">Nie</option>}
      </select>
    </label>
  )
}

/** End time for a "Löschen nach" choice (unix ms), or null for never. */
function statusEnd(choice: string): number | null {
  const now = Date.now()
  if (choice === '30m') return now + 30 * 60_000
  if (choice === '1h') return now + 3_600_000
  if (choice === '4h') return now + 4 * 3_600_000
  if (choice === 'today') return new Date().setHours(24, 0, 0, 0)
  return null
}

function CustomStatusDialog({ onClose }: { onClose: () => void }) {
  const current = usePrefs((s) => s.customStatus)
  const currentUntil = usePrefs((s) => s.customStatusUntil)
  const [text, setText] = useState(current ?? '')
  const { anchor: picker, toggle: togglePicker, close: closePicker } = useAnchor()
  // Discord's "Löschen nach": today by default; an open status keeps what it had.
  const [clear, setClear] = useState<string>(current ? (currentUntil === null ? 'never' : 'keep') : 'today')
  const save = (value: string | null) => {
    // Cut by characters: a cut by UTF-16 units could split an emoji in two.
    const v = value?.trim() ? cut128(value.trim()) : null
    setCustomStatus(v, clear === 'keep' ? currentUntil : statusEnd(clear))
    onClose()
  }
  return (
    <Modal onClose={onClose} label="Benutzerdefinierter Status">
      <ModalHeader title="Benutzerdefinierten Status festlegen" subtitle="Für alle sichtbar, die dich sehen können." onClose={onClose} />
      <div className="px-5 pb-5">
        <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-faint">Was machst du gerade?</label>
        <div className="flex items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2 focus-within:border-accent">
          <input
            autoFocus
            value={text}
            onChange={(e) => setText(cut128(e.target.value))}
            onKeyDown={(e) => e.key === 'Enter' && save(text)}
            placeholder="z. B. Baut am Spawn 🏰"
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint"
          />
          <button onClick={(e) => togglePicker(e.currentTarget)} className="text-faint hover:text-fg" title="Emoji einfügen" aria-label="Emoji einfügen">
            <Smile size={18} />
          </button>
          {text && (
            <button onClick={() => setText('')} className="text-faint hover:text-fg" title="Leeren">
              <X size={16} />
            </button>
          )}
        </div>
        {picker && (
          <Floating anchor={picker} side="bottom" align="end" onClose={() => closePicker()}>
            <EmojiPicker
              onPick={(e) => {
                // A server's own emoji is a picture the status (plain text) can't show.
                if (e.startsWith(':')) return toast('Eigene Server-Emojis gehen im Status nicht, nur normale.', { kind: 'info' })
                setText((t) => cut128(t ? `${t} ${e}` : `${e} `))
                closePicker()
              }}
              onClose={() => closePicker()}
            />
          </Floating>
        )}
        <div className="mt-1 text-right text-xs text-faint">{text.length}/128</div>
        <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-faint" htmlFor="lm-status-clear">
          Löschen nach
        </label>
        <select
          id="lm-status-clear"
          value={clear}
          onChange={(e) => setClear(e.target.value)}
          className="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm outline-none focus:border-accent"
        >
          {current && currentUntil !== null && <option value="keep">Wie bisher (um {new Date(currentUntil).toLocaleTimeString('de-DE', clockOpts())})</option>}
          <option value="today">Heute</option>
          <option value="4h">4 Stunden</option>
          <option value="1h">1 Stunde</option>
          <option value="30m">30 Minuten</option>
          <option value="never">Nicht löschen</option>
        </select>
      </div>
      <div className="flex justify-between gap-2 border-t border-line bg-surface px-5 py-3">
        <button onClick={() => save(null)} disabled={!current} className="rounded-lg px-3 py-2 text-sm text-danger hover:underline disabled:opacity-0">
          Status entfernen
        </button>
        <div className="flex gap-2">
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-muted hover:text-fg hover:underline">
            Abbrechen
          </button>
          <button onClick={() => save(text)} className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover">
            Speichern
          </button>
        </div>
      </div>
    </Modal>
  )
}
