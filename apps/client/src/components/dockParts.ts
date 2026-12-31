// Shared pieces of Andocken and Ploppen (components/DockArea, components/PopWindows): the title-bar drag
// towards a dock zone, and a docked chat's name and icon.

import { AtSign, Hash, Images, ListChecks, ListTree, MessagesSquare, Pin, Music2, Search, UserRound, Users, Volume2, ImageIcon, MonitorPlay, StickyNote, Settings, Smile, CalendarDays, MessageSquareText, FileText, Code2 } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { HTMLAttributes, PointerEvent as ReactPointerEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { chatRect } from '../lib/callWindow'
import { SIDE_NAMES, dockChat, forgetGap, leaving, parsePanel, popChat, setDockHover, setFloatHover, snapZone, takeFresh, useDock } from '../lib/dock'
import { announce } from '../lib/reorder'
import type { DockSide } from '../lib/dock'
import { displayName } from '../lib/protocol'
import { useStore } from '../lib/store'
import { openThread } from '../lib/threads'
import { useUi } from '../lib/ui'
import { SETTINGS_PAGES } from '../lib/ui'
import type { SettingsPage } from '../lib/ui'
import { isMidWidth, isMobile } from '../lib/mobile'
import { reducedMotion } from '../lib/motion'
import { QUICK_TITLES, isQuickKind, openQuickList } from '../lib/quickList'
import { findChannel } from './ChatView'
import { imageName } from './Attachments'
import { pollOf } from './PollCard'
import { messageOf } from './MessageWindow'
import { plainText } from '../lib/customEmoji'
import { openMessageLink } from '../lib/links'
import { codeName } from '../lib/codeWindows'

/** The chip that follows the pointer while something is dragged: what it is, and what letting go does now. */
let chip: HTMLDivElement | null = null
function showChip(name: string, action: string, x: number, y: number) {
  if (!chip) {
    chip = document.createElement('div')
    chip.className = 'lm-drag-chip'
    chip.setAttribute('aria-hidden', 'true')
    chip.innerHTML = '<span class="lm-drag-chip-name"></span><span class="lm-drag-chip-act"></span>'
    document.body.append(chip)
  }
  ;(chip.firstChild as HTMLElement).textContent = name
  ;(chip.lastChild as HTMLElement).textContent = action
  chip.style.transform = `translate(${Math.round(x + 14)}px, ${Math.round(y + 16)}px)`
}
function hideChip() {
  chip?.remove()
  chip = null
}

/** What letting go at the pointer does: a dock side, a window, or nothing (back over where it came from). */
function landing(x: number, y: number, home: string | undefined, homeEl?: HTMLElement, stay?: string): { side: DockSide | null; float: boolean; action: string } {
  const c = chatRect()
  const side = snapZone(x, y, c)
  if (side) return { side, float: false, action: `${SIDE_NAMES[side]} andocken` }
  const hit = document.elementFromPoint(x, y)
  if ((home && hit?.closest(`[data-dock-button="${CSS.escape(home)}"]`)) || (homeEl && homeEl.contains(hit)) || (stay && hit?.closest(stay)))
    return { side: null, float: false, action: 'Loslassen bricht ab' }
  const inChat = !!c && x >= c.left && x <= c.left + c.width && y >= c.top && y <= c.top + c.height
  return { side: null, float: inChat, action: 'Als Fenster öffnen' }
}

/**
 * Drag props for a title bar: moving it towards an edge of the middle lights that zone, letting go there
 * calls onDrop with the side (or null when it was let go elsewhere). Buttons in the bar keep their clicks.
 * With a name, a chip follows the pointer saying what is dragged and what letting go does; Esc cancels.
 */
export function useDockDrag(
  onDrop: (side: DockSide | null, x: number, y: number) => void,
  fromButton = false,
  /** `stay`: where letting go does nothing (a selector), so the chip says so. */
  chipFor?: { name: () => string; home?: string; stay?: string },
  /** False for the call: it has one place in a zone, so no line between the panels. */
  gap = true,
): HTMLAttributes<HTMLElement> {
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean; el: HTMLElement; esc?: (e: KeyboardEvent) => void } | null>(null)
  const stop = () => {
    const d = drag.current
    drag.current = null
    if (d?.esc) removeEventListener('keydown', d.esc, true)
    if (d?.moved) {
      document.body.classList.remove('lm-moving', 'lm-docking')
      delete d.el.dataset.dragging
    }
    hideChip()
    setDockHover(null)
    setFloatHover(false)
    return d
  }
  useEffect(
    () => () => {
      if (drag.current) stop()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      // Touch scrolls the lists the items sit in; only title bars (no chip) move by touch.
      if (e.button !== 0 || !e.isPrimary || (chipFor && e.pointerType === 'touch')) return
      if (!fromButton && (e.target as Element).closest('button,a,input,textarea,select,[role="button"]:not([data-dock-grip])')) return
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, el: e.currentTarget }
      e.currentTarget.setPointerCapture?.(e.pointerId)
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current
      if (!d || d.id !== e.pointerId) return
      if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return
      if (!d.moved) {
        document.body.classList.add('lm-moving', 'lm-docking')
        if (chipFor) d.el.dataset.dragging = 'yes'
        d.esc = (ev: KeyboardEvent) => {
          if (ev.key !== 'Escape') return
          ev.preventDefault()
          ev.stopPropagation()
          stop()
          forgetGap()
        }
        addEventListener('keydown', d.esc, true)
      }
      d.moved = true
      const at = landing(e.clientX, e.clientY, chipFor?.home, undefined, chipFor?.stay)
      if (gap) setDockHover(at.side, e.clientX, e.clientY)
      else setDockHover(at.side)
      setFloatHover(!!chipFor && at.float)
      if (chipFor) showChip(chipFor.name(), at.action, e.clientX, e.clientY)
    },
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current
      if (!d || d.id !== e.pointerId) return
      const side = useDock.getState().hover
      stop()
      if (!d.moved) return
      // A dragged button: the click that follows the release is not a click.
      if (fromButton) {
        const eat = (ev: Event) => (ev.stopPropagation(), ev.preventDefault())
        addEventListener('click', eat, { capture: true, once: true })
        setTimeout(() => removeEventListener('click', eat, { capture: true }), 0)
      }
      onDrop(side, e.clientX, e.clientY)
    },
    onPointerCancel: () => {
      stop()
      forgetGap()
    },
  }
}

