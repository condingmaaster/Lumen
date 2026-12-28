import { Check, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { type CheckResult, updateBridge, useUpdateState } from '../lib/update'

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${on ? 'bg-success' : 'bg-faint/60'}`}
    >
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  )
}

function Row({ title, desc, on, onChange }: { title: string; desc: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-4 border-b border-line py-4">
      <div className="min-w-0 flex-1">
        <div className="font-medium">{title}</div>
        <div className="text-sm text-muted">{desc}</div>
      </div>
      <Switch on={on} onChange={onChange} label={title} />
    </div>
  )
}

const CURRENT = 'Du hast die neueste Version.'

/** Settings block for the desktop app's self-update; renders nothing in the browser. */
export function UpdateSettings() {
  const [state, set] = useUpdateState()
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const bridge = updateBridge()
  if (!bridge || !state) return null

  const look = async () => {
    setChecking(true)
    setResult(null)
    const r: CheckResult = await bridge.check().catch((e: unknown) => ({ ok: false as const, error: String(e) }))
    setChecking(false)
    if (!r.ok) setResult('Update-Server nicht erreichbar. Versuch es später noch einmal.')
    else if (!r.supported) setResult('Diese Lumen-Installation aktualisiert sich nicht selbst (Entwicklungsfassung, Store oder entpackte Version).')
    else if (r.info) setResult(`Version ${r.info.version} ist verfügbar. Der Hinweis dazu erscheint unten rechts.`)
    else setResult(CURRENT)
  }

  return (
    <div className="mt-10">
      <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-faint">Lumen-Updates</h3>
      <div className="flex items-center gap-3 rounded-card border border-line bg-surface p-4">
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Lumen {state.version}</div>
          <div className="text-sm text-muted">Für CousinSMP, direkt aus den GitHub-Veröffentlichungen.</div>
        </div>
        <button
          onClick={() => void look()}
          disabled={checking}
          className="flex items-center gap-2 rounded-lg border border-line px-4 py-2 text-sm font-semibold hover:border-accent hover:text-accent disabled:opacity-40"
        >
          <RefreshCw size={15} className={checking ? 'animate-spin' : ''} /> Jetzt nach Updates suchen
        </button>
      </div>
      {result && (
        <p className="mt-2 flex items-center gap-1.5 text-sm text-muted">
          {result === CURRENT && <Check size={14} className="text-success" />}
          {result}
        </p>
      )}
      <Row title="Automatisch nach Updates suchen" desc="Beim Start und danach alle paar Stunden. Eingespielt wird erst nach deinem Klick." on={state.auto} onChange={(auto) => set({ auto })} />
      <Row title="Vorabversionen einbeziehen" desc="Auch Testfassungen anbieten, bevor sie für alle erscheinen." on={state.prerelease} onChange={(prerelease) => set({ prerelease })} />
    </div>
  )
}
