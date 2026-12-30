// Shared pieces of Andocken and Ploppen (components/DockArea, components/PopWindows): the title-bar drag
// towards a dock zone, and a docked chat's name and icon.

import { AtSign, Hash, MessagesSquare } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { HTMLAttributes, PointerEvent as ReactPointerEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { chatRect } from '../lib/callWindow'
import { setDockHover, snapZone, useDock } from '../lib/dock'
import type { DockSide } from '../lib/dock'
import { displayName } from '../lib/protocol'
import { useStore } from '../lib/store'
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

export type ChatKind = 'thread' | 'dm' | 'channel'

export function useChatName(chat: { channelId: string; thread?: boolean }): { name: string; kind: ChatKind } {
  return useStore(
    useShallow((s) => {
      if (chat.thread) return { name: s.threads[chat.channelId]?.name ?? 'Thread', kind: 'thread' as ChatKind }
      const dm = s.dms[chat.channelId]
      if (dm) return { name: dm.name || dm.recipients.map(displayName).join(', ') || 'Gruppe', kind: 'dm' as ChatKind }
      return { name: findChannel(s.spaces, chat.channelId)?.name ?? 'Kanal', kind: 'channel' as ChatKind }
    }),
  )
}

export function chatIcon(kind: ChatKind) {
  return kind === 'thread' ? MessagesSquare : kind === 'dm' ? AtSign : Hash
}
