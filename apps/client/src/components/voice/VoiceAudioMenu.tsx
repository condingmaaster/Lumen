import { Volume2, VolumeX, X } from 'lucide-react'
import { setUserLocalMute, setUserVolume, useUserAudioPref } from '../../lib/voice'
import { MenuItem } from '../Overlay'

/** Right-click menu part for someone in voice (Lumen user or bridged Discord/Minecraft person): own volume
 * for them and "Für mich stummschalten". Both only change what this device plays back. */
export function VoiceAudioMenuItems({ userId, name }: { userId: string; name: string }) {
  const pref = useUserAudioPref(userId)
  return (
    <>
      <div className="px-2.5 pt-1 pb-1.5">
        <div className="mb-1 flex items-center justify-between text-[11px] font-bold tracking-wider text-faint uppercase">
          <span>Benutzerlautstärke</span>
          <span className={`tabular-nums ${pref.volume > 100 ? 'text-warning' : 'text-muted'}`}>{pref.volume}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={200}
          step={1}
          value={pref.volume}
          onChange={(e) => setUserVolume(userId, Number(e.target.value))}
          onDoubleClick={() => setUserVolume(userId, 100)}
          // The menu walks its entries with Up/Down; on the slider those keys move the volume.
          onKeyDown={(e) => e.stopPropagation()}
          className="w-full accent-[var(--lm-accent)]"
          aria-label={`Lautstärke von ${name}`}
        />
      </div>
      <MenuItem
        icon={pref.muted ? <VolumeX size={16} className="text-danger" /> : <Volume2 size={16} />}
        label="Für mich stummschalten"
        onClick={() => setUserLocalMute(userId, !pref.muted)}
        hint={
          <span className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${pref.muted ? 'border-danger bg-danger text-white' : 'border-current opacity-60'}`}>
            {pref.muted && <X size={11} strokeWidth={3} />}
          </span>
        }
      />
    </>
  )
}
