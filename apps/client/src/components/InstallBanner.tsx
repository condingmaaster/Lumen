import { Share, Smartphone, X } from 'lucide-react'
import { useState } from 'react'
import { promptInstall, useInstallOffer } from '../lib/mobile'
import { load, save } from '../lib/storage'

const KEY = 'lumen.installDismissed'
const SNOOZE = 14 * 24 * 3600 * 1000

/** Phone browser (not yet on the home screen): offer installing Lumen as an app. */
export function InstallBanner() {
  const offer = useInstallOffer()
  const [hidden, setHidden] = useState(() => Date.now() - load<number>(KEY, 0) < SNOOZE)
  if (!offer || hidden) return null
  const dismiss = () => {
    save(KEY, Date.now())
    setHidden(true)
  }
  return (
    <div
      role="dialog"
      aria-label="Lumen als App installieren"
      className="glass fixed inset-x-3 z-[50] rounded-card border border-line bg-elevated/95 p-3.5 shadow-2xl animate-in"
      style={{ bottom: 'calc(env(safe-area-inset-bottom) + 12px)' }}
    >
      <div className="flex items-start gap-3">
        <img src={`${import.meta.env.BASE_URL}icon-192.png`} alt="" className="h-11 w-11 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Lumen als App installieren</div>
          {offer === 'prompt' ? (
            <p className="mt-0.5 text-sm text-muted">Vollbild, eigenes Symbol und schneller Start – ohne App Store.</p>
          ) : (
            <p className="mt-0.5 text-sm text-muted">
              Tippe unten auf <Share size={14} className="inline -translate-y-0.5" /> <b className="text-fg">Teilen</b> und dann auf{' '}
              <b className="text-fg">Zum Home-Bildschirm</b>.
            </p>
          )}
        </div>
        <button type="button" onClick={dismiss} aria-label="Schließen" className="-mt-1 -mr-1 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted active:bg-surface-2">
          <X size={18} />
        </button>
      </div>
      {offer === 'prompt' && (
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={dismiss} className="flex-1 rounded-lg bg-surface-2 py-2 text-sm font-medium text-muted">
            Später
          </button>
          <button
            type="button"
            onClick={() => void promptInstall()}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent py-2 text-sm font-semibold text-on-accent"
          >
            <Smartphone size={16} /> Installieren
          </button>
        </div>
      )}
    </div>
  )
}
