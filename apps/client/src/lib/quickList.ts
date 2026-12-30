// Which quick list (Alt+P / Alt+J / Alt+T, the rail's bookmark or the header bell) is open.

import { create } from 'zustand'

export type QuickKind = 'favorites' | 'drafts' | 'activity' | 'bookmarks' | 'tasks' | 'mentions'

export const useQuickList = create<{ kind: QuickKind | null; set: (k: QuickKind | null) => void }>((set) => ({ kind: null, set: (kind) => set({ kind }) }))

/** The rail's bookmark opens the saved messages. */
export const openQuickList = (kind: QuickKind) => useQuickList.getState().set(kind)

export const QUICK_TITLES: Record<QuickKind, string> = { favorites: 'Favoriten', drafts: 'Entwürfe', activity: 'Ungelesen', bookmarks: 'Gemerkt', tasks: 'Offene Aufgaben', mentions: 'Erwähnungen' }
export const isQuickKind = (v: string): v is QuickKind => Object.prototype.hasOwnProperty.call(QUICK_TITLES, v)
