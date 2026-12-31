// Walking the messages with the keyboard (as in Discord): Shift+Tab from the message field focuses the newest
// message, ↑/↓ (Bild↑/↓, Pos1/Ende) move between them, letter keys act on the focused one (MessageItem).
// A message only becomes focusable while it is walked to, so a click into the chat never takes the focus
// from typing.

const MSG = '.lm-msg[id^="msg-"]'

const unmark = (e: FocusEvent) => (e.currentTarget as HTMLElement).removeAttribute('tabindex')

export function focusMessage(el: HTMLElement | null | undefined) {
  if (!el) return false
  el.tabIndex = -1
  el.addEventListener('blur', unmark, { once: true })
  el.focus({ preventScroll: true })
  el.scrollIntoView({ block: 'nearest' })
  return true
}

const AREA = '.lm-dock-main, .lm-dockpanel, .lm-pop'

// The message field belonging to the same chat as `from` (main view, docked panel or floating window), never
// one of another area.
export function composerNear(from: Element) {
  const stop = from.closest(AREA)
  for (let at = from.parentElement; at; at = at.parentElement) {
    const field = at.querySelector<HTMLTextAreaElement>('.lm-composer textarea:not([disabled])')
    if (field) return field
    if (at === stop) break
  }
  return null
}

// The newest message of the chat whose message field is `field`, never one of another area.
export function enterMessages(field: Element) {
  const stop = field.closest(AREA)
  for (let at = field.parentElement; at; at = at.parentElement) {
    const list = at.querySelector('[data-scroller]')
    if (list) {
      const all = list.querySelectorAll<HTMLElement>(MSG)
      return focusMessage(all[all.length - 1])
    }
    if (at === stop) break
  }
  return false
}

// One step from the focused message; past the newest one the cursor goes back into the message field.
export function stepMessage(from: HTMLElement, key: string) {
  const list = from.closest('[data-scroller]')
  if (!list) return false
  const all = [...list.querySelectorAll<HTMLElement>(MSG)]
  const at = all.indexOf(from)
  if (at < 0) return false
  const page = Math.max(1, Math.round(list.clientHeight / 80))
  const to =
    key === 'ArrowUp' ? at - 1
    : key === 'ArrowDown' ? at + 1
    : key === 'PageUp' ? Math.max(0, at - page)
    : key === 'PageDown' ? Math.min(all.length - 1, at + page)
    : key === 'Home' ? 0
    : key === 'End' ? all.length - 1
    : -2
  if (to === -2) return false
  if (to >= all.length) {
    composerNear(from)?.focus()
    return true
  }
  // Top of what is loaded: stay put; scrolling up there loads older messages, which can be walked to next.
  if (to < 0) {
    list.scrollTop = 0
    return true
  }
  return focusMessage(all[to])
}
