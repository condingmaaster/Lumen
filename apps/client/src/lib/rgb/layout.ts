// Keyboard geometry for the "Licht" page: lamp positions from the device (HID LampArray, µm),
// key rectangles for the preview and KeyboardEvent.code → HID usage for "Reaktiv".

import type { RgbDevice } from './bridge'

export interface Lamp {
  index: number
  /** µm from the device's top left corner */
  x: number
  y: number
  /** HID keyboard usage, 0 for lamps without a key (light bar, logo) */
  key: number
  /** 0..1 across the bounding box */
  u: number
  v: number
}

export interface KeyRect {
  lamp: Lamp
  /** µm, centred on the lamp */
  w: number
  h: number
}

export interface Layout {
  lamps: Lamp[]
  rects: KeyRect[]
  width: number
  height: number
  /** typical key pitch in µm (19.05 mm on most keyboards) */
  pitch: number
}

// Key widths in key units where they differ from 1 (HID usage → units).
const WIDE: Record<number, number> = {
  0x2a: 2, // Backspace
  0x2b: 1.5, // Tab
  0x31: 1.5, // Backslash (ANSI)
  0x39: 1.75, // Caps Lock
  0x28: 1.5, // Enter (ISO, upper part)
  0xe1: 1.25, // Shift left (ISO)
  0xe5: 2.75, // Shift right
  0xe0: 1.25,
  0xe2: 1.25,
  0xe3: 1.25,
  0xe4: 1.25,
  0xe6: 1.25,
  0xe7: 1.25,
  0x65: 1.25, // Menu
  0x2c: 6.25, // Space
  0x62: 2, // Numpad 0
}
// Keys two rows tall.
const TALL = new Set([0x57, 0x58]) // Numpad + and Enter

const layouts = new WeakMap<RgbDevice, Layout>()

/** Lamp positions plus estimated key rectangles (lamps only carry a centre point). */
export function layoutOf(device: RgbDevice): Layout {
  const cached = layouts.get(device)
  if (cached) return cached
  const W = device.width || 1
  const H = device.height || 1
  const lamps: Lamp[] = device.lamps.map(([x, y, , key], index) => ({ index, x, y, key, u: x / W, v: y / H }))

  // Rows: lamps whose centres are within a third of a key of each other.
  const sorted = [...lamps].sort((a, b) => a.y - b.y || a.x - b.x)
  const gaps: number[] = []
  const rows: Lamp[][] = []
  for (const l of sorted) {
    const row = rows.at(-1)
    if (row && Math.abs(l.y - row[0].y) < 6000) row.push(l)
    else rows.push([l])
  }
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x)
    for (let i = 1; i < row.length; i++) gaps.push(row[i].x - row[i - 1].x)
  }
  gaps.sort((a, b) => a - b)
  const pitch = gaps.length ? Math.max(12000, Math.min(24000, gaps[Math.floor(gaps.length * 0.25)])) : 19050
  const gap = pitch * 0.1

  const rects: KeyRect[] = []
  for (const row of rows) {
    // Wanted widths, then shrunk so neighbours never overlap.
    const want = row.map((l) => (l.key ? (WIDE[l.key] ?? 1) * pitch : pitch * 0.5))
    row.forEach((l, i) => {
      let w = want[i]
      const left = row[i - 1]
      const right = row[i + 1]
      if (left) w = Math.min(w, 2 * (l.x - left.x - Math.min(want[i - 1], l.x - left.x) / 2))
      if (right) w = Math.min(w, 2 * (right.x - l.x - Math.min(want[i + 1], right.x - l.x) / 2))
      w = Math.max(pitch * 0.5, w) - gap
      const h = (l.key ? (TALL.has(l.key) ? 2 * pitch : pitch) : pitch * 0.5) - gap
      rects.push({ lamp: l, w: l.key ? w : Math.min(w, h), h })
    })
  }
  rects.sort((a, b) => a.lamp.index - b.lamp.index)
  const layout = { lamps, rects, width: W, height: H, pitch }
  layouts.set(device, layout)
  return layout
}

/* -------------------------------------------------------------- key codes */

