// Stand-in keyboard and inputs for the small effect previews on the "Licht" page: every card
// animates its effect on a 96 % keyboard, with fake key presses, music and CPU load.

import type { EffectInputs } from './effects'
import type { Layout } from './layout'

const P = 19050
// Keys per row of a compact 96 % board (index only; key codes are not needed for previews).
const ROWS = [17, 19, 19, 18, 18, 14]

let cached: Layout | null = null

export function demoLayout(): Layout {
  if (cached) return cached
  const width = 19 * P
  const height = ROWS.length * P
  const lamps: Layout['lamps'] = []
  ROWS.forEach((count, row) => {
    for (let i = 0; i < count; i++) {
      const x = ((i + 0.5) / count) * width
      const y = (row + 0.5) * P
      lamps.push({ index: lamps.length, x, y, key: 0, u: x / width, v: y / height })
    }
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
  }
}
