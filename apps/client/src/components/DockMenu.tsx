// Menu entries for Andocken (lib/dock), shared by the dock panels, the call window and the right-click
// menus of channels, DMs and threads.

import { EyeOff, LayoutTemplate, PanelBottom, PanelLeft, PanelRight, PanelTop, PanelTopClose, PictureInPicture2, Save, StickyNote } from 'lucide-react'
import { MAX_LAYOUTS, applyDockLayoutId, saveDockLayout, toggleDockFocus, useDockLayouts } from '../lib/dockLayouts'
import { DOCK_SIDES, NOTES_PANEL, SIDE_NAMES, closePop, dockChat, popChat, undockChat, useDock } from '../lib/dock'
import type { DockSide } from '../lib/dock'
import { MenuItem, MenuSeparator } from './Overlay'
import { useIsMobile } from '../lib/mobile'

export const SIDE_ICONS: Record<DockSide, typeof PanelTop> = { top: PanelTop, bottom: PanelBottom, left: PanelLeft, right: PanelRight }

/** Menu entries: dock to a side (the current one is marked). */
export function DockSideItems({ current, onPick, close }: { current: DockSide | null; onPick: (s: DockSide) => void; close: () => void }) {
  return (
    <>
      {DOCK_SIDES.map((s) => {
        const Icon = SIDE_ICONS[s]
        return (
          <MenuItem
            key={s}
            icon={<Icon size={16} />}
            label={current === s ? `${SIDE_NAMES[s]} angedockt` : `${SIDE_NAMES[s]} andocken`}
            hint={current === s ? <span className="text-xs text-faint">✓</span> : undefined}
            onClick={() => (close(), onPick(s))}
          />
        )
      })}
    </>
  )
}

/** Menu entries: the saved dock layouts (lib/dockLayouts) to put back, and saving the current one. */
export function DockLayoutItems({ close }: { close: () => void }) {
  const layouts = useDockLayouts((s) => s.layouts)
  return (
    <>
      {layouts.map((l, i) => (
        <MenuItem key={l.id} icon={<LayoutTemplate size={16} />} label={`„${l.name}“ laden`} hint={<span className="text-xs text-faint">{i + 1}</span>} onClick={() => (close(), applyDockLayoutId(l.id))} />
      ))}
      {layouts.length < MAX_LAYOUTS && (
        <MenuItem icon={<Save size={16} />} label="Anordnung als Layout speichern" onClick={() => (close(), saveDockLayout(''))} />
      )}
      <MenuItem icon={<StickyNote size={16} />} label="Notizzettel öffnen" onClick={() => (close(), popChat(NOTES_PANEL))} />
      <MenuItem icon={<EyeOff size={16} />} label="Alles kurz ausblenden" hint={<span className="text-xs text-faint">Strg+Shift+0</span>} onClick={() => (close(), toggleDockFocus())} />
    </>
  )
}

/** "Andocken …" in a menu: a chat, channel or thread goes beside the main view. */
export function DockChatChoice({ channelId, name, thread = false, close }: { channelId: string; name: string; thread?: boolean; close: () => void }) {
  const side = useDock((s) => s.chats.find((c) => c.channelId === channelId)?.side ?? null)
  const popped = useDock((s) => s.pops.some((p) => p.channelId === channelId))
  return (
    <>
      <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-bold tracking-wider text-faint uppercase">{name} andocken</p>
      <DockSideItems current={side} onPick={(s) => dockChat(channelId, s, thread)} close={close} />
      <MenuSeparator />
      <MenuItem
        icon={<PictureInPicture2 size={16} />}
        label={popped ? 'Fenster schließen' : 'Als Fenster öffnen'}
        onClick={() => (close(), popped ? closePop(channelId) : popChat(channelId, thread))}
      />
      {side && <MenuItem icon={<PanelTopClose size={16} />} label="Abdocken" onClick={() => (close(), undockChat(channelId))} />}
    </>
  )
}

/** The menu entry that opens DockChatChoice. */
export function DockChatItem({ channelId, onChoose }: { channelId: string; onChoose: () => void }) {
  const side = useDock((s) => s.chats.find((c) => c.channelId === channelId)?.side ?? null)
  const popped = useDock((s) => s.pops.some((p) => p.channelId === channelId))
  // The phone layout has no dock (it waits for a wide screen again).
  const mobile = useIsMobile()
  const Icon = SIDE_ICONS[side ?? 'right']
  if (mobile) return null
  return (
    <MenuItem
      icon={<Icon size={16} />}
      label="Andocken / Fenster …"
      hint={side || popped ? <span className="shrink-0 text-xs opacity-70">{side ? SIDE_NAMES[side] : 'Fenster'}</span> : undefined}
      onClick={onChoose}
    />
  )
}
