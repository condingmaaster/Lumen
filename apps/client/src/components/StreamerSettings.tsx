// Settings page for the Streamer-Modus (lib/streamer.ts).

import { Radio } from 'lucide-react'
import { setStreamer, toggleStreamer, useStreamer, useStreamerActive } from '../lib/streamer'
import { ToggleRow } from './Toggle'

export function StreamerSettings() {
  const s = useStreamer()
  const active = useStreamerActive()
  return (
    <>
      <h2 className="mb-5 font-display text-xl font-bold">Streamer-Modus</h2>
      <div className="lm-hero mb-6 flex items-center gap-4 rounded-2xl px-6 py-5">
        <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${active ? 'bg-danger text-white' : 'bg-accent-soft text-accent'}`}>
          <Radio size={22} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-display text-lg font-bold">{active ? 'Streamer-Modus ist an' : 'Streamer-Modus ist aus'}</div>
          <p className="mt-0.5 text-sm text-muted">
            Versteckt beim Streamen, was Zuschauer nicht sehen sollen, und hält Lumen ruhig. Gilt nur auf diesem Gerät.
          </p>
        </div>
        <button onClick={toggleStreamer} className={`shrink-0 rounded-lg px-4 py-2 text-sm font-medium text-white ${active ? 'bg-danger hover:opacity-90' : 'bg-accent hover:opacity-90'}`}>
          {active ? 'Ausschalten' : 'Einschalten'}
        </button>
      </div>
      <ToggleRow
        title="Beim Bildschirm teilen automatisch an"
        desc="Sobald du in einem Anruf deinen Bildschirm teilst, schaltet sich der Streamer-Modus ein und danach wieder aus."
        on={s.auto}
        onChange={(auto) => setStreamer({ auto })}
      />
      <ToggleRow title="Persönliche Daten verstecken" desc="Deine E-Mail-Adresse bleibt verdeckt und lässt sich nicht aufdecken." on={s.personal} onChange={(personal) => setStreamer({ personal })} />
      <ToggleRow title="Einladungslinks verstecken" desc="Einladungslinks werden nie als Text angezeigt. Kopieren geht weiterhin." on={s.invites} onChange={(invites) => setStreamer({ invites })} />
      <ToggleRow title="Töne ausschalten" desc="Keine Töne für Nachrichten, Beitritte und Anrufe." on={s.sounds} onChange={(sounds) => setStreamer({ sounds })} />
      <ToggleRow title="Desktop-Benachrichtigungen ausschalten" desc="Keine Benachrichtigungen, die über dem Stream aufpoppen." on={s.notifications} onChange={(notifications) => setStreamer({ notifications })} />
    </>
  )
}
