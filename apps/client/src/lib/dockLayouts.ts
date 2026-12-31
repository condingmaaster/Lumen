// Saved dock layouts ("Andock-Layouts"): the docked panels, their sizes and tabs and the floating windows,
// kept under a name and put back with one click (Settings → Darstellung) or Ctrl+Shift+1…9. Local to this
// device, like the dock itself (localStorage `lumen.dockLayouts`).

import { create } from 'zustand'
import { MAX_DOCKED_CHATS, MAX_POPS, dockSnapshot, restoreDock } from './dock'
import type { DockSnapshot } from './dock'
import { dropUnknown } from './dockPrune'
import { load, save } from './storage'

export interface DockLayout {
  id: string
  name: string
  dock: DockSnapshot
  savedAt: number
}

export const MAX_LAYOUTS = 9
const KEY = 'lumen.dockLayouts'

function valid(v: unknown): DockLayout[] {
  if (!Array.isArray(v)) return []
  const out: DockLayout[] = []
  for (const l of v) {
    if (!l || typeof l !== 'object') continue
    const { id, name, dock, savedAt } = l as Record<string, unknown>
    if (typeof id !== 'string' || typeof name !== 'string' || !dock || typeof dock !== 'object' || out.some((x) => x.id === id)) continue
    out.push({ id, name: [...name].slice(0, 40).join(''), dock: dock as DockSnapshot, savedAt: typeof savedAt === 'number' ? savedAt : 0 })
    if (out.length >= MAX_LAYOUTS) break
  }
  return out
}

export const useDockLayouts = create<{ layouts: DockLayout[] }>(() => ({ layouts: valid(load(KEY, [])) }))
useDockLayouts.subscribe((s) => save(KEY, s.layouts))

// Changed in another tab: this one follows, so it never writes its old layouts back over it.
if (typeof window !== 'undefined')
  addEventListener('storage', (e) => {
    if (e.key === KEY || e.key === null) useDockLayouts.setState({ layouts: valid(load(KEY, [])) })
  })

const set = (layouts: DockLayout[]) => useDockLayouts.setState({ layouts })

/** Saves the dock as it is now: a new layout, or over an existing one (id). False when the list is full. */
export function saveDockLayout(name: string, id?: string): boolean {
  const { layouts } = useDockLayouts.getState()
  const clean = [...name.trim()].slice(0, 40).join('')
  if (id) {
    set(layouts.map((l) => (l.id === id ? { ...l, name: clean || l.name, dock: dockSnapshot(), savedAt: Date.now() } : l)))
    return true
  }
  if (layouts.length >= MAX_LAYOUTS) return false
  set([...layouts, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, name: clean || `Layout ${layouts.length + 1}`, dock: dockSnapshot(), savedAt: Date.now() }])
  return true
}

export const renameDockLayout = (id: string, name: string) =>
  name.trim() && set(useDockLayouts.getState().layouts.map((l) => (l.id === id ? { ...l, name: [...name.trim()].slice(0, 40).join('') } : l)))

export const deleteDockLayout = (id: string) => set(useDockLayouts.getState().layouts.filter((l) => l.id !== id))

export function moveDockLayout(id: string, step: -1 | 1) {
  const list = [...useDockLayouts.getState().layouts]
  const at = list.findIndex((l) => l.id === id)
  const to = at + step
  if (at < 0 || to < 0 || to >= list.length) return
  ;[list[at], list[to]] = [list[to], list[at]]
  set(list)
}

/** Puts layout number n (1-based, the list order) back; its name, or null when there is none. */
export function applyDockLayout(n: number): string | null {
  const l = useDockLayouts.getState().layouts[n - 1]
  if (!l) return null
  restoreDock(l.dock)
  // A channel or server of the layout may be gone since.
  dropUnknown()
  return l.name
}

const FOCUS_KEY = 'lumen.dockFocus'

/**
 * Ctrl+Shift+0: everything docked and floating goes away for a moment (kept on this device) and comes back
 * the same way on the next press (along with anything docked meanwhile). True when it just went away, false when it came
 * back, null for nothing to do.
 */
export function toggleDockFocus(): boolean | null | 'full' {
  const now = dockSnapshot()
  const kept = load<DockSnapshot | null>(FOCUS_KEY, null)
  if (kept) {
    // Back it comes, next to whatever was docked or opened meanwhile (that is never thrown away).
    const taken = (id: string) => now.chats.some((n) => n.channelId === id) || now.pops.some((n) => n.channelId === id)
    const chats = [...now.chats, ...(kept.chats ?? []).filter((c) => !taken(c.channelId))]
    const pops = [...now.pops, ...(kept.pops ?? []).filter((p) => !taken(p.channelId) && !chats.some((c) => c.channelId === p.channelId))]
    // More than fits: everything stays as it is and the hidden ones wait.
    if (chats.length > MAX_DOCKED_CHATS || pops.length > MAX_POPS) return 'full'
    save(FOCUS_KEY, null)
    restoreDock({ ...kept, chats, pops })
    dropUnknown()
    return false
  }
  if (!now.chats.length && !now.pops.length) return null
  save(FOCUS_KEY, now)
  restoreDock({ ...now, chats: [], pops: [] })
  return true
}

export const applyDockLayoutId = (id: string) => {
  const l = useDockLayouts.getState().layouts.find((x) => x.id === id)
  if (!l) return
  restoreDock(l.dock)
  dropUnknown()
}

/** "2 angedockt · 1 Fenster" */
export function layoutSummary(d: DockSnapshot) {
  const c = Array.isArray(d.chats) ? d.chats.length : 0
  const p = Array.isArray(d.pops) ? d.pops.length : 0
  if (!c && !p) return 'leer'
  return [c && `${c} angedockt`, p && `${p} Fenster`].filter(Boolean).join(' · ')
}
