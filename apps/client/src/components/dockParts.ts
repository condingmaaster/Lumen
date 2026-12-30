// Shared pieces of Andocken and Ploppen (components/DockArea, components/PopWindows): the title-bar drag
// towards a dock zone, and a docked chat's name and icon.

import { AtSign, Hash, Images, ListChecks, ListTree, MessagesSquare, Pin, Search, Users } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { HTMLAttributes, PointerEvent as ReactPointerEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { chatRect } from '../lib/callWindow'
import { dockChat, parsePanel, popChat, setDockHover, snapZone, useDock } from '../lib/dock'
import type { DockSide } from '../lib/dock'
import { displayName } from '../lib/protocol'
import { useStore } from '../lib/store'
import { openThread } from '../lib/threads'
import { useUi } from '../lib/ui'
import { isMidWidth, isMobile } from '../lib/mobile'
import { QUICK_TITLES, isQuickKind, openQuickList } from '../lib/quickList'
import { findChannel } from './ChatView'

/**
 * Drag props for a title bar: moving it towards an edge of the middle lights that zone, letting go there
 * calls onDrop with the side (or null when it was let go elsewhere). Buttons in the bar keep their clicks.
 */
export function useDockDrag(onDrop: (side: DockSide | null, x: number, y: number) => void, fromButton = false): HTMLAttributes<HTMLElement> {
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null)
  useEffect(
    () => () => {
      if (drag.current?.moved) {
        document.body.classList.remove('lm-moving')
        setDockHover(null)
      }
    },
    [],
  )
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 || !e.isPrimary) return
      if (!fromButton && (e.target as Element).closest('button,a,input,textarea,select,[role="button"]:not([data-dock-grip])')) return
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
      e.currentTarget.setPointerCapture?.(e.pointerId)
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current
      if (!d || d.id !== e.pointerId) return
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return
      if (!d.moved) document.body.classList.add('lm-moving', 'lm-docking')
      d.moved = true
      setDockHover(snapZone(e.clientX, e.clientY, chatRect()))
    },
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current
      if (!d || d.id !== e.pointerId) return
      drag.current = null
      if (!d.moved) return
      document.body.classList.remove('lm-moving', 'lm-docking')
      const side = useDock.getState().hover
      setDockHover(null)
      // A dragged button: the click that follows the release is not a click.
      if (fromButton) {
        const eat = (ev: Event) => (ev.stopPropagation(), ev.preventDefault())
        addEventListener('click', eat, { capture: true, once: true })
        setTimeout(() => removeEventListener('click', eat, { capture: true }), 0)
      }
      onDrop(side, e.clientX, e.clientY)
    },
    onPointerCancel: () => {
      if (drag.current?.moved) document.body.classList.remove('lm-moving', 'lm-docking')
      drag.current = null
      setDockHover(null)
    },
  }
}

/**
 * Drag props for a header button that opens a list (threads, media, pins, members): pulled to an edge of the
 * middle, the list docks there; let go elsewhere (off the button), it opens as a window. A click stays a click.
 * Phones: nothing.
 */
export function useButtonDock(key: string, after?: () => void): HTMLAttributes<HTMLElement> {
  const props = useDockDrag((side, x, y) => {
    if (side) dockChat(key, side)
    else if (document.elementFromPoint(x, y)?.closest(`[data-dock-button="${CSS.escape(key)}"]`)) return
    else popChat(key, false, { x, y })
    after?.()
  }, true)
  return isMobile() ? {} : { ...props, ...({ 'data-dock-button': key } as HTMLAttributes<HTMLElement>) }
}

export type ChatKind = 'thread' | 'dm' | 'channel' | 'members' | 'pins' | 'threads' | 'media' | 'quick' | 'friends' | 'search'

export function useChatName(chat: { channelId: string; thread?: boolean }): { name: string; kind: ChatKind } {
  return useStore(
    useShallow((s) => {
      const panel = parsePanel(chat.channelId)
      if (panel?.kind === 'members') {
        const dm = s.dms[panel.id]
        if (dm?.kind === 'dm') return { name: `Profil · ${dm.recipients[0] ? displayName(dm.recipients[0]) : 'DM'}`, kind: 'members' as ChatKind }
        const where = dm ? dm.name || dm.recipients.map(displayName).join(', ') || 'Gruppe' : (s.spaces.find((x) => x.id === panel.id)?.name ?? 'Server')
        return { name: `Mitglieder · ${where}`, kind: 'members' as ChatKind }
      }
      if (panel?.kind === 'friends') return { name: 'Freunde', kind: 'friends' as ChatKind }
      if (panel?.kind === 'quick') return { name: isQuickKind(panel.id) ? QUICK_TITLES[panel.id] : 'Liste', kind: 'quick' as ChatKind }
      if (panel) {
        // Pins, threads, media and searches belong to a channel, a DM or a thread.
        const dm = s.dms[panel.id]
        const th = s.threads[panel.id]
        const where = th ? th.name : dm ? dm.name || dm.recipients.map(displayName).join(', ') || 'Gruppe' : `#${findChannel(s.spaces, panel.id)?.name ?? 'Kanal'}`
        const label = { pins: 'Angeheftet', threads: 'Threads', media: 'Medien', search: 'Suche' }[panel.kind as 'pins' | 'threads' | 'media' | 'search']
        return { name: `${label} · ${where}`, kind: panel.kind as ChatKind }
      }
      if (chat.thread) return { name: s.threads[chat.channelId]?.name ?? 'Thread', kind: 'thread' as ChatKind }
      const dm = s.dms[chat.channelId]
      if (dm) return { name: dm.name || dm.recipients.map(displayName).join(', ') || 'Gruppe', kind: 'dm' as ChatKind }
      return { name: findChannel(s.spaces, chat.channelId)?.name ?? 'Kanal', kind: 'channel' as ChatKind }
    }),
  )
}

export function chatIcon(kind: ChatKind) {
  return kind === 'thread' ? MessagesSquare : kind === 'dm' ? AtSign : kind === 'members' || kind === 'friends' ? Users : kind === 'pins' ? Pin : kind === 'threads' ? ListTree : kind === 'media' ? Images : kind === 'quick' ? ListChecks : kind === 'search' ? Search : Hash
}

/** "Als Hauptansicht öffnen" for a docked or floating chat or list (the caller removes it from the dock first). */
export function openInMain(chat: { channelId: string; thread?: boolean }) {
  const ui = useUi.getState()
  const panel = parsePanel(chat.channelId)
  if (panel?.kind === 'members') {
    const space = useStore.getState().spaces.find((x) => x.id === panel.id)
    if (space) ui.openSpace(space.id)
    else if (useStore.getState().dms[panel.id]) ui.openHome(panel.id)
    useUi.setState(isMidWidth() ? { membersDrawer: true } : { showMembers: true })
    return
  }
  if (panel?.kind === 'friends') return ui.openHome(null)
  if (panel?.kind === 'quick') return isQuickKind(panel.id) ? openQuickList(panel.id) : undefined
  const id = panel ? panel.id : chat.channelId
  if (chat.thread || useStore.getState().threads[id]) return openThread(id)
  const spaceId = findChannel(useStore.getState().spaces, id)?.space_id
  if (spaceId) ui.openSpace(spaceId, id)
  else ui.openHome(id)
}
