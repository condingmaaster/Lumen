// Global navigation shortcuts: Alt+Left/Right walk the visit history, Alt+Up/Down cycle the text channels of the
// current space, Alt+U jumps to the next channel or thread with unread messages, Alt+L toggles reading mode. Mounted once by the signed-in client.

import { useEffect } from 'react'
import { hasOpenLayer } from '../components/Overlay'
import type { Space } from './protocol'
import { isMuted } from './muted'
import { sortedCategories, sortedChannels } from './order'
import { setReading, toggleReading, useReading } from './reading'
import { openThread } from './threads'
import { useStore } from './store'
import { useUi } from './ui'

/** The text channels of a space in sidebar order (including this device's own order). */
const textChannels = (space: Space) =>
  sortedCategories(space)
    .flatMap((c) => sortedChannels(c))
    .filter((c) => c.kind === 'text')

let noticeTimer = 0
/** Short live-region message above the composer (no toast system exists); a new one replaces the old. */
function flash(text: string) {
  let el = document.getElementById('lm-flash')
  if (!el) {
    el = document.createElement('div')
    el.id = 'lm-flash'
    el.setAttribute('role', 'status')
    el.className =
      'glass animate-in pointer-events-none fixed bottom-24 left-1/2 z-[60] max-w-[90vw] -translate-x-1/2 rounded-[14px] border border-line bg-elevated px-5 py-3 text-[13px] shadow-xl'
    document.body.append(el)
  }
  el.textContent = text
  clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => el.remove(), 2700)
}

export function useNavShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return
      const ui = useUi.getState()
      if (ui.settings || hasOpenLayer()) return
      // Alt/Option+arrows move the caret by word or paragraph while typing (macOS): leave them alone there.
      const t = e.target as HTMLElement | null
      if (t?.closest?.('input, textarea, select, [contenteditable="true"]')) return
      // e.code, not e.key: with Alt held, macOS reports other characters for the letter keys.
      if (e.code === 'KeyL') {
        if (!e.repeat) toggleReading()
      } else if (e.code === 'KeyU') {
        const { view } = ui
        if (e.repeat || view.kind !== 'space') return
        const { spaces, unread, threads } = useStore.getState()
        const space = spaces.find((s) => s.id === view.spaceId)
        if (!space) return
        const channels = textChannels(space)
        const from = channels.findIndex((c) => c.id === view.channelId)
        // Walk once around the list, starting after the open channel (which comes last, for its threads).
        // A channel's own unread messages come before its unread threads, like the sidebar order.
        let found = false
        for (const c of channels.map((_, k) => channels[(from + 1 + k) % channels.length])) {
          if (isMuted(c.id)) continue
          const thread = Object.values(threads).find((t) => t.parent_id === c.id && t.id !== ui.thread && unread[t.id] > 0)
          if (c.id !== view.channelId && unread[c.id] > 0) ui.openSpace(space.id, c.id)
          else if (thread) openThread(thread.id)
          else continue
          found = true
          break
        }
        if (!found) flash('Keine ungelesenen Kanäle mehr in diesem Server.')
      } else if (e.key === 'ArrowLeft') ui.goBack()
      else if (e.key === 'ArrowRight') ui.goForward()
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const { view } = ui
        if (view.kind !== 'space') return
        const space = useStore.getState().spaces.find((s) => s.id === view.spaceId)
        if (!space) return
        const channels = textChannels(space)
        if (!channels.length) return
        const i = channels.findIndex((c) => c.id === view.channelId)
        const step = e.key === 'ArrowDown' ? 1 : -1
        const next = channels[i < 0 ? (step > 0 ? 0 : channels.length - 1) : (i + step + channels.length) % channels.length]
        ui.openSpace(space.id, next.id)
      } else return
      e.preventDefault()
    }
    // Escape leaves reading mode, unless it already did something else (closed a layer, cleared the search) or cancels a reply.
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !useReading.getState().reading || hasOpenLayer()) return
      if ((e.target as Element | null)?.closest?.('.lm-search')) return
      const { view, replyTo } = useUi.getState()
      const open = view.kind === 'space' ? view.channelId : view.kind === 'home' ? view.dmId : null
      if (open && replyTo[open]) return
      setReading(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keydown', onEsc)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keydown', onEsc)
    }
  }, [])
}
