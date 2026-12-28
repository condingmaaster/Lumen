import {
  ArrowLeftRight,
  Headphones,
  HeadphoneOff,
  LoaderCircle,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  PhoneOff,
  RotateCcw,
  SignalHigh,
  SignalLow,
  SignalMedium,
  SignalZero,
  Video,
  VideoOff,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { useStore, voiceIn } from '../../lib/store'
import {
  dismissVoiceNotice,
  useConnectionStats,
  usePttActive,
  useVoice,
  useVoiceNotice,
  useVoiceReconnecting,
  useVoiceSettings,
} from '../../lib/voice'
import type { ConnectionQualityLevel } from '../../lib/voice'
import { SoundboardButton } from './Soundboard'
import { openVoiceChannel, useChannelLabel } from './shared'
import { canShareScreen } from '../../lib/mobile'

const QUALITY: Record<ConnectionQualityLevel, { icon: typeof SignalHigh; color: string; label: string }> = {
  excellent: { icon: SignalHigh, color: 'text-success', label: 'Hervorragend' },
  good: { icon: SignalMedium, color: 'text-success', label: 'Gut' },
  poor: { icon: SignalLow, color: 'text-warning', label: 'Schwach' },
  lost: { icon: SignalZero, color: 'text-danger', label: 'Unterbrochen' },
  unknown: { icon: SignalHigh, color: 'text-success', label: 'Verbunden' },
}

function QualityIcon() {
  const { quality, rtt } = useConnectionStats()
  const q = QUALITY[quality]
  const Icon = q.icon
  const title = `Verbindung: ${q.label}${rtt != null ? ` · Ping ${rtt} ms` : ''}`
  return (
    <span title={title} className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${q.color}`}>
      <Icon size={18} strokeWidth={2.4} />
    </span>
  )
}

function PanelButton({
  onClick,
  title,
  on,
  children,
  label,
}: {
  onClick: () => void
  title: string
  on?: boolean
  children: ReactNode
  label: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={on}
      className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
        on ? 'bg-accent text-on-accent hover:bg-accent-hover' : 'bg-surface-2 text-muted hover:bg-elevated hover:text-fg'
      }`}
    >
      {children}
      <span className="truncate">{label}</span>
    </button>
  )
}

/** Mic + headphone toggles (also usable standalone inside a user bar). */
export function VoiceUserControls({ size = 18 }: { size?: number }) {
  const v = useVoice()
  const btn = 'relative grid h-8 w-8 place-items-center rounded-lg transition-colors hover:bg-surface-2'
  return (
    <div className="flex items-center gap-0.5">
      <button
        type="button"
        onClick={v.toggleMute}
        title={v.muted ? 'Stummschaltung aufheben' : 'Stummschalten'}
        aria-pressed={v.muted}
        className={`${btn} ${v.muted ? 'bg-danger/10 text-danger' : 'text-muted hover:text-fg'}`}
      >
        {v.muted ? <MicOff key="off" size={size} className="lm-turnin" /> : <Mic key="on" size={size} className="lm-turnin" style={{ '--lm-turn': '35deg' } as CSSProperties} />}
      </button>
      <button
        type="button"
        onClick={v.toggleDeafen}
        title={v.deafened ? 'Ton wieder einschalten' : 'Ton ausschalten'}
        aria-pressed={v.deafened}
        className={`${btn} ${v.deafened ? 'bg-danger/10 text-danger' : 'text-muted hover:text-fg'}`}
      >
        {v.deafened ? <HeadphoneOff key="off" size={size} className="lm-turnin" /> : <Headphones key="on" size={size} className="lm-turnin" style={{ '--lm-turn': '35deg' } as CSSProperties} />}
      </button>
    </div>
  )
}

