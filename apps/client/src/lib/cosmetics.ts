// Profile cosmetics ("Nitro free": every extra is free for everyone). The ids mirror the allow-lists in
// crates/protocol/src/lib.rs (AVATAR_DECORATIONS, PROFILE_EFFECTS, NAMEPLATES, PROFILE_FRAMES,
// NAME_FONTS, NAME_EFFECTS) – keep both in sync. All designs are Lumen's own (CSS, SVG and canvas).

import type { CSSProperties } from 'react'
import { MORE_FX_META } from '../components/profileFx/meta'
import type { PublicUser } from './protocol'
import { useStore } from './store'

export interface Choice {
  id: string
  label: string
}

export const DECORATIONS: Choice[] = [
  { id: 'nebula', label: 'Nebula-Ring' },
  { id: 'goldkrone', label: 'Goldkrone' },
  { id: 'flammen', label: 'Flammen' },
  { id: 'frost', label: 'Frost' },
  { id: 'kirschblueten', label: 'Kirschblüten' },
  { id: 'pixelherzen', label: 'Pixel-Herzen' },
  { id: 'creeper', label: 'Creeper-Grün' },
  { id: 'enderaugen', label: 'Enderaugen' },
  { id: 'sternenstaub', label: 'Sternenstaub' },
  { id: 'neonpuls', label: 'Neon-Puls' },
  { id: 'diamant', label: 'Diamant' },
  { id: 'regenbogen', label: 'Regenbogen' },
]

export const EFFECTS: (Choice & { icon: string; group?: string })[] = [
  { id: 'schneefall', label: 'Schneefall', icon: '❄️' },
  { id: 'gluehwuermchen', label: 'Glühwürmchen', icon: '✨' },
  { id: 'sternschnuppen', label: 'Sternschnuppen', icon: '🌠' },
  { id: 'bluetenregen', label: 'Blütenregen', icon: '🌸' },
  { id: 'pixelkonfetti', label: 'Pixel-Konfetti', icon: '🎉' },
  { id: 'polarlicht', label: 'Polarlicht', icon: '🌌' },
  { id: 'funkenregen', label: 'Funkenregen', icon: '🔥' },
  { id: 'blasen', label: 'Blasen', icon: '🫧' },
  { id: 'herbstlaub', label: 'Herbstlaub', icon: '🍂' },
  { id: 'matrixregen', label: 'Verzauberungs-Regen', icon: '📗' },
  ...MORE_FX_META,
]

export const NAMEPLATES: Choice[] = [
  { id: 'nebula', label: 'Nebula' },
  { id: 'sonnenuntergang', label: 'Sonnenuntergang' },
  { id: 'ozean', label: 'Ozean' },
  { id: 'lava', label: 'Lava' },
  { id: 'smaragd', label: 'Smaragd' },
  { id: 'ender', label: 'Ender' },
  { id: 'gold', label: 'Gold' },
  { id: 'polarlicht', label: 'Polarlicht' },
]

export const FRAMES: Choice[] = [
  { id: 'goldranke', label: 'Gold-Ranke' },
  { id: 'pixelrahmen', label: 'Pixel-Rahmen' },
  { id: 'obsidian', label: 'Obsidian' },
  { id: 'eiskristall', label: 'Eiskristall' },
  { id: 'nebula', label: 'Nebula' },
  { id: 'holz', label: 'Holz' },
]

/**
 * Display-name fonts. `pixel` and `mono` ship with Lumen; the others are open-licensed (SIL OFL) Google
 * Fonts, fetched only when a name using them is actually shown, with a system font as fallback.
 */
