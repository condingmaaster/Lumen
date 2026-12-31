import { Music2, PictureInPicture2, Settings, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { DEFAULT_SOUNDS, PLAY_COOLDOWN_MS, playInVoice, useSoundboard } from '../../lib/soundboard'
import { useStore } from '../../lib/store'
import { SOUNDS_PANEL, popChat } from '../../lib/dock'
import { isMobile } from '../../lib/mobile'
import { useUi } from '../../lib/ui'
import { useVoice } from '../../lib/voice'
import { Portal, useLayer } from '../Overlay'
import { RoundButton, clamp, useChannelLabel } from './shared'

const WIDTH = 300

function SoundButton({ emoji, name, disabled, onClick }: { emoji: string | null; name: string; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={name}
      className="flex min-w-0 items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2 py-1.5 text-left text-xs font-medium transition-colors hover:border-accent/50 hover:bg-elevated disabled:opacity-50"
    >
      <span className="shrink-0 text-base leading-none">{emoji || '🔊'}</span>
      <span className="truncate">{name}</span>
    </button>
  )
}

/** The sounds, the volume and the way to the settings: in the popover above the call controls or as a panel or window (lib/dock SOUNDS_PANEL). */
function SoundboardBody({ channelId, onClose, onWindow }: { channelId: string; onClose?: () => void; onWindow?: () => void }) {
  const label = useChannelLabel(channelId)
  const spaces = useStore((s) => s.spaces)
  const custom = useSoundboard((s) => s.sounds)
  const { volume, muted, set } = useSoundboard()
  const [cool, setCool] = useState(false)
  useEffect(() => {
    if (!cool) return
    const t = setTimeout(() => setCool(false), PLAY_COOLDOWN_MS)
    return () => clearTimeout(t)
  }, [cool])

  const play = (id: string) => playInVoice(channelId, id) && setCool(true)
  // Space channels use that space's sounds; DM calls offer the sounds of every space.
  const shown = spaces.filter((sp) => (label?.spaceId ? sp.id === label.spaceId : true)).filter((sp) => custom[sp.id]?.length)

  return (
    <>
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Music2 size={15} className="text-accent" />
        <span className="flex-1 text-sm font-semibold">Soundboard</span>
        {onWindow && (
          <button type="button" onClick={onWindow} title="Als Fenster öffnen (bleibt offen, lässt sich andocken)" className="grid h-7 w-7 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">
            <PictureInPicture2 size={15} />
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            useUi.getState().openSettings('voice')
            onClose?.()
          }}
          title="Soundboard verwalten"
          className="grid h-7 w-7 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
        >
          <Settings size={15} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        <div className="mb-1 px-0.5 text-[11px] font-bold uppercase tracking-wider text-faint">Standard</div>
        <div className="grid grid-cols-2 gap-1.5">
          {DEFAULT_SOUNDS.map((d) => (
            <SoundButton key={d.id} emoji={d.emoji} name={d.name} disabled={cool} onClick={() => play(d.id)} />
          ))}
        </div>
        {shown.map((sp) => (
          <div key={sp.id} className="mt-3">
            <div className="mb-1 truncate px-0.5 text-[11px] font-bold uppercase tracking-wider text-faint">{sp.name}</div>
            <div className="grid grid-cols-2 gap-1.5">
              {custom[sp.id].map((s) => (
                <SoundButton key={s.id} emoji={s.emoji} name={s.name} disabled={cool} onClick={() => play(s.id)} />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2 border-t border-line px-3 py-2">
        <button
          type="button"
          onClick={() => set({ muted: !muted })}
          aria-pressed={muted}
          title={muted ? 'Soundboard auf diesem Gerät wieder einschalten' : 'Soundboard auf diesem Gerät stummschalten'}
          className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${muted ? 'bg-danger/10 text-danger' : 'text-muted hover:bg-surface-2 hover:text-fg'}`}
        >
          {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </button>
        <input
          type="range"
          min={0}
          max={100}
          value={volume}
          disabled={muted}
          onChange={(e) => set({ volume: Number(e.target.value) })}
          aria-label="Soundboard-Lautstärke"
          title="Soundboard-Lautstärke (nur auf diesem Gerät)"
          className="min-w-0 flex-1 accent-[var(--lm-accent)] disabled:opacity-40"
        />
        <span className="w-8 shrink-0 text-right text-xs text-muted tabular-nums">{volume}</span>
      </div>
    </>
  )
}

function SoundboardMenu({ anchor, channelId, onClose }: { anchor: DOMRect; channelId: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayer(ref, onClose)
  const left = clamp(anchor.left + anchor.width / 2 - WIDTH / 2, 8, window.innerWidth - WIDTH - 8)
  return (
    <Portal>
      <div
        ref={ref}
        role="dialog"
        aria-label="Soundboard"
        className="glass fixed z-[70] flex max-h-[min(70vh,460px)] flex-col overflow-hidden rounded-card border border-line bg-elevated shadow-2xl animate-pop"
        style={{ left, bottom: window.innerHeight - anchor.top + 8, width: WIDTH }}
      >
        <SoundboardBody channelId={channelId} onClose={onClose} onWindow={isMobile() ? undefined : () => (onClose(), popChat(SOUNDS_PANEL))} />
      </div>
    </Portal>
  )
}

/** The soundboard docked or floating: for whichever call is running. */
export function SoundboardPanel() {
  const v = useVoice()
  if (v.state !== 'connected' || !v.channelId) return <p className="flex-1 bg-surface p-6 text-center text-sm text-muted">Das Soundboard geht, sobald du in einem Anruf bist.</p>
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-elevated">
      <SoundboardBody channelId={v.channelId} />
    </div>
  )
}

/** Soundboard button for the voice controls; opens the sound popover above it. */
export function SoundboardButton({ variant }: { variant: 'panel' | 'round' }) {
  const v = useVoice()
  const ref = useRef<HTMLSpanElement>(null)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  // Dropped out of the call: the popover must not come back at an old spot after reconnecting.
  useEffect(() => {
    if (v.state !== 'connected') setAnchor(null)
  }, [v.state])
  if (v.state !== 'connected' || !v.channelId) return null
  const toggle = () => setAnchor(anchor ? null : (ref.current?.getBoundingClientRect() ?? null))
  return (
    // The menu closes on any mousedown outside it; on the button that would close it and the click right after reopen it.
    <span ref={ref} onMouseDown={(e) => e.stopPropagation()} className={variant === 'panel' ? 'flex min-w-0 flex-1' : 'flex'}>
      {variant === 'panel' ? (
        <button
          type="button"
          onClick={toggle}
          title="Soundboard"
          aria-expanded={!!anchor}
          className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${
            anchor ? 'bg-accent text-on-accent hover:bg-accent-hover' : 'bg-surface-2 text-muted hover:bg-elevated hover:text-fg'
          }`}
        >
          <Music2 size={15} />
          <span className="truncate">Sounds</span>
        </button>
      ) : (
        <RoundButton onClick={toggle} active={!!anchor} title="Soundboard">
          <Music2 size={20} />
        </RoundButton>
      )}
      {anchor && <SoundboardMenu anchor={anchor} channelId={v.channelId} onClose={() => setAnchor(null)} />}
    </span>
  )
}