interface ItemDrag {
  key: string
  thread?: boolean
  after?: () => void
  el: HTMLElement
  id: number
  x: number
  y: number
  moved: boolean
}
let item: ItemDrag | null = null

function itemMove(e: PointerEvent) {
  const d = item
  if (!d || d.id !== e.pointerId) return
  if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return
  if (!d.moved) {
    d.moved = true
    document.body.classList.add('lm-moving', 'lm-docking')
    d.el.dataset.dragging = 'yes'
    // Overlay leaves Escape to a running drag (lib/reorder sorting()), so an open list stays open when it cancels.
    document.documentElement.dataset.sorting = 'on'
    getSelection()?.removeAllRanges()
  }
  const at = landing(e.clientX, e.clientY, undefined, d.el)
  setDockHover(at.side, e.clientX, e.clientY)
  setFloatHover(at.float)
  showChip(chatNameOf(useStore.getState(), { channelId: d.key, thread: d.thread }).name, at.action, e.clientX, e.clientY)
}
function itemEnd(e: PointerEvent | null) {
  const d = item
  if (!d || (e && d.id !== e.pointerId)) return
  item = null
  removeEventListener('pointermove', itemMove)
  removeEventListener('pointerup', itemUp)
  removeEventListener('pointercancel', itemCancel)
  removeEventListener('keydown', itemKey, true)
  removeEventListener('blur', itemCancel)
  const side = useDock.getState().hover
  hideChip()
  setDockHover(null)
  setFloatHover(false)
  if (!d.moved) return
  document.body.classList.remove('lm-moving', 'lm-docking')
  delete d.el.dataset.dragging
  delete document.documentElement.dataset.sorting
  if (!e || e.type !== 'pointerup') return forgetGap()
  // Let go back on the element itself: a shaky click stays a click; a real drag back there cancels.
  const self = !side && d.el.contains(document.elementFromPoint(e.clientX, e.clientY))
  if (self && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 14) return
  // The click that follows the release is not a click.
  const eat = (ev: Event) => (ev.stopPropagation(), ev.preventDefault())
  addEventListener('click', eat, { capture: true, once: true })
  setTimeout(() => removeEventListener('click', eat, { capture: true }), 0)
  if (self) return
  if (side) dockChat(d.key, side, d.thread)
  else popChat(d.key, d.thread, { x: e.clientX, y: e.clientY })
  d.after?.()
}
const itemUp = (e: PointerEvent) => itemEnd(e)
const itemCancel = () => itemEnd(null)
function itemKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !item) return
  e.preventDefault()
  e.stopPropagation()
  itemEnd(null)
}

