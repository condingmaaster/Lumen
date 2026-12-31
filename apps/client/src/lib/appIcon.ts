// Custom app icon (free "App Icons"): a local choice that swaps the favicon in the browser and, in the
// desktop app, the window/taskbar icon through the preload bridge. Stored in localStorage `lumen.appIcon`.

import { create } from 'zustand'
import { load, save } from './storage'

export interface AppIcon {
  id: string
  name: string
  svg: string
}

const L = 'M22 16v32h22'
const frame = (defs: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>${defs}</defs>${body}</svg>`
const gradient = (a: string, b: string) =>
  `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`
const letter = (color: string, width = 7, opacity = 1) =>
  `<path d="${L}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" opacity="${opacity}"/>`

type Cell = [x: number, y: number, size: number, color: string]

/** A pixel-art block grid. */
const blocks = (cells: Cell[]) => cells.map(([x, y, s, c]) => `<rect x="${x}" y="${y}" width="${s}" height="${s}" fill="${c}"/>`).join('')

// Minecraft grass block: two rows of grass on top of speckled dirt.
const GRASS_BLOCK: Cell[] = []
for (let y = 0; y < 8; y++)
  for (let x = 0; x < 8; x++) {
    const grass = y < 2 || (y === 2 && x % 3 === 0)
    const color = grass ? ((x + y) % 2 ? '#5fbf3a' : '#4a9a2c') : (x * 7 + y * 3) % 4 === 0 ? '#6b4423' : '#8b5a2b'
    GRASS_BLOCK.push([x * 8, y * 8, 8, color])
  }

const PIXEL_L: Cell[] = [
  [16, 8, 8, '#fff'],
  [16, 16, 8, '#fff'],
  [16, 24, 8, '#fff'],
  [16, 32, 8, '#fff'],
  [16, 40, 8, '#fff'],
  [24, 40, 8, '#c4b5fd'],
  [32, 40, 8, '#c4b5fd'],
  [40, 40, 8, '#c4b5fd'],
]

export const APP_ICONS: AppIcon[] = [
  { id: 'nebula', name: 'Nebula', svg: frame(gradient('#a78bfa', '#6d28d9'), `<rect width="64" height="64" rx="18" fill="url(#g)"/>${letter('#fff')}`) },
  {
    id: 'gold',
    name: 'Gold',
    svg: frame(gradient('#fde68a', '#d97706'), `<rect width="64" height="64" rx="18" fill="url(#g)"/><circle cx="50" cy="14" r="5" fill="#fff" opacity=".45"/>${letter('#451a03')}`),
  },
  {
    id: 'gras',
    name: 'Minecraft-Gras',
    svg: frame('<clipPath id="c"><rect width="64" height="64" rx="18"/></clipPath>', `<g clip-path="url(#c)">${blocks(GRASS_BLOCK)}</g>${letter('#fff', 8)}`),
  },
  {
    id: 'nether',
    name: 'Nether',
    svg: frame(
      '<radialGradient id="g" cx=".5" cy="1" r="1"><stop offset="0" stop-color="#ea580c"/><stop offset=".55" stop-color="#991b1b"/><stop offset="1" stop-color="#2a0606"/></radialGradient>',
      `<rect width="64" height="64" rx="18" fill="url(#g)"/><circle cx="14" cy="50" r="3" fill="#fdba74" opacity=".7"/><circle cx="52" cy="42" r="2" fill="#fdba74" opacity=".6"/><circle cx="46" cy="54" r="2.5" fill="#fb923c" opacity=".7"/>${letter('#ffd8a8')}`,
    ),
  },
  {
    id: 'end',
    name: 'End',
    svg: frame(
      '<radialGradient id="g" cx=".5" cy=".4" r=".8"><stop offset="0" stop-color="#2e1a4f"/><stop offset="1" stop-color="#07040f"/></radialGradient>',
      `<rect width="64" height="64" rx="18" fill="url(#g)"/><g fill="#e9d5ff"><circle cx="12" cy="14" r="1.5"/><circle cx="52" cy="10" r="1.2"/><circle cx="56" cy="38" r="1.6"/><circle cx="10" cy="46" r="1.2"/><circle cx="40" cy="56" r="1.4"/></g><g fill="#2dd4bf"><circle cx="48" cy="52" r="1.3"/><circle cx="16" cy="30" r="1"/></g>${letter('#d8b4fe')}`,
    ),
  },
  {
    id: 'neon',
    name: 'Neon',
    svg: frame(
      '',
      `<rect width="64" height="64" rx="18" fill="#07060d"/><rect x="3" y="3" width="58" height="58" rx="15" fill="none" stroke="#c026d3" stroke-width="1.5" opacity=".7"/>${letter('#c026d3', 13, 0.35)}${letter('#22d3ee', 6)}${letter('#ecfeff', 2)}`,
    ),
  },
  { id: 'pixel', name: 'Pixel', svg: frame('', `<rect width="64" height="64" rx="18" fill="#1e1b4b"/>${blocks(PIXEL_L)}`) },
  { id: 'mono', name: 'Mono', svg: frame('', `<rect width="64" height="64" rx="18" fill="#1c1c1f"/>${letter('#f4f4f5')}`) },
]

const KEY = 'lumen.appIcon'
const DEFAULT_ID = 'nebula'

export const iconDataUrl = (icon: AppIcon) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(icon.svg)}`

// Discord's red dot on the tab icon: something unread meant for me (DMs, mentions), only on the favicon.
const DOT = '<circle cx="48" cy="16" r="12" fill="#ed4245" stroke="#fff" stroke-width="4"/>'
let dotted = false
const faviconUrl = (icon: AppIcon) => (dotted ? iconDataUrl({ ...icon, svg: icon.svg.replace(/<\/svg>$/, `${DOT}</svg>`) }) : iconDataUrl(icon))

const stored = load<string>(KEY, DEFAULT_ID)
export const useAppIcon = create<{ id: string }>(() => ({ id: APP_ICONS.some((i) => i.id === stored) ? stored : DEFAULT_ID }))

type Bridge = { setIcon?: (png: string | null) => void }
const bridge = () => (window as unknown as { lumenDesktop?: Bridge }).lumenDesktop

/** Renders the SVG to a 256 px PNG data URL (the window icon needs a bitmap). */
function toPng(icon: AppIcon): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 256
      const ctx = canvas.getContext('2d')
      if (!ctx) return resolve(null)
      ctx.drawImage(img, 0, 0, 256, 256)
      try {
        resolve(canvas.toDataURL('image/png'))
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = iconDataUrl(icon)
  })
}