function ModeHint() {
  const mode = useVoiceSettings((s) => s.mode)
  const key = useVoiceSettings((s) => s.pttKey)
  const ptt = usePttActive()
  if (mode !== 'ptt') return <span className="truncate">Sprachaktivierung</span>
  return (
    <span className="flex min-w-0 items-center gap-1.5 truncate">
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ptt ? 'bg-success' : 'bg-faint'}`} />
      {key ? (
        <>
          Push-to-Talk:{' '}
          <kbd className="rounded border border-line bg-surface-2 px-1 font-sans text-[10px] text-fg">{key.label}</kbd>
        </>
      ) : (
        'Push-to-Talk: keine Taste'
      )}
    </span>
  )
}

/**
 * Voice strip shown above the user bar: connection status, channel, ping, camera/screen,
 * disconnect — plus mic/deafen toggles (always visible, like Discord).
 * Pass `userControls={false}` if the user bar renders <VoiceUserControls/> itself.
 */
export function VoicePanel({ userControls = true }: { userControls?: boolean }) {
  const v = useVoice()
  const reconnecting = useVoiceReconnecting()
  const notice = useVoiceNotice()
  const label = useChannelLabel(v.channelId)
  const active = v.state === 'connected' || v.state === 'connecting'

  return (
    <div className="lm-dock border-t border-line bg-surface/60">
      {active && (
        <div className="lm-radio px-2 pb-2 pt-2 animate-in">
          <div className="flex items-center gap-1.5">
            {v.state === 'connecting' || reconnecting ? (
              <span className="grid h-7 w-7 shrink-0 place-items-center text-warning">
                <LoaderCircle size={17} className="animate-spin" />
              </span>
            ) : (
              <QualityIcon />
            )}
            <div className="min-w-0 flex-1 leading-tight">
              <div
                className={`truncate text-[13px] font-semibold ${
                  v.state === 'connecting' || reconnecting ? 'text-warning' : 'text-success'
                }`}
              >
                {v.state === 'connecting' ? 'Verbinde…' : reconnecting ? 'Verbindung wird wiederhergestellt…' : 'Sprache verbunden'}
              </div>
              <button
                type="button"
                onClick={() => openVoiceChannel(label, v.channelId)}
                className="block max-w-full truncate text-left text-xs text-muted hover:text-fg hover:underline"
                title={label ? `${label.name}${label.context ? ` / ${label.context}` : ''}` : undefined}
              >
                {label?.name}
                {label?.context && <span className="text-faint"> / {label.context}</span>}
                {v.state === 'connected' && <DockTime channelId={v.channelId} />}
              </button>
            </div>
            <button
              type="button"
              onClick={v.leave}
              title="Verbindung trennen"
              aria-label="Verbindung trennen"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-danger/15 hover:text-danger"
            >
              <PhoneOff size={18} />
            </button>
          </div>
          {v.state === 'connected' && (
            <div className="mt-2 flex gap-1.5">
              <PanelButton
                onClick={v.toggleVideo}
                on={v.video}
                title={v.video ? 'Kamera ausschalten' : 'Kamera einschalten'}
                label="Kamera"
              >
                {v.video ? <Video size={15} /> : <VideoOff size={15} />}
              </PanelButton>
              {canShareScreen() && (
                <PanelButton
                  onClick={v.toggleScreen}
                  on={v.streaming}
                  title={v.streaming ? 'Übertragung beenden' : 'Bildschirm teilen'}
                  label={v.streaming ? 'Beenden' : 'Bildschirm'}
                >
                  {v.streaming ? <MonitorOff size={15} /> : <MonitorUp size={15} />}
                </PanelButton>
              )}
              {v.streaming && (
                <PanelButton onClick={v.changeScreen} title="Stream ändern (Quelle oder Qualität)" label="Ändern">
                  <ArrowLeftRight size={15} />
                </PanelButton>
              )}
              <SoundboardButton variant="panel" />
            </div>
          )}
        </div>
      )}

      {v.state === 'error' && (
        <div className="flex items-start gap-2 px-3 py-2 animate-in">
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-[13px] font-semibold text-danger">Sprachverbindung fehlgeschlagen</div>
            <div className="text-xs text-muted">{v.error}</div>
          </div>
          {v.channelId && (
            <button
              type="button"
              onClick={() => void v.join(v.channelId!)}
              title="Erneut versuchen"
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
            >
              <RotateCcw size={15} />
            </button>
          )}
          <button
            type="button"
            onClick={v.leave}
            title="Schließen"
            className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {notice && (
        <div className="mx-2 mb-2 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-2.5 py-1.5 text-xs text-fg animate-in">
          <span className="min-w-0 flex-1">{notice}</span>
          <button type="button" onClick={dismissVoiceNotice} className="text-muted hover:text-fg" aria-label="Schließen">
            <X size={13} />
          </button>
        </div>
      )}

      {userControls && (
        <div className={`flex items-center gap-2 py-1 pl-3 pr-1.5 ${active || v.state === 'error' ? 'border-t border-line/60' : ''}`}>
          <div className="min-w-0 flex-1 text-[11px] text-faint">
            <ModeHint />
          </div>
          <VoiceUserControls />
        </div>
      )}
    </div>
  )
}

/** "· 04:25" since this device joined the channel. */
function DockTime({ channelId }: { channelId: string | null }) {
  const since = useStore((s) => (s.me && channelId ? voiceIn(s, channelId).find((x) => x.user_id === s.me!.id)?.joined_at : undefined))
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  if (!since) return null
  const sec = Math.max(0, Math.floor((now - since) / 1000))
  const h = Math.floor(sec / 3600)
  const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0')
  return (
    <span className="font-mono text-faint tabular-nums">
      {' · '}
      {h ? `${h}:` : ''}
      {mm}:{String(sec % 60).padStart(2, '0')}
    </span>
  )
}