/**
 * Props for anything that opens a chat, thread or list (a row, a link, a name, a button): pulled to an edge
 * of the middle, it docks there; let go elsewhere (off the element), it opens as a window; a chip follows
 * the pointer saying what letting go does, Esc cancels. A click stays a click; a middle click opens it as
 * a window right away, like a new browser tab. Not a hook, so it works in lists too. Phones and touch: nothing.
 */
export function dockable(chat: string | (() => string | null) | null | undefined, opts: { thread?: boolean; after?: () => void } = {}): HTMLAttributes<HTMLElement> {
  if (!chat || isMobile()) return {}
  // Given as a function (someone's DM), the chat is looked up when the pull starts, never stale.
  const resolve = () => {
    const key = typeof chat === 'function' ? chat() : chat
    if (!key) return null
    // A thread opens as a thread wherever it comes from.
    return { key, thread: opts.thread ?? !!useStore.getState().threads[key] }
  }
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 || !e.isPrimary || e.pointerType === 'touch') return
      // A drag whose release got lost (another window took it) never blocks the next one.
      if (item) itemEnd(null)
      if ((e.target as Element).closest('input, textarea, select, [contenteditable="true"], [data-no-dock]')) return
      // Pressing inside selected text: that's for copying or dragging the text.
      const sel = getSelection()
      if (sel && !sel.isCollapsed && sel.containsNode(e.target as Node, true)) return
      const at = resolve()
      if (!at) return
      item = { ...opts, ...at, el: e.currentTarget, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
      // Inside a row that sorts (a thread under its channel): this drag wins, the row's doesn't start.
      ;(e.nativeEvent as PointerEvent & { lmDock?: boolean }).lmDock = true
      addEventListener('pointermove', itemMove)
      addEventListener('pointerup', itemUp)
      addEventListener('pointercancel', itemCancel)
      addEventListener('keydown', itemKey, true)
      addEventListener('blur', itemCancel)
    },
    // Links and images would start the browser's own drag instead.
    onDragStart: (e) => e.preventDefault(),
    onMouseDown: (e) => e.button === 1 && e.preventDefault(),
    onAuxClick: (e) => {
      if (e.button !== 1) return
      const at = resolve()
      if (!at) return
      e.preventDefault()
      e.stopPropagation()
      popChat(at.key, at.thread, { x: e.clientX + 24, y: e.clientY })
      opts.after?.()
    },
    ...(typeof chat === 'string' ? ({ 'data-dock-button': chat } as HTMLAttributes<HTMLElement>) : {}),
  }
}

/** Someone's direct messages, when there are any yet (pulling a person docks the conversation with them). */
export function dmKeyOf(userId: string): string | null {
  const s = useStore.getState()
  if (userId === s.me?.id) return null
  return Object.values(s.dms).find((d) => d.kind === 'dm' && d.recipients[0]?.id === userId)?.id ?? null
}

/** For a list that sorts with lib/reorder: dragged into the middle, the row's chat docks or opens as a window. */
export function dockFromList(chatOf: (id: string) => string | null | undefined) {
  return (id: string, side: DockSide | null, x: number, y: number) => {
    const key = chatOf(id)
    if (!key || isMobile()) return
    const thread = !!useStore.getState().threads[key]
    if (side) dockChat(key, side, thread)
    else popChat(key, thread, { x, y })
  }
}

/** The hook form, for a header button that opens a list (threads, media, pins, members). */
export const useButtonDock = (key: string, after?: () => void) => dockable(key, { after })

export type ChatKind = 'thread' | 'dm' | 'channel' | 'members' | 'pins' | 'threads' | 'media' | 'quick' | 'friends' | 'search' | 'dms' | 'profile' | 'sounds' | 'voice' | 'image' | 'video' | 'notes' | 'settings' | 'emoji' | 'events' | 'channels' | 'poll' | 'msg' | 'active' | 'file' | 'code' | 'clip'

export function useChatName(chat: { channelId: string; thread?: boolean }): { name: string; kind: ChatKind } {
  return useStore(useShallow((s) => chatNameOf(s, chat)))
}

