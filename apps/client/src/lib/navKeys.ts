// Global navigation shortcuts: Alt+Left/Right walk the visit history, Alt+Up/Down cycle the text channels of the
// current space, Alt+L toggles reading mode. Mounted once by the signed-in client.

import { useEffect } from 'react'
import { hasOpenLayer } from '../components/Overlay'
import { setReading, toggleReading, useReading } from './reading'
import { useStore } from './store'
import { useUi } from './ui'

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
      } else if (e.key === 'ArrowLeft') ui.goBack()
      else if (e.key === 'ArrowRight') ui.goForward()
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const { view } = ui
        if (view.kind !== 'space') return
        const space = useStore.getState().spaces.find((s) => s.id === view.spaceId)
        if (!space) return
        const channels = [...space.categories]
          .sort((a, b) => a.position - b.position)
          .flatMap((c) => [...c.channels].sort((a, b) => a.position - b.position))
          .filter((c) => c.kind === 'text')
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
