// Personal list orders, local to this device: servers in the rail, categories and channels of a space,
// quick lists and call tiles. Nothing here reaches the server, so every member keeps the shared order
// (channel positions) and only sees their own rearrangement. Persisted in localStorage.

import { create } from 'zustand'
import type { Category, Channel, Space } from './protocol'
import { load, onOtherTab, save } from './storage'

/** Where items the stored order doesn't know yet (a new server, a new bookmark) show up. */
export type Fresh = 'start' | 'end' | 'natural'

const valid = (v: unknown): Record<string, string[]> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const out: Record<string, string[]> = {}
  for (const [k, ids] of Object.entries(v)) if (Array.isArray(ids)) out[k] = ids.filter((x) => typeof x === 'string')
  return out
}

export const useOrder = create<{ lists: Record<string, string[]> }>(() => ({ lists: valid(load<unknown>('lumen.order', {})) }))
onOtherTab('lumen.order', () => useOrder.setState({ lists: valid(load<unknown>('lumen.order', {})) }))

export const setOrder = (scope: string, ids: string[]) => useOrder.setState((s) => ({ lists: { ...s.lists, [scope]: ids } }))

/** Forgets every personal order (Settings → Darstellung). */
export const clearOrders = () => useOrder.setState({ lists: {} })

useOrder.subscribe((s, prev) => {
  if (s.lists !== prev.lists) save('lumen.order', Object.keys(s.lists).length ? s.lists : null)
})

/** `items` in the stored order. Unknown items go first, last, or keep their own slot among the known ones. */
export function sortByOrder<T>(items: T[], idOf: (t: T) => string, order: string[] | undefined, fresh: Fresh = 'natural'): T[] {
  if (!order?.length) return items
  const rank = new Map(order.map((id, i) => [id, i]))
  const known = items.filter((t) => rank.has(idOf(t))).sort((a, b) => rank.get(idOf(a))! - rank.get(idOf(b))!)
  if (!known.length) return items
  const unknown = items.filter((t) => !rank.has(idOf(t)))
  if (fresh === 'start') return [...unknown, ...known]
  if (fresh === 'end') return [...known, ...unknown]
  // Natural: the known items take the known slots in their stored order, the others stay where they were.
  let k = 0
  return items.map((t) => (rank.has(idOf(t)) ? known[k++] : t))
}

/** Where a dragged item lands: next to `id`, before or after it. */
export interface Target {
  id: string
  after: boolean
}

/** `ids` with `id` moved next to the target. Moving by id keeps hidden rows (collapsed, filtered) in place. */
export function moveId(ids: string[], id: string, target: Target): string[] {
  if (id === target.id) return ids
  const rest = ids.filter((x) => x !== id)
  const at = rest.indexOf(target.id)
  if (at < 0) return ids
  rest.splice(target.after ? at + 1 : at, 0, id)
  return rest
}

/** Reorders a list kept under `scope`: `ids` is the full list as currently shown. */
export const moveInScope = (scope: string, ids: string[], id: string, target: Target) => setOrder(scope, moveId(ids, id, target))

/** Hook form of sortByOrder for one scope. */
export function useOrdered<T>(scope: string, items: T[], idOf: (t: T) => string, fresh: Fresh = 'natural'): T[] {
  const order = useOrder((s) => s.lists[scope])
  return sortByOrder(items, idOf, order, fresh)
}

// ---- spaces -------------------------------------------------------------------------------

export const categoriesScope = (spaceId: string) => `cats:${spaceId}`
export const channelsScope = (categoryId: string) => `chans:${categoryId}`

const byPosition = <T extends { position: number }>(list: T[]) => [...list].sort((a, b) => a.position - b.position)

/** Categories of a space in sidebar order: the shared positions, then this device's own order on top. */
export const sortedCategories = (space: Space, lists = useOrder.getState().lists): Category[] =>
  sortByOrder(byPosition(space.categories), (c) => c.id, lists[categoriesScope(space.id)])

export const sortedChannels = (cat: Category, lists = useOrder.getState().lists): Channel[] =>
  sortByOrder(byPosition(cat.channels), (c) => c.id, lists[channelsScope(cat.id)])