/** A docked chat's or panel's name and kind, from the store as it is. */
export function chatNameOf(s: ReturnType<typeof useStore.getState>, chat: { channelId: string; thread?: boolean }): { name: string; kind: ChatKind } {
  const panel = parsePanel(chat.channelId)
  if (panel?.kind === 'members') {
    const dm = s.dms[panel.id]
    if (dm?.kind === 'dm') return { name: `Profil · ${dm.recipients[0] ? displayName(dm.recipients[0]) : 'DM'}`, kind: 'members' as ChatKind }
    const where = dm ? dm.name || dm.recipients.map(displayName).join(', ') || 'Gruppe' : (s.spaces.find((x) => x.id === panel.id)?.name ?? 'Server')
    return { name: `Mitglieder · ${where}`, kind: 'members' as ChatKind }
  }
  if (panel?.kind === 'friends') return { name: 'Freunde', kind: 'friends' as ChatKind }
  if (panel?.kind === 'active') return { name: 'Gerade aktiv', kind: 'active' as ChatKind }
  if (panel?.kind === 'dms') return { name: 'Direktnachrichten', kind: 'dms' as ChatKind }
  if (panel?.kind === 'sounds') return { name: 'Soundboard', kind: 'sounds' as ChatKind }
  if (panel?.kind === 'channels') return { name: `Kanäle · ${s.spaces.find((sp) => sp.id === panel.id)?.name ?? 'Server'}`, kind: 'channels' as ChatKind }
  if (panel?.kind === 'events') return { name: `Ereignisse · ${s.spaces.find((sp) => sp.id === panel.id)?.name ?? 'Server'}`, kind: 'events' as ChatKind }
  if (panel?.kind === 'emoji') return { name: 'Emojis', kind: 'emoji' as ChatKind }
  if (panel?.kind === 'settings') return { name: 'Einstellungen', kind: 'settings' as ChatKind }
  if (panel?.kind === 'notes') return { name: panel.id === 'mine' ? 'Notizzettel' : 'Weiterer Notizzettel', kind: 'notes' as ChatKind }
  if (panel?.kind === 'video') return { name: 'YouTube-Video', kind: 'video' as ChatKind }
  if (panel?.kind === 'poll') return { name: `Umfrage · ${pollOf(s, panel.id)?.poll?.question ?? 'nicht geladen'}`, kind: 'poll' as ChatKind }
  if (panel?.kind === 'msg') {
    const m = messageOf(s, panel.id)
    const said = m ? plainText(m.content).replace(/\s+/g, ' ').trim() : ''
    return { name: m ? `${displayName(m.author)}: ${said.length > 60 ? `${[...said].slice(0, 60).join('')}…` : said || 'Anhang'}` : 'Nachricht · nicht geladen', kind: 'msg' as ChatKind }
  }
  if (panel?.kind === 'image') return { name: imageName(s, panel.id) ?? 'Bild', kind: 'image' as ChatKind }
  if (panel?.kind === 'code') return { name: codeName(panel.id), kind: 'code' as ChatKind }
  if (panel?.kind === 'file') return { name: imageName(s, panel.id) ?? 'Textdatei', kind: 'file' as ChatKind }
  if (panel?.kind === 'clip') return { name: imageName(s, panel.id) ?? 'Clip', kind: 'clip' as ChatKind }
  if (panel?.kind === 'voice') return { name: `Im Sprachkanal · ${findChannel(s.spaces, panel.id)?.name ?? 'Sprachkanal'}`, kind: 'voice' as ChatKind }
  if (panel?.kind === 'profile') {
    const u = s.users[panel.id]
    return { name: `Profil · ${u ? displayName(u) : 'Person'}`, kind: 'profile' as ChatKind }
  }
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
}

