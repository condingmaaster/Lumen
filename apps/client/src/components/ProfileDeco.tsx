// Settings → Profil → Profil-Deko: pickers for every profile cosmetic (lib/cosmetics.ts). All free.

import { Ban, Check, Palette, Search } from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { DECORATIONS, EFFECTS, FONTS, FRAMES, MAX_PRONOUNS, NAMEPLATES, NAME_EFFECTS, NAME_TEXT_FX, TWO_COLOR_EFFECTS, joinNameEffect, nameColorFx, nameStyleProps, nameTextFx } from '../lib/cosmetics'
import type { Cosmetics } from '../lib/cosmetics'
import { fxById } from '../lib/textfx'
import { Avatar } from './Avatar'
import { ProfileEffect } from './ProfileEffect'
import { TextFxRun } from './TextFx'
import './cosmetics.css'

/** Ready-made two-color profile themes; any colors can be picked as well. */
const THEME_PRESETS: { label: string; colors: [string, string] }[] = [
  { label: 'Nebula', colors: ['#6d28d9', '#db2777'] },
  { label: 'Ozean', colors: ['#0e7490', '#1e3a8a'] },
  { label: 'Creeper', colors: ['#15803d', '#14532d'] },
  { label: 'Lava', colors: ['#c2410c', '#7f1d1d'] },
  { label: 'Ender', colors: ['#3b0764', '#0f766e'] },
  { label: 'Gold', colors: ['#a16207', '#422006'] },
  { label: 'Eis', colors: ['#7dd3fc', '#6366f1'] },
  { label: 'Kirschblüte', colors: ['#f9a8d4', '#a855f7'] },
]

const look = (on: boolean) =>
  `rounded-lg border-2 transition-colors hover:bg-surface-2 hover:text-fg ${on ? 'border-accent bg-accent-soft text-fg' : 'border-transparent bg-surface-2/50 text-muted'}`
const tile = (on: boolean) => `cz-hover relative flex flex-col items-center gap-1.5 p-2 text-[11px] ${look(on)}`
const plate = (on: boolean) => `cz-hover flex items-center gap-2 px-3 py-3 text-left text-sm ${look(on)}`

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <h4 className="mb-1 text-[11px] font-bold tracking-wider text-faint uppercase">{title}</h4>
      {hint && <p className="mb-2 text-xs text-faint">{hint}</p>}
      {children}
    </div>
  )
}

function NoneTile({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className={tile(on)} title="Keine">
      <span className="grid h-12 w-12 place-items-center text-faint">
        <Ban size={22} />
      </span>
      Keine
    </button>
  )
}

function ColorInput({ value, onChange, label }: { value: string | null; onChange: (c: string) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-lg bg-surface-2/60 px-2 py-1.5 text-xs text-muted hover:text-fg" title={label}>
      <span className="relative grid h-7 w-7 place-items-center overflow-hidden rounded-md border border-line" style={{ background: value ?? 'transparent' }}>
        {!value && <Palette size={14} />}
        <input type="color" value={value ?? '#8b5cf6'} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
      </span>
      {label}
      {value && <span className="font-mono">{value}</span>}
    </label>
  )
}

/** Profile effects by picker section, in list order; the original ten are "Klassiker". */
function effectGroups() {
  const out = new Map<string, typeof EFFECTS>()
  for (const e of EFFECTS) {
    const g = e.group ?? 'Klassiker'
    out.set(g, [...(out.get(g) ?? []), e])
  }
  return [...out]
}

/** Fold umlauts and case, so "gluh" finds "Glühwürmchen". */
const fold = (s: string) => s.toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')

