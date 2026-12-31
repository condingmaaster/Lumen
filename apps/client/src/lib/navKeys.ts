// Global navigation shortcuts: Alt+Left/Right walk the visit history, Alt+Up/Down cycle the text channels of the
// current space, Alt+U jumps to the next channel or thread with unread messages, Alt+L toggles reading mode. Mounted once by the signed-in client.
// As in Discord: Esc marks the open chat read, Shift+Esc the whole server, Ctrl+Shift+M / D mute / deafen,
// Ctrl+/ shows the shortcuts. Ctrl+Shift+arrows dock the open chat, Ctrl+Shift+Enter pops it out (lib/dock).

import { useEffect } from 'react'
import { markRead } from './actions'
import { SIDE_NAMES, cyclePops, dockChat, popChat, reopenClosed } from './dock'
import { applyDockLayout, toggleDockFocus } from './dockLayouts'
import { dropUnknown } from './dockPrune'
import type { DockSide } from './dock'
import { hasOpenLayer } from '../components/Overlay'
import type { Space } from './protocol'
import { isMobile } from './mobile'
import { mentionCount } from './notify'
import { isMuted, useHiddenChannels, useHideMuted, useMuted } from './muted'
import { sortByOrder, sortedCategories, sortedChannels, useOrder } from './order'
import { canZoom, onZoomKey, setReading, stepZoom, toggleReading, useReading, zoomDir } from './reading'
import { closeThread, openThread } from './threads'
import { useStore } from './store'
import { useUi } from './ui'
import { getVoiceState, voiceActions } from './voice'

