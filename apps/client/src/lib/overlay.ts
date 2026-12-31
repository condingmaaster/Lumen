/**
 * Einblendung über anderen Apps (desktop app only): a small always-on-top window, e.g. over a game, with who
 * is speaking right now and new messages. The mouse over it brings call controls and a mini chat; otherwise
 * clicks go through to the app below. Drawn from this page (components/GameOverlay.tsx), like the windows of
 * lib/osWindows; settings stay on this device.
 */
import { create } from 'zustand'
import { load, save } from './storage'

export type OverlayCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

interface OverlaySettings {
  on: boolean
  corner: OverlayCorner
}

const KEY = 'lumen.overlay'
const CORNERS: OverlayCorner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right']

export const useOverlaySettings = create<OverlaySettings>(() => {
  const v = load<Partial<OverlaySettings> | null>(KEY, {}) ?? {}
  return { on: v.on === true, corner: CORNERS.includes(v.corner as OverlayCorner) ? (v.corner as OverlayCorner) : 'top-left' }
})

export function setOverlay(patch: Partial<OverlaySettings>) {
  useOverlaySettings.setState(patch)
  save(KEY, useOverlaySettings.getState())
}

/** What the desktop app offers for it (main.cjs / preload.cjs). */
export interface OverlayBridge {
  show: (on: boolean) => void
  /** Takes the hide/show key system-wide: which key, or null when another app has it. Older desktop apps have none. */
  shortcut?: (on: boolean) => Promise<string | null>
  onToggle?: (cb: () => void) => () => void
  onHover: (cb: (inside: boolean) => void) => () => void
}

export const overlayBridge = (): OverlayBridge | null =>
  // false on Wayland (no overlay possible there), see main.cjs.
  (window as unknown as { lumenDesktop?: { overlay?: OverlayBridge | false } }).lumenDesktop?.overlay || null

/** The hide/show key the desktop app got, for the settings text. */
export const useOverlayKey = create<{ key: string | null }>(() => ({ key: null }))

/* ------------------------------------------------------------ new messages */

export interface OverlayNote {
  id: string
  channelId: string
  /** Who wrote. */
  author: string
  avatar: string | null
  /** Where (a channel with its server, or empty for a DM). */
  where: string
  text: string
  at: number
}

/** How long a new message stays in the overlay (longer while the mouse is over it). */
export const NOTE_MS = 8000
const MAX_NOTES = 3

export const useOverlayNotes = create<{ notes: OverlayNote[]; /** The chat last written in, for the mini chat. */ last: string | null }>(() => ({
  notes: [],
  last: null,
}))

/** A new message that would make a sound (lib/notify) while Lumen is in the background. */
export function noteForOverlay(n: Omit<OverlayNote, 'at'>) {
  if (!useOverlaySettings.getState().on || !overlayBridge()) return
  useOverlayNotes.setState((s) => ({ notes: [...s.notes.filter((x) => x.id !== n.id), { ...n, at: Date.now() }].slice(-MAX_NOTES), last: n.channelId }))
}

export const dropOverlayNotes = (before: number) =>
  useOverlayNotes.setState((s) => {
    const notes = s.notes.filter((n) => n.at >= before)
    return notes.length === s.notes.length ? s : { notes }
  })
