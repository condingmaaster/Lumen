// Timestamps as Discord writes them: "<t:1798700000:R>" shows that moment in each reader's own time, here in
// German ("in 3 Stunden", "Mittwoch, 30. Dezember 2026 um 20:00"). "/zeit morgen 20:00" in the composer writes one.

import { clockOpts } from './reading'
import { useEffect, useState } from 'react'

export const TIME_TOKEN = '<t:-?\\d{1,13}(?::[tTdDfFR])?>'
const TOKEN = new RegExp(`^${TIME_TOKEN}$`)

export type TimeStyle = 't' | 'T' | 'd' | 'D' | 'f' | 'F' | 'R'

/** Seconds and style of a "<t:…>" token, or null. */
export function parseTimeToken(t: string): { at: number; style: TimeStyle } | null {
  if (!TOKEN.test(t)) return null
  const [, secs, style] = t.slice(1, -1).split(':')
  const at = Number(secs) * 1000
  // Outside what Date can show (±275 000 years) the token stays plain text.
  if (!Number.isFinite(new Date(at).getTime())) return null
  return { at, style: (style as TimeStyle) ?? 'f' }
}

const date = (at: number, o: Intl.DateTimeFormatOptions) => new Date(at).toLocaleString('de-DE', o)

export function formatTime(at: number, style: TimeStyle, now = Date.now()): string {
  switch (style) {
    case 't':
      return date(at, clockOpts())
    case 'T':
      return date(at, { ...clockOpts(), second: '2-digit' })
    case 'd':
      return date(at, { day: '2-digit', month: '2-digit', year: 'numeric' })
    case 'D':
      return date(at, { day: 'numeric', month: 'long', year: 'numeric' })
    case 'F':
      return `${date(at, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} um ${formatTime(at, 't')}`
    case 'R':
      return relative(at, now)
    default:
      return `${date(at, { day: 'numeric', month: 'long', year: 'numeric' })} um ${formatTime(at, 't')}`
  }
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
]

const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0)

function relative(at: number, now: number): string {
  const secs = Math.round((at - now) / 1000)
  const rtf = new Intl.RelativeTimeFormat('de', { numeric: 'auto' })
  // Days by the calendar, not by hours gone: 46 h before 10:00 is "vorgestern", not "gestern".
  if (Math.abs(secs) >= 24 * 3600 && Math.abs(secs) < 30 * 24 * 3600) return rtf.format(Math.round((midnight(at) - midnight(now)) / 86_400_000), 'day')
  for (const [unit, size] of UNITS) if (Math.abs(secs) >= size || unit === 'second') return rtf.format(Math.trunc(secs / size), unit)
  return ''
}

/** The current time, ticking every 30 s while a relative timestamp is on screen. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [active])
  return now
}

const DAYS: Record<string, number> = { heute: 0, morgen: 1, übermorgen: 2, uebermorgen: 2 }

/**
 * "/zeit [heute|morgen|übermorgen|24.12.] 20:00" → the token for that moment (local time), or an error text.
 * Without a day: today, or tomorrow when that time has already passed.
 */
export function timeTokenFrom(arg: string, now = new Date()): { token: string } | { error: string } {
  const m = /^(?:(heute|morgen|übermorgen|uebermorgen|(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})?)\s+)?(\d{1,2})(?:[:.](\d{2}))?(?:\s*uhr)?$/i.exec(arg.trim())
  if (!m) return { error: 'So geht’s: /zeit 20:00, /zeit morgen 18:30 oder /zeit 24.12. 19:00' }
  const hour = Number(m[5])
  const minute = Number(m[6] ?? 0)
  if (hour > 23 || minute > 59) return { error: 'Diese Uhrzeit gibt es nicht.' }
  const d = new Date(now)
  d.setSeconds(0, 0)
  if (m[2]) {
    let year = m[4] ? (m[4].length === 2 ? 2000 + Number(m[4]) : Number(m[4])) : now.getFullYear()
    d.setFullYear(year, Number(m[3]) - 1, Number(m[2]))
    // "29.02." without a year: the next year that has one.
    for (let k = 0; !m[4] && k < 8 && d.getDate() !== Number(m[2]); k++) d.setFullYear(++year, Number(m[3]) - 1, Number(m[2]))
    if (d.getDate() !== Number(m[2]) || d.getMonth() !== Number(m[3]) - 1) return { error: 'Dieses Datum gibt es nicht.' }
    d.setHours(hour, minute)
    // "24.12." without a year means the next one once that day is over (today stays today).
    const today = new Date(now).setHours(0, 0, 0, 0)
    if (!m[4] && new Date(d).setHours(0, 0, 0, 0) < today) {
      // The next year that has this day ("29.02." waits for the next leap year).
      for (let k = 0; k < 8; k++) {
        d.setFullYear(++year, Number(m[3]) - 1, Number(m[2]))
        if (d.getDate() === Number(m[2])) break
      }
    }
  } else {
    d.setHours(hour, minute)
    if (m[1]) d.setDate(d.getDate() + DAYS[m[1].toLowerCase()])
    else if (d.getTime() < now.getTime()) d.setDate(d.getDate() + 1)
  }
  // The night the clocks go forward has no 2:30: say so instead of quietly writing 3:30.
  if (d.getHours() !== hour || d.getMinutes() !== minute) return { error: 'Diese Uhrzeit gibt es an dem Tag nicht (Zeitumstellung).' }
  const secs = Math.floor(d.getTime() / 1000)
  return { token: `<t:${secs}:F> (<t:${secs}:R>)` }
}
