// App colour themes (like Nitro's colour themes): a gradient laid over the whole app background, on top of the
// chosen design. Either one of the presets or an own gradient of 2–5 colours. Local to this device.

import { create } from 'zustand'
import { load, save } from './storage'

export interface ColorPreset {
  id: string
  name: string
  colors: string[]
  angle: number
}

export const COLOR_PRESETS: ColorPreset[] = [
  { id: 'aurora', name: 'Polarlicht', colors: ['#0f766e', '#22d3ee', '#a78bfa'], angle: 160 },
  { id: 'sunset', name: 'Sonnenuntergang', colors: ['#f97316', '#db2777', '#6d28d9'], angle: 150 },
  { id: 'lavender', name: 'Lavendel-Nebel', colors: ['#c4b5fd', '#818cf8'], angle: 135 },
  { id: 'ocean', name: 'Ozean', colors: ['#0ea5e9', '#1e3a8a'], angle: 180 },
  { id: 'deep-sea', name: 'Tiefsee', colors: ['#164e63', '#0f172a', '#155e75'], angle: 200 },
  { id: 'nether', name: 'Nether-Glut', colors: ['#7f1d1d', '#ea580c', '#facc15'], angle: 170 },
  { id: 'end', name: 'End-Leere', colors: ['#1e1b4b', '#a21caf', '#fef9c3'], angle: 145 },
  { id: 'creeper', name: 'Creeper', colors: ['#14532d', '#4ade80'], angle: 135 },
  { id: 'mint', name: 'Minz-Apfel', colors: ['#34d399', '#a3e635'], angle: 120 },
  { id: 'cherry', name: 'Kirschblüte', colors: ['#fbcfe8', '#f472b6', '#be185d'], angle: 160 },
  { id: 'campfire', name: 'Lagerfeuer', colors: ['#78350f', '#f59e0b'], angle: 190 },
  { id: 'sandstone', name: 'Sandstein', colors: ['#d6b98c', '#a16207'], angle: 135 },
  { id: 'starry', name: 'Sternennacht', colors: ['#0b1026', '#312e81', '#eab308'], angle: 170 },
  { id: 'lemonade', name: 'Erdbeer-Limo', colors: ['#fb7185', '#fde047'], angle: 125 },
  { id: 'candy', name: 'Bonbon', colors: ['#f0abfc', '#67e8f9', '#fde68a'], angle: 140 },
  { id: 'chroma', name: 'Chroma', colors: ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7'], angle: 135 },
]

export const MAX_CUSTOM = 5
const HEX = /^#[0-9a-f]{6}$/i

interface ColorThemeState {
  /** A preset id, "custom", or null for no colour theme. */
  id: string | null
  custom: string[]
  angle: number
}

const validColors = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length >= 2 && v.length <= MAX_CUSTOM && v.every((c) => typeof c === 'string' && HEX.test(c)) ? v : null

const read = (): ColorThemeState => ({
  id: ((v) => (typeof v === 'string' ? v : null))(load<unknown>('lumen.colorTheme', null)),
  custom: validColors(load<unknown>('lumen.colorTheme.custom', null)) ?? ['#8b5cf6', '#22d3ee'],
  angle: Math.min(360, Math.max(0, Number(load<unknown>('lumen.colorTheme.angle', 135)) || 0)),
})

export const useColorTheme = create<ColorThemeState>(read)

// Changed in another tab: this one follows instead of writing its old colours back.
if (typeof window !== 'undefined')
  addEventListener('storage', (e) => {
    if (e.key === null || e.key.startsWith('lumen.colorTheme')) useColorTheme.setState(read())
  })

export const setColorTheme = (id: string | null) => useColorTheme.setState({ id })
export const setCustomColors = (custom: string[]) => useColorTheme.setState({ id: 'custom', custom: custom.slice(0, MAX_CUSTOM) })
export const setCustomAngle = (angle: number) => useColorTheme.setState({ id: 'custom', angle })

/** The gradient a state stands for, or null when no colour theme is on. */
export function colorGradient(s: Pick<ColorThemeState, 'id' | 'custom' | 'angle'>, strength = 100): string | null {
  const preset = COLOR_PRESETS.find((p) => p.id === s.id)
  const colors = preset ? preset.colors : s.id === 'custom' ? s.custom : null
  if (!colors) return null
  const angle = preset ? preset.angle : s.angle
  const stops = colors.map((c) => (strength >= 100 ? c : `color-mix(in srgb, ${c} ${strength}%, transparent)`))
  return `linear-gradient(${angle}deg, ${stops.join(', ')})`
}

// The inline value on <html> wins over every theme's own --lm-bg-art. Kept translucent so text stays readable,
// lighter in light mode; glass designs let it shine through their panels.
function apply(s: ColorThemeState) {
  const root = document.documentElement
  const dark = root.dataset.mode !== 'light'
  const g = colorGradient(s, dark ? 42 : 30)
  if (g) {
    root.dataset.colorTheme = 'on'
    root.style.setProperty('--lm-bg-art', g)
  } else {
    delete root.dataset.colorTheme
    root.style.removeProperty('--lm-bg-art')
  }
}
apply(useColorTheme.getState())
useColorTheme.subscribe((s) => {
  apply(s)
  save('lumen.colorTheme', s.id)
  save('lumen.colorTheme.custom', s.custom)
  save('lumen.colorTheme.angle', s.angle)
})
// Light/dark can change after start (system switch, settings): follow it.
new MutationObserver(() => apply(useColorTheme.getState())).observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode'] })
