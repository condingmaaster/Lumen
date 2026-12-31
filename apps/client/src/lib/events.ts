// Event cards ("Zusagen"): how the start time reads on the card.

import { clockOpts, useReading } from './reading'

/** "Samstag · 19:00 Uhr" within the coming week, "Samstag, 04.01. · 19:00 Uhr" otherwise (with the year when it's not this one). */
export function whenOf(t: number, now = Date.now()) {
  const d = new Date(t)
  const startOfToday = new Date(now).setHours(0, 0, 0, 0)
  const weekday = d.toLocaleDateString('de-DE', { weekday: 'long' })
  // Seven calendar days, not 7 × 24 h: a week with a clock change has one hour more or less.
  const weekOut = new Date(startOfToday)
  weekOut.setDate(weekOut.getDate() + 7)
  const near = t >= startOfToday && t < weekOut.getTime()
  const day = near
    ? weekday
    : `${weekday}, ${d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) })}`
  const time = d.toLocaleTimeString('de-DE', clockOpts())
  // "Uhr" only after a 24-hour time: "7:00 PM Uhr" reads wrong.
  return useReading.getState().clock12 ? `${day} · ${time}` : `${day} · ${time} Uhr`
}
