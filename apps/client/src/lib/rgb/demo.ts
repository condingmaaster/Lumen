// Stand-in keyboard and inputs for the small effect previews on the "Licht" page: every card
// animates its effect on a 96 % keyboard, with fake key presses, music and CPU load.

import type { EffectInputs } from './effects'
import type { Layout } from './layout'
import { demoFeed } from './minecraft'

const P = 19050
// HID usages per row of a compact 96 % ISO-DE board (0 = no key code, e.g. Fn). "Minecraft live"
// needs them to find the number row, F keys and letters; the other previews only use positions.
const ROWS = [
  [0x29, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, 0x3f, 0x40, 0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x49, 0x4c, 0x4a],
  [0x35, 0x1e, 0x1f, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x2d, 0x2e, 0x2a, 0x53, 0x54, 0x55, 0x56, 0x4b],
  [0x2b, 0x14, 0x1a, 0x08, 0x15, 0x17, 0x1c, 0x18, 0x0c, 0x12, 0x13, 0x2f, 0x30, 0x28, 0x5f, 0x60, 0x61, 0x57, 0x4e],
  [0x39, 0x04, 0x16, 0x07, 0x09, 0x0a, 0x0b, 0x0d, 0x0e, 0x0f, 0x33, 0x34, 0x32, 0x5c, 0x5d, 0x5e, 0x4d, 0x48],
  [0xe1, 0x64, 0x1d, 0x1b, 0x06, 0x19, 0x05, 0x11, 0x10, 0x36, 0x37, 0x38, 0xe5, 0x52, 0x59, 0x5a, 0x5b, 0x58],
  [0xe0, 0xe3, 0xe2, 0x2c, 0xe6, 0, 0xe4, 0x50, 0x51, 0x4f, 0x62, 0x63, 0x47, 0x65],
]

let cached: Layout | null = null

export function demoLayout(): Layout {
  if (cached) return cached
  const width = 19 * P
  const height = ROWS.length * P
  const lamps: Layout['lamps'] = []
  ROWS.forEach((keys, row) => {
    keys.forEach((key, i) => {
      const x = ((i + 0.5) / keys.length) * width
      const y = (row + 0.5) * P
      lamps.push({ index: lamps.length, x, y, key, u: x / width, v: y / height })
    })
  })
  cached = { lamps, rects: lamps.map((lamp) => ({ lamp, w: P * 0.86, h: P * 0.86 })), width, height, pitch: P }
  return cached
}

const bands = new Float32Array(16)

/** Fake inputs that move like real ones. `t` in seconds. */
export function demoInputs(t: number): EffectInputs {
  const beat = Math.max(0, Math.sin(t * 7.5)) ** 6
  for (let b = 0; b < bands.length; b++) {
    const base = 0.75 - b / 24
    bands[b] = Math.max(0.05, Math.min(1, base * (0.55 + 0.25 * Math.sin(t * 2.3 + b * 0.9) + 0.35 * beat * (b < 5 ? 1 : 0.4))))
  }
  return {
    audio: bands,
    level: 0.35 + 0.3 * beat + 0.15 * Math.sin(t * 1.7),
    cpu: 0.45 + 0.35 * Math.sin(t * 0.6),
    temp: 55 + 15 * Math.sin(t * 0.4),
    // A 25-minute Pomodoro that the preview runs through in 20 seconds.
    timerStart: Date.now() - ((t % 20) / 20) * 25 * 60_000,
    speaking: Math.sin(t * 0.9) > 0.2,
    now: new Date(),
    mc: demoFeed(t),
  }
}
