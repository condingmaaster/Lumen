import { useEffect, useState } from 'react'
import { ToggleRow } from './Toggle'

interface Startup {
  openAtLogin: boolean
  startMinimized: boolean
  closeToTray: boolean
  /** False in a development run on Linux, where there is no app file to start. */
  autostartWorks?: boolean
}
type Bridge = { get: () => Promise<Startup>; set: (p: Partial<Startup>) => Promise<Startup> }
const bridge = () => (window as unknown as { lumenDesktop?: { startup?: Bridge } }).lumenDesktop?.startup

/** Discord's "Windows-Einstellungen" for the desktop app (desktop/startup.cjs); renders nothing in the browser. */
export function StartupSettings() {
  const [s, setS] = useState<Startup | null>(null)
  useEffect(() => {
    bridge()
      ?.get()
      .then(setS)
      .catch(() => setS(null))
  }, [])
  const b = bridge()
  if (!b || !s) return null
  const set = (p: Partial<Startup>) => {
    setS({ ...s, ...p })
    void b.set(p).then((n) => setS((o) => ({ ...o, ...n })))
  }
  return (
    <div className="mt-10">
      <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-faint">Desktop-App</h3>
      <ToggleRow
        title="Lumen beim Start des Computers öffnen"
        desc={s.autostartWorks === false ? 'Geht nur in der installierten App, nicht in dieser Entwicklungsfassung.' : 'Lumen startet von selbst, wenn du dich am Computer anmeldest.'}
        on={s.openAtLogin}
        disabled={s.autostartWorks === false}
        onChange={(v) => set({ openAtLogin: v })}
      />
      {s.openAtLogin && (
        <ToggleRow
          title="Minimiert starten"
          desc="Beim Start mit dem Computer bleibt Lumen im Hintergrund (im Infobereich, falls eingeschaltet), statt das Fenster zu öffnen."
          on={s.startMinimized}
          onChange={(v) => set({ startMinimized: v })}
        />
      )}
      <ToggleRow
        title="Beim Schließen im Infobereich weiterlaufen"
        desc="Das X schließt nur das Fenster: Lumen bleibt als Symbol neben der Uhr, Anrufe und Benachrichtigungen laufen weiter. Beenden über das Symbol (Rechtsklick → Lumen beenden)."
        on={s.closeToTray}
        onChange={(v) => set({ closeToTray: v })}
      />
    </div>
  )
}