const CODES: Record<string, number> = {
  Enter: 0x28, Escape: 0x29, Backspace: 0x2a, Tab: 0x2b, Space: 0x2c, Minus: 0x2d, Equal: 0x2e,
  BracketLeft: 0x2f, BracketRight: 0x30, Backslash: 0x31, IntlHash: 0x32, Semicolon: 0x33, Quote: 0x34,
  Backquote: 0x35, Comma: 0x36, Period: 0x37, Slash: 0x38, CapsLock: 0x39, PrintScreen: 0x46,
  ScrollLock: 0x47, Pause: 0x48, Insert: 0x49, Home: 0x4a, PageUp: 0x4b, Delete: 0x4c, End: 0x4d,
  PageDown: 0x4e, ArrowRight: 0x4f, ArrowLeft: 0x50, ArrowDown: 0x51, ArrowUp: 0x52, NumLock: 0x53,
  NumpadDivide: 0x54, NumpadMultiply: 0x55, NumpadSubtract: 0x56, NumpadAdd: 0x57, NumpadEnter: 0x58,
  Numpad0: 0x62, NumpadDecimal: 0x63, IntlBackslash: 0x64, ContextMenu: 0x65,
  ControlLeft: 0xe0, ShiftLeft: 0xe1, AltLeft: 0xe2, MetaLeft: 0xe3,
  ControlRight: 0xe4, ShiftRight: 0xe5, AltRight: 0xe6, MetaRight: 0xe7,
}

/** KeyboardEvent.code → HID keyboard usage (0 when unknown). */
export function hidUsage(code: string): number {
  if (code in CODES) return CODES[code]
  let m = /^Key([A-Z])$/.exec(code)
  if (m) return 0x04 + m[1].charCodeAt(0) - 65
  m = /^Digit(\d)$/.exec(code)
  if (m) return m[1] === '0' ? 0x27 : 0x1e + Number(m[1]) - 1
  m = /^F(\d\d?)$/.exec(code)
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return 0x3a + Number(m[1]) - 1
  m = /^Numpad([1-9])$/.exec(code)
  if (m) return 0x59 + Number(m[1]) - 1
  return 0
}

// Labels on a German (QWERTZ) keyboard, by HID usage.
const LABELS: Record<number, string> = {
  0x1c: 'Z', 0x1d: 'Y', 0x28: '⏎', 0x29: 'Esc', 0x2a: '⌫', 0x2b: '⇥', 0x2c: '', 0x2d: 'ß', 0x2e: '´',
  0x2f: 'Ü', 0x30: '+', 0x31: '#', 0x32: '#', 0x33: 'Ö', 0x34: 'Ä', 0x35: '^', 0x36: ',', 0x37: '.',
  0x38: '-', 0x39: '⇪', 0x46: 'Druck', 0x47: 'Rollen', 0x48: 'Pause', 0x49: 'Einfg', 0x4a: 'Pos1',
  0x4b: 'Bild↑', 0x4c: 'Entf', 0x4d: 'Ende', 0x4e: 'Bild↓', 0x4f: '→', 0x50: '←', 0x51: '↓', 0x52: '↑',
  0x53: 'Num', 0x54: '/', 0x55: '*', 0x56: '-', 0x57: '+', 0x58: '⏎', 0x62: '0', 0x63: ',', 0x64: '<',
  0x65: '☰', 0xe0: 'Strg', 0xe1: '⇧', 0xe2: 'Alt', 0xe3: '❖', 0xe4: 'Strg', 0xe5: '⇧', 0xe6: 'AltGr', 0xe7: '❖',
}

/** Short key label for the preview ('' when unknown). */
export function keyLabel(key: number): string {
  if (key in LABELS) return LABELS[key]
  if (key >= 0x04 && key <= 0x1d) return String.fromCharCode(65 + key - 0x04)
  if (key >= 0x1e && key <= 0x27) return key === 0x27 ? '0' : String(key - 0x1d)
  if (key >= 0x3a && key <= 0x45) return `F${key - 0x39}`
  if (key >= 0x59 && key <= 0x61) return String(key - 0x58)
  return ''
}
