import { useEffect, useState } from 'react'
import { ToggleRow } from './Toggle'

interface Startup {
  openAtLogin: boolean
  startMinimized: boolean
  closeToTray: boolean
  hardwareAcceleration: boolean
  /** Whether this run uses the GPU (the switch takes effect at the next start). */
  gpuNow?: boolean
  /** False in a development run on Linux, where there is no app file to start. */
  autostartWorks?: boolean
}
type Bridge = { get: () => Promise<Startup>; set: (p: Partial<Startup>) => Promise<Startup>; restart?: () => void }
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
    // Only the switched keys come back from this answer: an earlier answer must not undo a later switch.
    const keys = Object.keys(p) as (keyof Startup)[]
    b.set(p)
      .then((n) => setS((o) => o && { ...o, ...Object.fromEntries(keys.map((k) => [k, n[k]])) }))
      .catch(() => b.get().then(setS, () => {}))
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
      <ToggleRow
        title="Hardwarebeschleunigung"
        desc="Nutzt die Grafikkarte, damit Lumen flüssig läuft. Aus hilft bei Flackern, schwarzen Fenstern oder Grafiktreiber-Problemen. Wirkt nach einem Neustart von Lumen."
        on={s.hardwareAcceleration}
        onChange={(v) => set({ hardwareAcceleration: v })}
      >
        {s.gpuNow !== undefined && s.gpuNow !== s.hardwareAcceleration && b.restart && (
          <div className="mt-3 flex items-center gap-3 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-sm">
            <span className="flex-1">Gilt ab dem nächsten Start. Ein laufender Anruf endet beim Neustart.</span>
            <button onClick={() => b.restart?.()} className="rounded-md bg-accent px-3 py-1 font-semibold text-on-accent hover:bg-accent-hover">
              Jetzt neu starten
            </button>
          </div>
        )}
      </ToggleRow>
    </div>
  )
}
