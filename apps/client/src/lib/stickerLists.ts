// The sticker panel's own lists, as in Discord: "Favoriten" (right click) and "Zuletzt verwendet". Sticker ids only,
// local to this device; a sticker that is gone (deleted, server left) simply is not shown.

import { load, save } from './storage'

const MAX = { fav: 30, recent: 12 }
const KEYS = { fav: 'lumen.sticker.favorites', recent: 'lumen.sticker.recent' }
type List = keyof typeof KEYS

const read = (l: List) => ((v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, MAX[l]) : []))(load<unknown>(KEYS[l], []))
// One snapshot object, replaced on every change, so useSyncExternalStore sees a new value.
let lists = { fav: read('fav'), recent: read('recent') }
const listeners = new Set<() => void>()
const put = (l: List, ids: string[]) => {
  lists = { ...lists, [l]: ids }
  save(KEYS[l], ids)
  for (const f of listeners) f()
}

export const getStickerLists = () => lists
export function subscribeStickerLists(f: () => void) {
  listeners.add(f)
  return () => void listeners.delete(f)
}
/**
 * Adds or removes a favourite; returns whether it is one now (false also when the list is full). `exists` tells
 * which stickers are still there: when full, gone ones (deleted, server left) make room first.
 */
export function toggleStickerFavorite(id: string, exists: (id: string) => boolean): boolean {
  const on = !lists.fav.includes(id)
  if (on && lists.fav.length >= MAX.fav && lists.fav.some((x) => !exists(x))) put('fav', lists.fav.filter(exists))
  if (on && lists.fav.length >= MAX.fav) return false
  put('fav', on ? [...lists.fav, id] : lists.fav.filter((x) => x !== id))
  return on
}
/** The sticker just sent goes to the front of "Zuletzt verwendet"; gone ones (`exists`) leave their slots. */
export const pushRecentSticker = (id: string, exists: (id: string) => boolean = () => true) =>
  put('recent', [id, ...lists.recent.filter((x) => x !== id && exists(x))].slice(0, MAX.recent))

if (typeof window !== 'undefined')
  addEventListener('storage', (e) => {
    const l = (Object.keys(KEYS) as List[]).find((k) => KEYS[k] === e.key)
    if (!l) return
    lists = { ...lists, [l]: read(l) }
    for (const f of listeners) f()
  })
