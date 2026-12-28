// Settings → Darstellung → Bereichs-Effekte: a profile effect per app area (lib/areaFx.ts).

import { AREAS, setAreaFx, useAreaFx } from '../lib/areaFx'
import { EFFECTS } from '../lib/cosmetics'

/** Effects by picker section, as in the profile picker. */
const groups = () => {
  const out = new Map<string, typeof EFFECTS>()
  for (const e of EFFECTS) out.set(e.group ?? 'Klassiker', [...(out.get(e.group ?? 'Klassiker') ?? []), e])
  return [...out]
}

export function AreaFxPicker() {
  const chosen = useAreaFx()
  return (
    <div className="space-y-2">
      <p className="mb-2 text-xs text-muted">
        Jeder Profil-Effekt kann auch hinter einem Teil der App laufen, auch die Shader und Simulationen. Nur auf diesem Gerät. Bei „Bewegung aus“ und im Sparmodus
        bleiben sie aus.
      </p>
      {AREAS.map((a) => {
        const c = chosen[a.id]
        return (
          <div key={a.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-surface-2/50 px-3 py-2">
            <span className="w-40 shrink-0 text-sm font-medium">{a.label}</span>
            <select
              value={c?.fx ?? ''}
              onChange={(e) => setAreaFx(a.id, e.target.value ? { fx: e.target.value, strength: c?.strength ?? 60 } : null)}
              className="min-w-0 flex-1 rounded-md border border-line bg-app/60 px-2 py-1.5 text-sm outline-none focus:border-accent"
              aria-label={`Effekt für ${a.label}`}
            >
              <option value="">Kein Effekt</option>
              {groups().map(([g, list]) => (
                <optgroup key={g} label={g}>
                  {list.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.icon} {e.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {c && (
              <label className="flex items-center gap-2 text-xs text-muted">
                Stärke
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={5}
                  value={c.strength}
                  onChange={(e) => setAreaFx(a.id, { ...c, strength: Number(e.target.value) })}
                  className="w-28 accent-[var(--lm-accent)]"
                />
                <span className="w-8 tabular-nums">{c.strength}%</span>
              </label>
            )}
          </div>
        )
      })}
    </div>
  )
}