export const FONTS: (Choice & { family: string; google?: string })[] = [
  { id: 'pixel', label: 'Pixel', family: '"Silkscreen", ui-monospace, monospace' },
  { id: 'mono', label: 'Konsole', family: '"Hack", ui-monospace, monospace' },
  { id: 'serif', label: 'Klassisch', family: 'Georgia, "Times New Roman", serif' },
  { id: 'rund', label: 'Rund', family: '"Fredoka", ui-rounded, system-ui, sans-serif', google: 'Fredoka:wght@500;600' },
  { id: 'schrift', label: 'Handschrift', family: '"Caveat", "Segoe Print", cursive', google: 'Caveat:wght@600;700' },
  { id: 'kompakt', label: 'Kompakt', family: '"Oswald", "Arial Narrow", sans-serif', google: 'Oswald:wght@500;600' },
  { id: 'orbit', label: 'Orbit', family: '"Orbitron", ui-sans-serif, sans-serif', google: 'Orbitron:wght@600;700' },
  { id: 'block', label: 'Block', family: '"Bungee", Impact, sans-serif', google: 'Bungee' },
]

export const NAME_EFFECTS: Choice[] = [
  { id: 'solid', label: 'Einfarbig' },
  { id: 'gradient', label: 'Verlauf' },
  { id: 'neon', label: 'Neon' },
  { id: 'toon', label: 'Toon' },
  { id: 'pop', label: 'Pop' },
  { id: 'shimmer', label: 'Schimmer' },
]

/** The message text effects as name effects ("fx-regenbogen"); they bring their own colors. Groß and Tippen don't suit a name. */
export const NAME_TEXT_FX: string[] = ['regenbogen', 'welle', 'wackeln', 'huepfen', 'gluehen', 'neon', 'glitzer', 'feuer', 'glitch', 'pixel']

/** A name effect is a color style, an `fx-…` text effect, or both: "gradient+fx-welle". */
const nameParts = (id: string | null | undefined) => {
  const parts = id ? id.split('+') : []
  return { style: parts.find((p) => !p.startsWith('fx-')) ?? null, fx: parts.find((p) => p.startsWith('fx-')) ?? null }
}

/** The text effect of a name effect id, or null for the color effects and unknown ids. */
export const nameTextFx = (id: string | null | undefined) => {
  const fx = nameParts(id).fx?.slice(3) ?? null
  return fx && NAME_TEXT_FX.includes(fx) ? fx : null
}

/** The color style part of a name effect id ('solid', 'gradient' …), or null. */
export const nameColorFx = (id: string | null | undefined) => known(NAME_EFFECTS, nameParts(id).style)

/** Joins a color style and a text effect (either may be null) into one name effect id. */
export const joinNameEffect = (style: string | null, fx: string | null) => [style, fx ? `fx-${fx}` : null].filter(Boolean).join('+') || null

/** Effects that use the second name color. */
export const TWO_COLOR_EFFECTS = new Set(['gradient', 'shimmer'])

export const MAX_PRONOUNS = 40

/** Every editable cosmetic field of a profile, in PATCH /me shape. */
export const COSMETIC_KEYS = [
  'avatar_decoration',
  'profile_effect',
  'nameplate',
  'profile_frame',
  'name_font',
  'name_effect',
  'name_color',
  'name_color2',
  'theme_primary',
  'theme_secondary',
  'pronouns',
] as const
export type CosmeticKey = (typeof COSMETIC_KEYS)[number]
export type Cosmetics = Record<CosmeticKey, string | null>

export const cosmeticsOf = (u: Partial<PublicUser>): Cosmetics =>
  Object.fromEntries(COSMETIC_KEYS.map((k) => [k, u[k] ?? null])) as Cosmetics

const known = (list: Choice[], id: string | null | undefined) => (id && list.some((c) => c.id === id) ? id : null)
/** Unknown ids (from a newer client) render as nothing. */
export const decorationOf = (u: Partial<PublicUser>) => known(DECORATIONS, u.avatar_decoration)
export const effectOf = (u: Partial<PublicUser>) => known(EFFECTS, u.profile_effect)
export const nameplateOf = (u: Partial<PublicUser>) => known(NAMEPLATES, u.nameplate)
export const frameOf = (u: Partial<PublicUser>) => known(FRAMES, u.profile_frame)