let applySeq = 0

/** Applies the chosen icon: favicon everywhere, window/taskbar icon in the desktop app. */
export async function applyAppIcon() {
  const seq = ++applySeq
  const icon = APP_ICONS.find((i) => i.id === useAppIcon.getState().id) ?? APP_ICONS[0]
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!link) {
    link = document.createElement('link')
    link.rel = 'icon'
    document.head.appendChild(link)
  }
  link.type = 'image/svg+xml'
  link.href = faviconUrl(icon)
  const set = bridge()?.setIcon
  if (!set) return
  const png = icon.id === DEFAULT_ID ? null : await toPng(icon)
  // Rendering is async: a newer choice made meanwhile wins.
  if (seq === applySeq) set(png)
}

export function setAppIcon(id: string) {
  if (!APP_ICONS.some((i) => i.id === id)) return
  save(KEY, id)
  useAppIcon.setState({ id })
  void applyAppIcon()
}

/** True in the desktop app when the window icon can be changed. */
export const canSetWindowIcon = () => typeof bridge()?.setIcon === 'function'

/** Puts the red dot on the tab icon or takes it off (lib/notify, with the unread count). */
export function setIconDot(on: boolean) {
  if (on === dotted) return
  dotted = on
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  const icon = APP_ICONS.find((i) => i.id === useAppIcon.getState().id) ?? APP_ICONS[0]
  if (link) link.href = faviconUrl(icon)
}