/** Hundreds of effects: a search plus one section at a time (the current effect's section first). */
function EffectPicker({ value, onPick }: { value: string | null; onPick: (id: string | null) => void }) {
  const groups = effectGroups()
  const current = groups.find(([, list]) => list.some((e) => e.id === value))?.[0]
  const [group, setGroup] = useState(current ?? groups[0][0])
  const [query, setQuery] = useState('')
  const q = fold(query.trim())
  const list = q ? EFFECTS.filter((e) => fold(`${e.label} ${e.id} ${e.group ?? 'Klassiker'}`).includes(q)) : (groups.find(([g]) => g === group)?.[1] ?? [])
  const chip = (on: boolean) => `rounded-full border px-2.5 py-1 text-xs transition-colors ${on ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted hover:text-fg'}`
  const picked = EFFECTS.find((e) => e.id === value)
  return (
    <div className="space-y-2.5">
      {/* Stays in view while scrolling through hundreds of tiles; a new pick replays the intro. */}
      <div className="sticky top-0 z-10 bg-elevated pb-1">
        <div className="pf-card relative h-36 overflow-hidden rounded-card border border-line bg-surface-2/60">
          {value && <ProfileEffect id={value} />}
          <div className="absolute inset-x-0 top-0 h-12 bg-gradient-to-r from-accent/30 to-accent/5" />
          <div className="absolute top-7 left-4 flex items-end gap-2.5">
            <div className="h-14 w-14 rounded-full border-4 border-elevated bg-surface-2" />
            <div className="mb-1 space-y-1.5">
              <div className="h-2.5 w-24 rounded-full bg-fg/30" />
              <div className="h-2 w-16 rounded-full bg-fg/15" />
            </div>
          </div>
          <div className="absolute top-2 right-2 z-[5] rounded-full bg-black/45 px-2.5 py-1 text-xs text-white">{picked ? `${picked.icon} ${picked.label}` : 'Kein Effekt – tipp unten einen an.'}</div>
        </div>
      </div>
      <label className="flex items-center gap-2 rounded-md border border-line bg-app/60 px-2.5 py-1.5 focus-within:border-accent">
        <Search size={15} className="shrink-0 text-muted" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`${EFFECTS.length} Effekte durchsuchen …`} className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
      </label>
      {!q && (
        <div className="flex flex-wrap gap-1.5">
          {groups.map(([g, l]) => (
            <button key={g} type="button" onClick={() => setGroup(g)} className={chip(g === group)}>
              {g} <span className="opacity-60">{l.length}</span>
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2">
        <NoneTile on={!value} onClick={() => onPick(null)} />
        {list.map((e) => (
          <button key={e.id} onClick={() => onPick(e.id)} className={tile(value === e.id)}>
            <span className="grid h-12 w-12 place-items-center text-2xl">{e.icon}</span>
            {e.label}
          </button>
        ))}
      </div>
      {q && !list.length && <p className="text-xs text-muted">Kein Effekt gefunden.</p>}
    </div>
  )
}

/** Picker grids for all cosmetics; `name` is the preview name for the name-style chips. */
export function ProfileDecoPickers({ value, onChange, name }: { value: Cosmetics; onChange: (patch: Partial<Cosmetics>) => void; name: string }) {
  // Color style and text effect are picked independently and combine ("gradient+fx-welle").
  const style = nameColorFx(value.name_effect)
  const textFx = nameTextFx(value.name_effect)
  const c1 = value.name_color ?? '#a78bfa'
  const c2 = value.name_color2 ?? '#f472b6'
  return (
    <div className="space-y-6">
      <Group title="Pronomen">
        <div className="relative">
          <input
            value={value.pronouns ?? ''}
            maxLength={MAX_PRONOUNS}
            onChange={(e) => onChange({ pronouns: e.target.value || null })}
            placeholder="z. B. sie/ihr, er/ihm, they/them"
            className="w-full rounded-lg border border-line bg-app/50 px-3 py-2 pr-12 text-[15px] outline-none transition-colors placeholder:text-faint focus:border-accent"
          />
          <span className="absolute top-1/2 right-3 -translate-y-1/2 text-xs text-faint tabular-nums">{MAX_PRONOUNS - (value.pronouns?.length ?? 0)}</span>
        </div>
      </Group>

      <Group title="Avatar-Deko" hint="Ein animierter Rahmen um deinen Avatar, der überall läuft – auch in Listen und im Chat.">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2">
          <NoneTile on={!value.avatar_decoration} onClick={() => onChange({ avatar_decoration: null })} />
          {DECORATIONS.map((d) => (
            <button key={d.id} onClick={() => onChange({ avatar_decoration: d.id })} className={tile(value.avatar_decoration === d.id)}>
              <span className="grid h-12 w-12 place-items-center">
                <Avatar name={name} size={40} decoration={d.id} />
              </span>
              {d.label}
            </button>
          ))}
        </div>
      </Group>

      <Group title="Profil-Effekt" hint="Spielt beim Öffnen deines Profils und läuft dann ruhig weiter.">
        <EffectPicker value={value.profile_effect ?? null} onPick={(id) => onChange({ profile_effect: id })} />
      </Group>

      <Group title="Namensschild" hint="Hintergrund hinter deinem Namen in der Mitglieder- und DM-Liste.">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
          <button onClick={() => onChange({ nameplate: null })} className={`${plate(!value.nameplate)} justify-center`}>
            <Ban size={16} /> Keins
          </button>
          {NAMEPLATES.map((p) => (
            <button key={p.id} onClick={() => onChange({ nameplate: p.id })} className={`${plate(value.nameplate === p.id)} cz-plated`}>
              <span className="cz-plate" data-plate={p.id} />
              <span className="font-semibold text-fg">{p.label}</span>
            </button>
          ))}
        </div>
      </Group>

      <Group title="Profilrahmen" hint="Ein Rahmen um deine ganze Profilkarte.">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2">
          <NoneTile on={!value.profile_frame} onClick={() => onChange({ profile_frame: null })} />
          {FRAMES.map((f) => (
            <button key={f.id} onClick={() => onChange({ profile_frame: f.id })} className={tile(value.profile_frame === f.id)}>
              <span className="relative h-12 w-10 rounded-lg bg-elevated">
                <span className="cz-frame" data-frame={f.id} />
              </span>
              {f.label}
            </button>
          ))}
        </div>
      </Group>

      <Group title="Namensstil" hint="Schrift, Effekt und Farben deines Anzeigenamens in Nachrichten, Mitgliederliste und Profil.">
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            <Chip on={!value.name_font} onClick={() => onChange({ name_font: null })}>
              Standard
            </Chip>
            {FONTS.map((f) => (
              <Chip key={f.id} on={value.name_font === f.id} onClick={() => onChange({ name_font: f.id })}>
                <span className="cz-name" {...nameStyleProps({ name_font: f.id })}>
                  {f.label}
                </span>
              </Chip>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Chip on={!style} onClick={() => onChange({ name_effect: joinNameEffect(null, textFx) })}>
              Ohne
            </Chip>
            {NAME_EFFECTS.map((e) => (
              <Chip key={e.id} on={style === e.id} onClick={() => onChange({ name_effect: joinNameEffect(e.id, textFx), name_color: c1, name_color2: c2 })}>
                <span className="cz-name font-semibold" data-anim="loop" {...nameStyleProps({ name_effect: e.id, name_color: c1, name_color2: c2 })}>
                  {e.label}
                </span>
              </Chip>
            ))}
          </div>
          <p className="text-xs text-muted">Dazu ein Texteffekt – lässt sich mit jedem Stil oben kombinieren:</p>
          <div className="flex flex-wrap gap-1.5">
            <Chip on={!textFx} onClick={() => onChange({ name_effect: joinNameEffect(style, null) })}>
              Ohne
            </Chip>
            {NAME_TEXT_FX.map((id) => {
              const fx = fxById(id)
              const combined = joinNameEffect(style, id)
              return (
                fx && (
                  <Chip key={id} on={textFx === id} onClick={() => onChange({ name_effect: combined })}>
                    <span className="cz-name font-semibold" data-anim="loop" {...nameStyleProps({ name_effect: combined, name_color: c1, name_color2: c2 })}>
                      <TextFxRun fx={fx} text={fx.name}>
                        {fx.name}
                      </TextFxRun>
                    </span>
                  </Chip>
                )
              )
            })}
          </div>
          {style && (
            <div className="flex flex-wrap gap-2">
              <ColorInput label="Farbe 1" value={value.name_color} onChange={(c) => onChange({ name_color: c })} />
              {(TWO_COLOR_EFFECTS.has(style) || style === 'pop') && (
                <ColorInput label={style === 'pop' ? 'Schatten' : 'Farbe 2'} value={value.name_color2} onChange={(c) => onChange({ name_color2: c })} />
              )}
            </div>
          )}
          {style && textFx && (
            <div className="rounded-lg bg-surface-2/50 px-3 py-2 text-lg">
              <span className="cz-name font-semibold" data-anim="loop" {...nameStyleProps({ ...value, name_color: c1, name_color2: c2 })}>
                <TextFxRun fx={fxById(textFx)!} text={name}>
                  {name}
                </TextFxRun>
              </span>
            </div>
          )}
        </div>
      </Group>

      <Group title="Profil-Theme" hint="Zwei Farben färben deine ganze Profilkarte als Verlauf.">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => onChange({ theme_primary: null, theme_secondary: null })}
            className={`grid h-9 place-items-center rounded-lg border-2 bg-surface-2 px-2.5 text-xs text-muted ${!value.theme_primary ? 'border-fg' : 'border-transparent'}`}
          >
            Kein Theme
          </button>
          {THEME_PRESETS.map((t) => {
            const on = value.theme_primary === t.colors[0] && value.theme_secondary === t.colors[1]
            return (
              <button
                key={t.label}
                title={t.label}
                onClick={() => onChange({ theme_primary: t.colors[0], theme_secondary: t.colors[1] })}
                className={`grid h-9 w-9 place-items-center rounded-lg border-2 transition-transform hover:scale-105 ${on ? 'border-fg' : 'border-transparent'}`}
                style={{ background: `linear-gradient(160deg, ${t.colors[0]}, ${t.colors[1]})` }}
              >
                {on && <Check size={16} className="text-white" />}
              </button>
            )
          })}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <ColorInput label="Oben" value={value.theme_primary} onChange={(c) => onChange({ theme_primary: c, theme_secondary: value.theme_secondary ?? c })} />
          <ColorInput label="Unten" value={value.theme_secondary} onChange={(c) => onChange({ theme_secondary: c, theme_primary: value.theme_primary ?? c })} />
        </div>
      </Group>
    </div>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} className={`px-2.5 py-1 text-sm ${look(on)}`}>
      {children}
    </button>
  )
}
