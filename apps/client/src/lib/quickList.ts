// Which quick list (Alt+P / Alt+J / Alt+T, the rail's bookmark or the header bell) is open.

import { create } from 'zustand'

export type QuickKind = 'favorites' | 'drafts' | 'activity' | 'bookmarks' | 'tasks' | 'mentions'

export const useQuickList = create<{ kind: QuickKind | null; set: (k: QuickKind | null) => void }>((set) => ({ kind: null, set: (kind) => set({ kind }) }))

/** The rail's bookmark opens the saved messages. */
export const openQuickList = (kind: QuickKind) => useQuickList.getState().set(kind)