const loaded = new Set<string>()

/** Adds the stylesheet of a Google font once, the first time a name in that font is shown. */
function ensureFont(id: string) {
  const font = FONTS.find((f) => f.id === id)
  if (!font?.google || loaded.has(id)) return
  loaded.add(id)
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = `https://fonts.googleapis.com/css2?family=${font.google}&display=swap`
  document.head.append(link)
}

/**
 * Attributes for a styled display name: font, effect and colors as data attributes / CSS variables
 * (painted by cosmetics.css). Returns nothing for users without a name style.
 */
export function nameStyleProps(u: Partial<PublicUser>): { 'data-name-fx'?: string; 'data-name-font'?: string; 'data-name-mix'?: string; style?: CSSProperties } {
  const font = FONTS.find((f) => f.id === u.name_font)
  const effect = nameColorFx(u.name_effect)
  if (!font && !(effect && u.name_color)) return {}
  if (font) ensureFont(font.id)
  const style: Record<string, string> = {}
  if (font) style.fontFamily = font.family
  if (effect && u.name_color) {
    style['--cz-c1'] = u.name_color
    style['--cz-c2'] = u.name_color2 ?? u.name_color
  }
  const painted = effect && u.name_color ? effect : undefined
  // With a text effect on top, the color style paints the letters and the text effect moves them.
  const mix = painted ? (nameTextFx(u.name_effect) ?? undefined) : undefined
  return { 'data-name-font': font?.id, 'data-name-fx': painted, 'data-name-mix': mix, style: style as CSSProperties }
}

/**
 * Profile theme: CSS variables for a two-color gradient card (cosmetics.css), or nothing without a theme.
 * `--pf-accent` also tints the Nebula glass glow and `--pf-top` the ring around the avatar.
 */
export function profileThemeVars(u: Partial<PublicUser>): Record<string, string> | null {
  if (!u.theme_primary) return null
  const t1 = u.theme_primary
  const t2 = u.theme_secondary ?? u.theme_primary
  return {
    '--pf-t1': t1,
    '--pf-t2': t2,
    '--pf-accent': t1,
    '--pf-top': 'var(--pf-theme-top)',
  }
}

/**
 * Tints a whole profile card with the user's accent color (top) fading into the surface; a profile
 * theme (two colors) turns it into a full gradient card instead (cosmetics.css, `data-pf-theme`).
 */
export function themeProps(user: Partial<PublicUser>): { style: CSSProperties; 'data-pf-theme'?: '' } {
  const vars = profileThemeVars(user)
  if (vars) return { style: vars as CSSProperties, 'data-pf-theme': '' }
  return { style: themeStyle(user) }
}

function themeStyle(user: Partial<PublicUser>): CSSProperties {
  const accent = user.accent_color ?? 'var(--lm-accent)'
  return {
    ...(user.accent_color ? { ['--pf-accent' as string]: user.accent_color } : {}),
    ['--pf-top' as string]: `color-mix(in srgb, ${accent} 26%, var(--lm-elevated))`,
    backgroundImage: `linear-gradient(180deg, var(--pf-top) 0%, var(--lm-elevated) 75%)`,
    borderColor: `color-mix(in srgb, ${accent} 35%, var(--lm-border))`,
  }
}

/** The newest known version of a user: message authors and DM recipients are snapshots. */
export function useLiveUser<T extends PublicUser>(user: T): T | PublicUser {
  return useStore((s) => s.users[user.id]) ?? user
}

/**
 * A name in the user's plain name colour, painted by CSS (`.lm-namec` in index.css) so the "Namensfarbe" setting
 * (in the name, as a dot beside it, or off) needs no re-render: the colour only travels as a variable.
 */
export const nameColorVars = (color: string | null | undefined): CSSProperties | undefined => (color ? ({ '--lm-name-c': color } as CSSProperties) : undefined)