export function chatIcon(kind: ChatKind) {
  return kind === 'thread' ? MessagesSquare : kind === 'dm' || kind === 'dms' ? AtSign : kind === 'members' || kind === 'friends' ? Users : kind === 'profile' ? UserRound : kind === 'sounds' ? Music2 : kind === 'voice' || kind === 'active' ? Volume2 : kind === 'image' ? ImageIcon : kind === 'video' || kind === 'clip' ? MonitorPlay : kind === 'notes' ? StickyNote : kind === 'settings' ? Settings : kind === 'emoji' ? Smile : kind === 'events' ? CalendarDays : kind === 'pins' ? Pin : kind === 'threads' ? ListTree : kind === 'media' ? Images : kind === 'quick' || kind === 'poll' ? ListChecks : kind === 'msg' ? MessageSquareText : kind === 'file' ? FileText : kind === 'code' ? Code2 : kind === 'search' ? Search : Hash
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
  if (panel?.kind === 'friends' || panel?.kind === 'dms' || panel?.kind === 'active') return ui.openHome(null)
  if (panel?.kind === 'profile') return ui.openProfile(panel.id)
  // No main view of its own: it floats instead.
  if (panel?.kind === 'sounds' || panel?.kind === 'image' || panel?.kind === 'file' || panel?.kind === 'clip' || panel?.kind === 'code' || panel?.kind === 'video' || panel?.kind === 'notes' || panel?.kind === 'emoji')
    return popChat(chat.channelId)
  if (panel?.kind === 'settings') return ui.openSettings(SETTINGS_PAGES.includes(panel.id as SettingsPage) ? (panel.id as SettingsPage) : undefined)
  if (panel?.kind === 'events' || panel?.kind === 'channels') return useStore.getState().spaces.some((sp) => sp.id === panel.id) ? ui.openSpace(panel.id) : undefined
  if (panel?.kind === 'poll' || panel?.kind === 'msg') {
    const [channelId, messageId] = panel.id.split('~')
    return void openMessageLink(channelId, messageId)
  }
  if (panel?.kind === 'voice') {
    const ch = findChannel(useStore.getState().spaces, panel.id)
    return ch ? ui.openSpace(ch.space_id) : undefined
  }
  if (panel?.kind === 'quick') return isQuickKind(panel.id) ? openQuickList(panel.id) : undefined
  const id = panel ? panel.id : chat.channelId
  if (chat.thread || useStore.getState().threads[id]) return openThread(id)
  const spaceId = findChannel(useStore.getState().spaces, id)?.space_id
  if (spaceId) ui.openSpace(spaceId, id)
  else ui.openHome(id)
}

// Where the pointer was last pressed or let go: a panel or window opened right then flies out of that spot
// (a click on a button or menu entry, the drop at the end of a drag), and flies back there when closed.
let lastPoint: { x: number; y: number; t: number } | null = null
if (typeof addEventListener === 'function') {
  const note = (e: PointerEvent) => (lastPoint = { x: e.clientX, y: e.clientY, t: performance.now() })
  addEventListener('pointerdown', note, true)
  addEventListener('pointerup', note, true)
}
const flightFrom: Record<string, { x: number; y: number }> = {}
const FLY_EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)'

function towards(el: HTMLElement, p: { x: number; y: number }) {
  const r = el.getBoundingClientRect()
  return { dx: p.x - (r.left + r.width / 2), dy: p.y - (r.top + r.height / 2) }
}

function flyIn(key: string, el: HTMLElement | null) {
  const p = lastPoint
  delete flightFrom[key]
  if (!el || !p || performance.now() - p.t > 1500 || reducedMotion()) return
  const { dx, dy } = towards(el, p)
  // Opened right where it shows (a drop on its own spot): no flight.
  if (Math.hypot(dx, dy) < 48) return
  flightFrom[key] = { x: p.x, y: p.y }
  el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(0.2)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 320, easing: FLY_EASE })
}

/** Closes a panel or window: it first shrinks back into the spot it flew out of (when it did), then `done` removes it. */
export function closeWithFlight(key: string, el: HTMLElement | null, done: () => void) {
  const p = flightFrom[key]
  delete flightFrom[key]
  if (!el || !p || reducedMotion() || el.dataset.leaving) return done()
  el.dataset.leaving = 'yes'
  el.style.pointerEvents = 'none'
  const { dx, dy } = towards(el, p)
  const a = el.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(0.2)`, opacity: 0 }], { duration: 220, easing: 'ease-in', fill: 'forwards' })
  a.onfinish = a.oncancel = () => (leaving.delete(key), done())
  leaving.set(key, () => {
    leaving.delete(key)
    a.onfinish = a.oncancel = null
    a.cancel()
    el.style.pointerEvents = ''
    delete el.dataset.leaving
  })
}

/**
 * A panel or window just opened by hand takes the focus (its message field, else itself) and says so to
 * screen readers. Not when it only came back on loading.
 */
export function useFreshFocus(key: string, ref: { current: HTMLElement | null }, said: string) {
  useEffect(() => {
    if (!takeFresh(key)) return
    flyIn(key, ref.current)
    announce(said)
    const t = requestAnimationFrame(() => {
      const el = ref.current
      if (!el) return
      const field = el.querySelector<HTMLElement>('.lm-composer textarea, textarea, [contenteditable="true"]')
      ;(field ?? el).focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(t)
    // Once, when it shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
