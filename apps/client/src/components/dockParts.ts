// Shared pieces of Andocken and Ploppen (components/DockArea, components/PopWindows): the title-bar drag
// towards a dock zone, and a docked chat's name and icon.

import { AtSign, Hash, Images, ListChecks, ListTree, MessagesSquare, Pin, Users } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { HTMLAttributes, PointerEvent as ReactPointerEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { chatRect } from '../lib/callWindow'
import { parsePanel, setDockHover, snapZone, useDock } from '../lib/dock'
import type { DockSide } from '../lib/dock'
import { displayName } from '../lib/protocol'
import { useStore } from '../lib/store'
import { openThread } from '../lib/threads'
import { useUi } from '../lib/ui'
import { isMidWidth } from '../lib/mobile'
import { openQuickList } from '../lib/quickList'
import type { QuickKind } from '../lib/quickList'
import { findChannel } from './ChatView'

/**
 * Drag props for a title bar: moving it towards an edge of the middle lights that zone, letting go there
 * calls onDrop with the side (or null when it was let go elsewhere). Buttons in the bar keep their clicks.
 */
export function useDockDrag(onDrop: (side: DockSide | null, x: number, y: number) => void): HTMLAttributes<HTMLElement> {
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
      if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest('button,a,input,textarea,select,[role="button"]:not([data-dock-grip])')) return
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
      onDrop(side, e.clientX, e.clientY)
    },
    onPointerCancel: () => {
      if (drag.current?.moved) document.body.classList.remove('lm-moving', 'lm-docking')
      drag.current = null
      setDockHover(null)
    },
  }
}

// Names of the quick lists (components/QuickLists), here so this file needs nothing from there.
const QUICK_NAMES: Record<string, string> = { favorites: 'Favoriten', drafts: 'Entwürfe', activity: 'Ungelesen', bookmarks: 'Gemerkt', tasks: 'Offene Aufgaben', mentions: 'Erwähnungen' }

export type ChatKind = 'thread' | 'dm' | 'channel' | 'members' | 'pins' | 'threads' | 'media' | 'quick'

export function useChatName(chat: { channelId: string; thread?: boolean }): { name: string; kind: ChatKind } {
  return useStore(
    useShallow((s) => {
      const panel = parsePanel(chat.channelId)
      if (panel?.kind === 'members') return { name: `Mitglieder · ${s.spaces.find((x) => x.id === panel.id)?.name ?? 'Server'}`, kind: 'members' as ChatKind }
      if (panel?.kind === 'quick') return { name: QUICK_NAMES[panel.id] ?? 'Liste', kind: 'quick' as ChatKind }
      if (panel?.kind === 'media') {
        const dm = s.dms[panel.id]
        const where = dm ? dm.name || dm.recipients.map(displayName).join(', ') || 'Gruppe' : `#${findChannel(s.spaces, panel.id)?.name ?? 'Kanal'}`
        return { name: `Medien · ${where}`, kind: 'media' as ChatKind }
      }
      if (panel?.kind === 'threads') return { name: `Threads · #${findChannel(s.spaces, panel.id)?.name ?? 'Kanal'}`, kind: 'threads' as ChatKind }
      if (panel?.kind === 'pins') return { name: `Angeheftet · #${findChannel(s.spaces, panel.id)?.name ?? 'Kanal'}`, kind: 'pins' as ChatKind }
      if (chat.thread) return { name: s.threads[chat.channelId]?.name ?? 'Thread', kind: 'thread' as ChatKind }
      const dm = s.dms[chat.channelId]
      if (dm) return { name: dm.name || dm.recipients.map(displayName).join(', ') || 'Gruppe', kind: 'dm' as ChatKind }
      return { name: findChannel(s.spaces, chat.channelId)?.name ?? 'Kanal', kind: 'channel' as ChatKind }
    }),
  )
}

export function chatIcon(kind: ChatKind) {
  return kind === 'thread' ? MessagesSquare : kind === 'dm' ? AtSign : kind === 'members' ? Users : kind === 'pins' ? Pin : kind === 'threads' ? ListTree : kind === 'media' ? Images : kind === 'quick' ? ListChecks : Hash
}

/** "Als Hauptansicht öffnen" for a docked or floating chat or list (the caller removes it from the dock first). */
export function openInMain(chat: { channelId: string; thread?: boolean }) {
  const ui = useUi.getState()
  const panel = parsePanel(chat.channelId)
  if (panel?.kind === 'members') {
    const space = useStore.getState().spaces.find((x) => x.id === panel.id)
    if (space) ui.openSpace(space.id)
    useUi.setState(isMidWidth() ? { membersDrawer: true } : { showMembers: true })
    return
  }
  if (panel?.kind === 'quick') return openQuickList(panel.id as QuickKind)
  const id = panel ? panel.id : chat.channelId
  if (chat.thread) return openThread(id)
  const spaceId = findChannel(useStore.getState().spaces, id)?.space_id
  if (spaceId) ui.openSpace(spaceId, id)
  else ui.openHome(id)
}
