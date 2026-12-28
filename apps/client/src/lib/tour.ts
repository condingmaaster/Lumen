// First-run tour (components/Tour.tsx): shown once per account after the first login, remembered on
// this device as `lumen.tour.<userId>` = "done" | "skipped". Can be started again from the settings.

import { create } from 'zustand'
import { load, save } from './storage'
import { useUi } from './ui'

export type TourMark = 'done' | 'skipped'

const key = (userId: string) => `lumen.tour.${userId}`

/** How the tour ended for this account on this device, or null if it never ran. */
export const tourMark = (userId: string) => load<TourMark | null>(key(userId), null)

export const markTour = (userId: string, mark: TourMark) => save(key(userId), mark)

export const useTour = create<{ open: boolean }>(() => ({ open: false }))

export const openTour = () => useTour.setState({ open: true })
export const closeTour = () => useTour.setState({ open: false })

/** From the settings: close them first (they cover the whole app), then start once the shell shows again. */
export function restartTour() {
  useUi.getState().closeSettings()
  setTimeout(openTour, 380)
}
