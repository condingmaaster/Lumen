// Column layout of the desktop client, local to this device: the order of server rail, channel list,
// chat and the side column (member list / DM profile), their widths and which outer columns are hidden.
// The side column's visibility stays ui.showMembers (the header toggle), so there is one switch for it.
// The phone layout ignores all of this.

import { create } from 'zustand'
import { moveId } from './order'
import { useReorder } from './reorder'
import { load, save } from './storage'
import { useUi } from './ui'

export type ColumnId = 'rail' | 'sidebar' | 'chat' | 'side'
export const COLUMNS: ColumnId[] = ['rail', 'sidebar', 'chat', 'side']

export const COLUMN_NAMES: Record<ColumnId, string> = {
  rail: 'Serverleiste',
  sidebar: 'Kanalliste',
  chat: 'Chat',
  side: 'Mitglieder / Profil',
}

/** Resizable widths: the channel list, and the side column per content (the profile is wider by design). */
export type WidthKey = 'sidebar' | 'members' | 'profile'
export const WIDTH_RANGE: Record<WidthKey, { min: number; max: number }> = {
  sidebar: { min: 180, max: 420 },
  members: { min: 180, max: 400 },
  profile: { min: 240, max: 460 },
}

/** Columns that can be hidden here; the side column has its own toggle. */
export type HideableColumn = 'rail' | 'sidebar'

interface LayoutState {
  order: ColumnId[]
  /** Unset = the theme's own width. */
  widths: Partial<Record<WidthKey, number>>
  hidden: Partial<Record<HideableColumn, boolean>>
}

/** A stored order must name every column once, else the default stands (old or hand-edited data). */
function validOrder(v: unknown): ColumnId[] {
  return Array.isArray(v) && v.length === COLUMNS.length && COLUMNS.every((c) => v.includes(c)) ? (v as ColumnId[]) : COLUMNS
}

function validWidths(v: unknown): LayoutState['widths'] {
  const out: LayoutState['widths'] = {}
  if (!v || typeof v !== 'object') return out
  for (const k of Object.keys(WIDTH_RANGE) as WidthKey[]) {
    const w = (v as Record<string, unknown>)[k]
    if (typeof w === 'number' && Number.isFinite(w)) out[k] = clampWidth(k, w)
  }
  return out
}

export const clampWidth = (k: WidthKey, w: number) => Math.round(Math.min(WIDTH_RANGE[k].max, Math.max(WIDTH_RANGE[k].min, w)))

const hiddenStored = load<unknown>('lumen.layout.hidden', {})

export const useLayout = create<LayoutState>(() => ({
  order: validOrder(load<unknown>('lumen.layout.order', null)),
  widths: validWidths(load<unknown>('lumen.layout.widths', {})),
  hidden: hiddenStored && typeof hiddenStored === 'object' ? (hiddenStored as LayoutState['hidden']) : {},
}))

export const setColumnOrder = (order: ColumnId[]) => useLayout.setState({ order: validOrder(order) })

/** One step left (-1) or right (+1). */
export function shiftColumn(id: ColumnId, step: -1 | 1) {
  const order = [...useLayout.getState().order]
  const i = order.indexOf(id)
  const j = i + step
  if (i < 0 || j < 0 || j >= order.length) return
  order.splice(j, 0, ...order.splice(i, 1))
  setColumnOrder(order)
}

export const setColumnWidth = (k: WidthKey, w: number | null) =>
  useLayout.setState((s) => {
    const widths = { ...s.widths }
    if (w == null) delete widths[k]
    else widths[k] = clampWidth(k, w)
    return { widths }
  })

export const setColumnHidden = (id: HideableColumn, hidden: boolean) => useLayout.setState((s) => ({ hidden: { ...s.hidden, [id]: hidden } }))

/** "Layout zurücksetzen": default order and widths, every column visible again. */
export function resetLayout() {
  useLayout.setState({ order: COLUMNS, widths: {}, hidden: {} })
  if (!useUi.getState().showMembers) useUi.setState({ showMembers: true })
}

export const isDefaultLayout = (s: LayoutState) =>
  s.order.every((c, i) => c === COLUMNS[i]) && !Object.keys(s.widths).length && !s.hidden.rail && !s.hidden.sidebar

useLayout.subscribe((s, prev) => {
  if (s.order !== prev.order) save('lumen.layout.order', s.order === COLUMNS ? null : s.order)
  if (s.widths !== prev.widths) save('lumen.layout.widths', Object.keys(s.widths).length ? s.widths : null)
  if (s.hidden !== prev.hidden) save('lumen.layout.hidden', s.hidden.rail || s.hidden.sidebar ? s.hidden : null)
})

/** Drag-and-drop for the columns on screen (`shown`, in any order). Off on phones. */
export function useColumnSort(shown: ColumnId[], disabled: boolean): ReturnType<typeof useReorder> {
  const order = useLayout((s) => s.order)
  return useReorder({
    group: 'columns',
    axis: 'x',
    ids: order.filter((c) => shown.includes(c)),
    disabled,
    onMove: (id, target) => setColumnOrder(moveId(useLayout.getState().order, id, target) as ColumnId[]),
  })
}

