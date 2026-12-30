// Notices ("Hinweise"): short messages in a stack at the bottom (components/Toasts.tsx). Any module may
// call toast(); the stack mounts itself.

import { create } from 'zustand'

export type ToastKind = 'info' | 'ok' | 'error'

export interface ToastItem {
  id: number
  text: string
  kind: ToastKind
  /** ms until it goes away on its own. */
  ttl: number
  /** Set while it leaves: -1 / 1 flew out sideways, 0 sank down. */
  leaving?: -1 | 0 | 1
  /** A button in the notice ("Zur Nachricht"); clicking it also closes the notice. */
  action?: { label: string; run: () => void }
}

export const useToasts = create<{ items: ToastItem[] }>(() => ({ items: [] }))

let next = 1
const MAX = 4

/** Shows a notice. The same text twice in a row refreshes the first instead of stacking. */
export function toast(text: string, { kind = 'info', ttl = 3600, action }: { kind?: ToastKind; ttl?: number; action?: ToastItem['action'] } = {}) {
  const items = useToasts.getState().items
  const last = items[items.length - 1]
  if (last && !last.leaving && last.text === text && last.kind === kind && !action) {
    useToasts.setState({ items: [...items.slice(0, -1), { ...last, id: next++ }] })
    return
  }
  const id = next++
  const live = items.filter((t) => !t.leaving)
  // Beyond the stack depth the oldest ones leave.
  const drop = new Set(live.slice(0, Math.max(0, live.length + 1 - MAX)).map((t) => t.id))
  useToasts.setState({ items: [...items.map((t) => (drop.has(t.id) ? { ...t, leaving: 0 as const } : t)), { id, text, kind, ttl, action }] })
}

/** Starts the exit of one notice (the component removes it afterwards). */
export function dismissToast(id: number, dir: -1 | 0 | 1 = 0) {
  useToasts.setState((s) => ({ items: s.items.map((t) => (t.id === id && t.leaving === undefined ? { ...t, leaving: dir } : t)) }))
}

export function removeToast(id: number) {
  useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) }))
}
