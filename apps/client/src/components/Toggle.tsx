// On/off switch and the settings row around it (shared by the settings pages).

import { Check, X } from 'lucide-react'
import type { ReactNode } from 'react'

export function Toggle({ on, onChange, disabled }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-40 ${on ? 'bg-success' : 'bg-faint/60'}`}
    >
      <span className={`absolute top-0.5 grid h-5 w-5 place-items-center rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`}>
        {on ? <Check size={12} className="text-success" /> : <X size={12} className="text-faint" />}
      </span>
    </button>
  )
}

export function ToggleRow({ title, desc, on, onChange, disabled, children }: { title: string; desc: ReactNode; on: boolean; onChange: (v: boolean) => void; disabled?: boolean; children?: ReactNode }) {
  return (
    <div className="border-b border-line py-4">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <div className="font-medium">{title}</div>
          <div className="text-sm text-muted">{desc}</div>
        </div>
        <Toggle on={on} onChange={onChange} disabled={disabled} />
      </div>
      {children}
    </div>
  )
}
