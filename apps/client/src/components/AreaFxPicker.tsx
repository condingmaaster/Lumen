// Settings → Darstellung → Bereichs-Effekte: a profile effect per app area (lib/areaFx.ts).

import { useState } from 'react'
import type { ReactNode } from 'react'
import { APP, AREAS, DEFAULT_SPARE, SPARES, setAreaFx, useAreaFx } from '../lib/areaFx'
import type { AreaChoice } from '../lib/areaFx'
import { EFFECTS } from '../lib/cosmetics'
import { ProfileEffect } from './ProfileEffect'

/** Effects by picker section, as in the profile picker. */
const groups = () => {
  const out = new Map<string, typeof EFFECTS>()
  for (const e of EFFECTS) out.set(e.group ?? 'Klassiker', [...(out.get(e.group ?? 'Klassiker') ?? []), e])
  return [...out]
}

/**
 * A miniature of the app with the effect of the area being set (`active`) live in its place, since the
 * settings cover the real app. The whole-app effect lies over everything; spared spots cover it.
 */
function Preview({ active, chosen }: { active: string | null; chosen: Record<string, AreaChoice> }) {
  const c = active ? chosen[active] : undefined
  const spare = active === APP ? (c?.spare ?? DEFAULT_SPARE) : []
  const layer = (z: string) => c && <div className={`pointer-events-none absolute inset-0 ${z}`} style={{ opacity: c.strength / 100 }}><ProfileEffect id={c.fx} ambient /></div>
  /** One mock region: its own effect behind the mock content; over the whole-app effect when spared. */
  const region = (area: string, spareId: string | null, cls: string, body: ReactNode) => {
    const spared = !!spareId && spare.includes(spareId)
    return (
      <div className={`relative overflow-hidden ${cls} ${spared ? 'z-[6] bg-elevated' : ''}`}>
        {active === area && layer('z-0')}
        <div className="relative z-[1] h-full">{body}</div>
      </div>
    )
  }
  const bars = (n: number, w = ['w-3/4', 'w-1/2', 'w-2/3']) => (
    <div className="space-y-1.5 p-2">
      {Array.from({ length: n }, (_, i) => <div key={i} className={`h-1.5 rounded-full bg-fg/15 ${w[i % w.length]}`} />)}
    </div>
  )
  return (
    <div className="sticky top-0 z-10 mb-3 bg-elevated pb-2">
      <div className="relative flex h-44 overflow-hidden rounded-lg border border-line bg-app text-[10px]">
        {region('rail', null, 'w-9 shrink-0 border-r border-line bg-black/20', <div className="space-y-1.5 p-1.5">{[0, 1, 2, 3].map((i) => <div key={i} className="mx-auto h-6 w-6 rounded-xl bg-fg/15" />)}</div>)}
        <div className="flex w-28 shrink-0 flex-col border-r border-line">
          {region('sidebar', 'sidebar', 'min-h-0 flex-1 bg-black/10', bars(7))}
          {region('self', 'self', 'h-8 shrink-0 border-t border-line bg-black/20', <div className="flex h-full items-center gap-1.5 px-2"><div className="h-4 w-4 rounded-full bg-fg/25" /><div className="h-1.5 w-12 rounded-full bg-fg/20" /></div>)}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          {region('head', 'head', 'h-7 shrink-0 border-b border-line', <div className="flex h-full items-center px-2"><div className="h-1.5 w-20 rounded-full bg-fg/25" /></div>)}
          {region('chat', 'messages', 'min-h-0 flex-1', bars(6, ['w-2/3', 'w-5/6', 'w-1/2']))}
          {region('chat', 'composer', 'm-1.5 h-7 shrink-0 rounded-md border border-line bg-black/20', null)}
        </div>
        {region('members', 'members', 'hidden w-24 shrink-0 border-l border-line bg-black/10 sm:block', bars(6))}
        {active === APP && layer('z-[5]')}
      </div>
      <p className="mt-1.5 text-xs text-muted">
        {c ? <>Vorschau: <span className="text-fg">{EFFECTS.find((e) => e.id === c.fx)?.label ?? c.fx}</span> – {active === APP ? 'ganze App' : AREAS.find((a) => a.id === active)?.label}</> : 'Wähl unten einen Effekt, dann siehst du ihn hier.'}
      </p>
    </div>
  )
}

function Row({ id, label, c, onTouch }: { id: string; label: string; c: AreaChoice | undefined; onTouch: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3" onFocusCapture={onTouch} onPointerDownCapture={onTouch}>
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
  const [touched, setTouched] = useState<string | null>(null)
  // The row last touched; else the first area that has an effect.
  const active = touched && chosen[touched] ? touched : ([APP, ...AREAS.map((a) => a.id)].find((id) => chosen[id]) ?? null)
  return (
    <div className="space-y-2">
      <p className="mb-2 text-xs text-muted">
        Jeder Profil-Effekt kann über der ganzen App oder hinter einem Teil davon laufen, auch die Shader und Simulationen. Nur auf diesem Gerät. Bei „Bewegung aus“ und im Sparmodus
        bleiben sie aus.
      </p>
      <Preview active={active} chosen={chosen} />
      <div className="rounded-lg bg-surface-2/50 px-3 py-2">
        <Row id={APP} label="Ganze App" c={app} onTouch={() => setTouched(APP)} />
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
          <Row id={a.id} label={a.label} c={chosen[a.id]} onTouch={() => setTouched(a.id)} />
        </div>
      ))}
    </div>
  )
}
