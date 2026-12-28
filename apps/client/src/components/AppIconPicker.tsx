import { Check } from 'lucide-react'
import { APP_ICONS, canSetWindowIcon, iconDataUrl, setAppIcon, useAppIcon } from '../lib/appIcon'

/** App icon choice (local to this device): favicon, and the window icon in the desktop app. */
export function AppIconPicker() {
  const current = useAppIcon((s) => s.id)
  return (
    <>
      <div className="grid grid-cols-4 gap-3 sm:grid-cols-8">
        {APP_ICONS.map((icon) => (
          <button
            key={icon.id}
            type="button"
            onClick={() => setAppIcon(icon.id)}
            aria-pressed={current === icon.id}
            title={icon.name}
            className={`relative flex flex-col items-center gap-1.5 rounded-card border p-2 transition-all hover:-translate-y-0.5 ${current === icon.id ? 'border-accent ring-2 ring-accent/40' : 'border-line'}`}
          >
            <img src={iconDataUrl(icon)} alt="" className="h-12 w-12" draggable={false} />
            <span className="w-full truncate text-center text-[11px] text-muted">{icon.name}</span>
            {current === icon.id && (
              <span className="absolute top-1 right-1 grid h-4 w-4 place-items-center rounded-full bg-accent text-on-accent">
                <Check size={10} />
              </span>
            )}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-faint">
        {canSetWindowIcon() ? 'Ändert das Fenster- und Taskleisten-Symbol sowie das Tab-Symbol.' : 'Ändert das Symbol im Browser-Tab (nur auf diesem Gerät).'}
      </p>
    </>
  )
}