/** The text channels of a space in sidebar order (including this device's own order). */
/** With `shown`, only the ones the sidebar lists (not left out by "Kanäle durchsuchen"), plus that open one. */
const textChannels = (space: Space, shown?: string | null) => {
  // As the sidebar: hand-hidden ones, and muted ones where the server hides those.
  const hidden = shown === undefined ? [] : [...useHiddenChannels.getState().ids, ...(useHideMuted.getState().spaces.includes(space.id) ? useMuted.getState().ids : [])]
  return sortedCategories(space)
    .flatMap((c) => sortedChannels(c))
    .filter((c) => c.kind === 'text' && (c.id === shown || !hidden.includes(c.id)))
}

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
  // Ctrl +, Ctrl −, Ctrl 0 in the desktop app (its main process hands them over, see lib/reading): show the new step.
  useEffect(() => onZoomKey((z) => flash(`Zoom ${Math.round((z ?? 1) * 100)} %`)), [])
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
        const channels = textChannels(space, view.channelId)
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
        const channels = textChannels(space, view.channelId)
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
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || !useReading.getState().reading || hasOpenLayer()) return
      if ((e.target as Element | null)?.closest?.('.lm-search')) return
      const { view, replyTo } = useUi.getState()
      const open = view.kind === 'space' ? view.channelId : view.kind === 'home' ? view.dmId : null
      if (open && replyTo[open]) return
      // Handled: the app's own Escape (mark as read) comes next and must not run on this key.
      e.preventDefault()
      setReading(false)
    }
    const onApp = (e: KeyboardEvent) => {
      // Ctrl+Alt+↑/↓: previous/next server, in the rail's order with Home on top (as in Discord).
      if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && !e.defaultPrevented && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        const ui = useUi.getState()
        if (ui.settings || hasOpenLayer()) return
        e.preventDefault()
        if (e.repeat) return
        const spaces = sortByOrder(useStore.getState().spaces, (s) => s.id, useOrder.getState().lists.servers, 'end')
        const stops = [null, ...spaces.map((s) => s.id)]
        const at = ui.view.kind === 'space' ? stops.indexOf(ui.view.spaceId) : 0
        const next = stops[(Math.max(at, 0) + (e.key === 'ArrowDown' ? 1 : -1) + stops.length) % stops.length]
        if (next) ui.openSpace(next)
        else ui.openHome(ui.lastDm)
        return
      }
      // Alt+Shift+↑/↓: previous/next channel of this server with unread messages (as in Discord), skipping muted ones;
      // with Ctrl as well, only channels where I'm mentioned (those count even when muted, as their badge does).
      // Also from the main message field, but not on a Mac, where Option+Shift+arrows select text there. Comes after a
      // focused list entry or window, which move with the same keys and take them first.
      if (e.altKey && e.shiftKey && !e.metaKey && !e.defaultPrevented && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        const mentions = e.ctrlKey
        const ui = useUi.getState()
        if (ui.settings || hasOpenLayer() || ui.view.kind !== 'space') return
        const t = e.target as HTMLElement | null
        // A text field counts only if it is the main view's message field: a chat window's field is about another chat.
        const field = t?.closest?.('textarea')
        if (t?.closest?.('input, select, [contenteditable="true"]') || (field && (/Mac/.test(navigator.platform) || !field.closest('.lm-dock-main')))) return
        e.preventDefault()
        if (e.repeat) return
        const { spaceId, channelId } = ui.view
        const { spaces, unread } = useStore.getState()
        const space = spaces.find((s) => s.id === spaceId)
        if (!space) return
        const channels = textChannels(space, channelId)
        const from = channels.findIndex((c) => c.id === channelId)
        const step = e.key === 'ArrowDown' ? 1 : -1
        const n = channels.length
        // Once round the list from the open channel (from the top or bottom edge if it isn't listed).
        const start = from >= 0 ? from : step > 0 ? -1 : n
        for (let k = 1; k <= n; k++) {
          const c = channels[(((start + step * k) % n) + n) % n]
          if (c.id === channelId || (mentions ? !(mentionCount(c.id) > 0) : isMuted(c.id) || !(unread[c.id] > 0))) continue
          ui.openSpace(space.id, c.id)
          return
        }
        flash(mentions ? 'Keine Erwähnungen mehr in diesem Server.' : 'Keine ungelesenen Kanäle mehr in diesem Server.')
        return
      }
      // Ctrl +/−/0 that reach the page anyway (the main process normally takes them first, see lib/reading).
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.defaultPrevented && canZoom()) {
        const dir = zoomDir(e.key, e.code, e.shiftKey)
        if (dir !== null) {
          e.preventDefault()
          stepZoom(dir)
          flash(`Zoom ${Math.round((useReading.getState().zoom ?? 1) * 100)} %`)
          return
        }
      }
      if (e.defaultPrevented || e.altKey || e.repeat) return
      const ui = useUi.getState()
      const mod = e.ctrlKey || e.metaKey
      // Typing with nothing focused goes into the open chat's message field (as in Discord): the key that
      // moves the focus lands there too. Space and Enter stay with what they would scroll or press.
      if (!mod && e.key.length === 1 && e.key !== ' ' && !e.isComposing && !ui.settings && !hasOpenLayer() && !isMobile()) {
        const at = document.activeElement
        if (!at || at === document.body) {
          const field = document.querySelector<HTMLTextAreaElement>('.lm-dock-main .lm-composer textarea:not([disabled])')
          if (field && field.getClientRects().length > 0) {
            field.focus()
            return
          }
        }
      }
      // F6 (Shift+F6 back), like in browsers and Office: the cursor goes round the main view, the docked panels
      // and the floating windows, into each one's message field where it has one.
      if (e.key === 'F6' && !mod && !ui.settings && !hasOpenLayer() && !isMobile()) {
        const areas = [
          document.querySelector<HTMLElement>('.lm-dock-main'),
          ...document.querySelectorAll<HTMLElement>('.lm-dockzone:not([data-slim]) > .lm-dockpanel, .lm-pop:not([data-parked])'),
        ].filter((el): el is HTMLElement => !!el && el.getClientRects().length > 0)
        if (areas.length < 2) return
        e.preventDefault()
        const now = areas.findIndex((el) => el.contains(document.activeElement))
        // From outside every area: forward to the first, back to the last.
        const next = areas[now < 0 ? (e.shiftKey ? areas.length - 1 : 0) : (now + (e.shiftKey ? -1 : 1) + areas.length) % areas.length]
        const field = next.querySelector<HTMLElement>('.lm-composer textarea, textarea, [contenteditable="true"]')
        const target = field ?? next.querySelector<HTMLElement>('button, [tabindex="0"], a[href]') ?? next
        target.focus({ preventScroll: true })
        return
      }
      // Ctrl+^ (Ctrl+` on US keys): the next floating window to the front, cursor in its message field.
      if (mod && !e.altKey && e.code === 'Backquote' && !ui.settings && !hasOpenLayer() && !isMobile()) {
        const win = (key: string) => [...document.querySelectorAll<HTMLElement>('.lm-pop')].find((w) => w.dataset.dockKey === key)
        const key = cyclePops(e.shiftKey, (k) => !!win(k))
        if (!key) return
        e.preventDefault()
        requestAnimationFrame(() => win(key)?.querySelector<HTMLElement>('textarea, [contenteditable="true"], input')?.focus())
        return
      }
      // Ctrl+Shift+T, like a closed browser tab: the panel or window closed last comes back.
      if (mod && e.shiftKey && !e.altKey && e.code === 'KeyT' && !ui.settings && !hasOpenLayer() && !isMobile()) {
        e.preventDefault()
        if (!reopenClosed()) flash('Nichts mehr zum Wiederherstellen.')
        else dropUnknown()
        return
      }
      // Never with Alt: AltGr is Ctrl+Alt on German keys, and AltGr+Shift types characters.
      if (mod && e.shiftKey && !e.altKey && e.code === 'Digit0' && !ui.settings && !hasOpenLayer() && !isMobile()) {
        e.preventDefault()
        const away = toggleDockFocus()
        flash(away === 'full' ? 'Zu viel offen, um alles zurückzuholen. Schließ erst ein Fenster oder Feld.' : away === null ? 'Nichts angedockt.' : away ? 'Alles ausgeblendet. Strg+Shift+0 holt es zurück.' : 'Wieder da.')
        return
      }
      // Ctrl+Shift+1…9: a saved dock layout (lib/dockLayouts). By key position, as Shift turns the digits into !"§ …
      const digit = /^Digit([1-9])$/.exec(e.code)
      // German keyboards: Ctrl+Shift+7 is Ctrl+/ (the shortcuts list below), so it is no layout key there.
      if (mod && e.shiftKey && !e.altKey && digit && e.key !== '/' && !ui.settings && !hasOpenLayer() && !isMobile()) {
        e.preventDefault()
        const name = applyDockLayout(Number(digit[1]))
        flash(name ? `Layout „${name}“` : `Kein Layout ${digit[1]} gespeichert (Einstellungen → Darstellung → Layout).`)
        return
      }
      // Ctrl+Shift+arrows dock the open chat (the open thread first) to that side, Ctrl+Shift+Enter pops it
      // out as a window. Not while typing: there Ctrl+Shift+arrows select words.
      const dockKey = { ArrowUp: 'top', ArrowDown: 'bottom', ArrowLeft: 'left', ArrowRight: 'right' }[e.key] as DockSide | undefined
      if (mod && e.shiftKey && !e.altKey && (dockKey || e.key === 'Enter') && !ui.settings && !hasOpenLayer() && !isMobile()) {
        const t = e.target as HTMLElement | null
        // An empty composer counts as not typing (like Esc below).
        const field = t?.closest?.('input, textarea, select, [contenteditable="true"]')
        if (field && !(field instanceof HTMLTextAreaElement && field.closest('.lm-composer') && !field.value)) return
        // Inside a docked panel or window: that chat moves. Else the open thread, else the main view.
        const panel = t?.closest?.<HTMLElement>('[data-dock-key]')
        if (panel) {
          e.preventDefault()
          const id = panel.dataset.dockKey!
          const th = panel.dataset.chatThread === 'yes'
          if (dockKey) dockChat(id, dockKey, th)
          else popChat(id, th)
          return
        }
        const thread = ui.thread
        const open = thread ?? (ui.view.kind === 'space' ? ui.view.channelId : ui.view.kind === 'home' ? ui.view.dmId : null)
        if (!open) return
        e.preventDefault()
        const view = ui.view
        if (!thread && view.kind === 'space') {
          const space = useStore.getState().spaces.find((x) => x.id === view.spaceId)
          const voice = space?.categories.some((c) => c.channels.some((ch) => ch.id === open && ch.kind === 'voice'))
          if (voice) {
            flash('Sprachkanäle docken über den Andock-Knopf im Anruf an.')
            return
          }
        }
        if (thread) closeThread()
        if (dockKey) dockChat(open, dockKey, !!thread)
        else popChat(open, !!thread)
        if (!thread) flash(dockKey ? `Angedockt (${SIDE_NAMES[dockKey]}): bleibt sichtbar, wenn du einen anderen Kanal öffnest.` : 'Als Fenster gelöst: es zeigt sich, sobald du einen anderen Kanal öffnest.')
        return
      }
      // Ctrl+U: member list on/off (as in Discord; the narrow window's drawer closes again with it too); in the
      // message field only without a selection (Composer).
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'u' && !ui.settings && (!hasOpenLayer() || ui.membersDrawer) && !isMobile()) {
        const field = (e.target as Element | null)?.closest?.('input, textarea, select, [contenteditable="true"]')
        if (field && !field.closest('.lm-composer')) return
        e.preventDefault()
        ui.toggleMembers()
        return
      }
      if (mod && e.shiftKey && !e.altKey && (e.code === 'KeyM' || e.code === 'KeyD')) {
        e.preventDefault()
        if (e.code === 'KeyM') voiceActions.toggleMute()
        else voiceActions.toggleDeafen()
        const v = getVoiceState()
        flash(e.code === 'KeyD' ? (v.deafened ? 'Ton aus' : 'Ton an') : v.selfMuted || v.deafened ? 'Mikrofon aus' : 'Mikrofon an')
        return
      }
      // e.key: on German keyboards "/" is Shift+7, so Shift may be held.
      if (mod && !e.altKey && e.key === '/') {
        e.preventDefault()
        ui.openSettings('shortcuts')
        return
      }
      if (e.key !== 'Escape' || e.isComposing || mod || ui.settings || hasOpenLayer() || useReading.getState().reading) return
      // Only from the chat itself: an empty composer or nothing focused (other fields use Esc for themselves).
      const t = e.target as HTMLElement | null
      const field = t?.closest?.('input, textarea, select, [contenteditable="true"]')
      if (field && !(field instanceof HTMLTextAreaElement && field.closest('.lm-composer') && !field.value)) return
      const { view, replyTo } = ui
      if (e.shiftKey) {
        if (view.kind !== 'space') return
        const { spaces, threads } = useStore.getState()
        const space = spaces.find((s) => s.id === view.spaceId)
        if (!space) return
        for (const c of textChannels(space)) {
          markRead(c.id)
          dispatchEvent(new CustomEvent('lm-mark-read', { detail: c.id }))
          for (const th of Object.values(threads))
            if (th.parent_id === c.id) {
              markRead(th.id)
              dispatchEvent(new CustomEvent('lm-mark-read', { detail: th.id }))
            }
        }
        flash(`${space.name}: alles als gelesen markiert.`)
        return
      }
      // A docked list (members, pins …) has nothing to read; the main view stays as it is.
      const holder = t?.closest?.<HTMLElement>('[data-dock-key]')
      if (holder && !holder.dataset.chatId) return
      const docked = holder?.dataset.chatId
      const open = docked ?? (ui.thread && t?.closest?.('.lm-thread-main') ? ui.thread : view.kind === 'space' ? view.channelId : view.kind === 'home' ? view.dmId : null)
      if (!open || replyTo[open]) return
      markRead(open)
      dispatchEvent(new CustomEvent('lm-mark-read', { detail: open }))
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keydown', onEsc)
    window.addEventListener('keydown', onApp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keydown', onEsc)
      window.removeEventListener('keydown', onApp)
    }
  }, [])
}
