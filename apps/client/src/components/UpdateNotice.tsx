import { Download, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatSize } from '../lib/attachments'
import { type UpdateEvent, type UpdateInfo, updateBridge } from '../lib/update'
import { useInVoice } from '../lib/voice'

const FIRST_CHECK_MS = 4_000
const RECHECK_MS = 6 * 60 * 60_000

/** Desktop only: "update available" card with Jetzt / Später ("Später" lasts until the next start), and once after an update "aktualisiert". */
export function UpdateNotice() {
  const bridge = updateBridge()
  const inVoice = useInVoice()
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [later, setLater] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<Extract<UpdateEvent, { type: 'progress' }> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [updated, setUpdated] = useState<string | null>(null)

  useEffect(() => {
    if (!bridge) return
    void bridge
      .takeUpdated()
      .then(setUpdated)
      .catch(() => {})
    const off = bridge.onEvent((e) => {
      if (e.type === 'found') setInfo(e.info)
      else setProgress(e)
    })
    // The main process checks in the background too; this covers the start and long-running sessions.
    const look = async () => {
      try {
        const s = await bridge.state()
        const r = s.supported && s.auto ? await bridge.check() : null
        if (r?.ok) setInfo(r.info)
      } catch {}
    }
    const first = setTimeout(() => void look(), FIRST_CHECK_MS)
    const again = setInterval(() => void look(), RECHECK_MS)
    return () => {
      off()
      clearTimeout(first)
      clearInterval(again)
    }
  }, [bridge])

  useEffect(() => {
    if (!updated) return
    const t = setTimeout(() => setUpdated(null), 10_000)
    return () => clearTimeout(t)
  }, [updated])

  const now = async () => {
    if (!bridge) return
    setBusy(true)
    setError(null)
    setProgress(null)
    const r = await bridge.apply().catch((e: unknown) => ({ ok: false as const, error: String(e) }))
    // On success Lumen quits and restarts by itself; only a failure comes back here.
    if (!r.ok) {
      setError(r.error)
      setBusy(false)
      setProgress(null)
    }
  }

  const card = 'glass fixed right-4 bottom-4 z-[50] w-[min(340px,calc(100vw-2rem))] rounded-card border border-line bg-elevated/95 p-4 shadow-2xl animate-in'

  if (updated) {
    return (
      <div role="status" className={`${card} flex items-start gap-3`}>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Lumen auf {updated} aktualisiert</div>
          <p className="mt-0.5 text-sm text-muted">Alle deine Einstellungen sind geblieben.</p>
        </div>
        <button onClick={() => setUpdated(null)} aria-label="Schließen" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2">
          <X size={16} />
        </button>
      </div>
    )
  }
  if (!info || later === info.version) return null

  const pct = progress?.phase === 'download' && progress.total ? Math.min(100, Math.round(((progress.received ?? 0) / progress.total) * 100)) : null
  return (
    <aside role="dialog" aria-label="Lumen-Update" className={card}>
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
          <Download size={18} />
        </span>
        <div className="min-w-0">
          <div className="font-semibold">Für Lumen ist ein Update verfügbar</div>
          <div className="text-sm text-muted">Version {info.version}</div>
        </div>
      </div>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
        {(info.summary.length ? info.summary : ['Fehlerbehebungen und Verbesserungen']).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {busy && (
        <p className="mt-3 text-sm text-muted">
          {progress?.phase === 'install'
            ? 'Wird eingespielt, danach startet Lumen neu …'
            : `Wird geladen${pct === null ? '' : ` … ${pct} % (${formatSize(progress?.received ?? 0)})`}`}
        </p>
      )}
      {inVoice && !busy && <p className="mt-3 text-sm text-muted">Beende erst den Anruf, dann kann Lumen neu starten.</p>}
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button disabled={busy} onClick={() => setLater(info.version)} className="flex-1 rounded-lg bg-surface-2 py-2 text-sm font-medium text-muted hover:text-fg disabled:opacity-40">
          Später
        </button>
        <button
          disabled={busy || inVoice}
          onClick={() => void now()}
          className="flex-1 rounded-lg bg-accent py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-40"
        >
          Jetzt
        </button>
      </div>
    </aside>
  )
}
