// Settings → Darstellung → Bereichs-Effekte: a profile effect per app area (lib/areaFx.ts).

import { APP, AREAS, DEFAULT_SPARE, SPARES, setAreaFx, useAreaFx } from '../lib/areaFx'
import type { AreaChoice } from '../lib/areaFx'
import { EFFECTS } from '../lib/cosmetics'

/** Effects by picker section, as in the profile picker. */
const groups = () => {
  const out = new Map<string, typeof EFFECTS>()
  for (const e of EFFECTS) out.set(e.group ?? 'Klassiker', [...(out.get(e.group ?? 'Klassiker') ?? []), e])
  return [...out]
}

function Row({ id, label, c }: { id: string; label: string; c: AreaChoice | undefined }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="w-40 shrink-0 text-sm font-medium">{label}</span>
      <select
        value={c?.fx ?? ''}
        onChange={(e) => setAreaFx(id, e.target.value ? { ...c, fx: e.target.value, strength: c?.strength ?? 60 } : null)}
        className="min-w-0 flex-1 rounded-md border border-line bg-app/60 px-2 py-1.5 text-sm outline-none focus:border-accent"
        aria-label={`Effekt für ${label}`}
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
            onChange={(e) => setAreaFx(id, { ...c, strength: Number(e.target.value) })}
            className="w-28 accent-[var(--lm-accent)]"
          />
          <span className="w-8 tabular-nums">{c.strength}%</span>
        </label>
      )}
    </div>
  )
}

export function AreaFxPicker() {
  const chosen = useAreaFx()
  const app = chosen[APP]
  const spare = app?.spare ?? DEFAULT_SPARE
  return (
    <div className="space-y-2">
      <p className="mb-2 text-xs text-muted">
        Jeder Profil-Effekt kann über der ganzen App oder hinter einem Teil davon laufen, auch die Shader und Simulationen. Nur auf diesem Gerät. Bei „Bewegung aus“ und im Sparmodus
        bleiben sie aus.
      </p>
      <div className="rounded-lg bg-surface-2/50 px-3 py-2">
        <Row id={APP} label="Ganze App" c={app} />
        {app && (
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            <span className="text-muted">Frei lassen:</span>
            {SPARES.map((s) => {
              const on = spare.includes(s.id)
              return (
                <label key={s.id} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => setAreaFx(APP, { ...app, spare: on ? spare.filter((x) => x !== s.id) : [...spare, s.id] })}
                    className="accent-[var(--lm-accent)]"
                  />
                  {s.label}
                </label>
              )
            })}
          </div>
        )}
      </div>
      {AREAS.map((a) => (
        <div key={a.id} className="rounded-lg bg-surface-2/50 px-3 py-2">
          <Row id={a.id} label={a.label} c={chosen[a.id]} />
        </div>
      ))}
    </div>
  )
}
