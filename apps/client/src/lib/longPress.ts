// Long press = right click on iPhone and iPad. Android browsers already send "contextmenu" for a long press;
// Safari on iOS does not, so the right-click menus (message, channel, server, category …) were out of reach there.
// A finger held still for half a second now sends that event to the element under it; when a menu took it,
// the tap that ends the press does not also click.

import { isIos } from './mobile'

const HOLD_MS = 500
const SLOP = 10

export function enableLongPress() {
  if (!isIos()) return
  let timer = 0
  let start: { x: number; y: number } | null = null
  let fired = false
  const cancel = () => {
    clearTimeout(timer)
    start = null
  }
  addEventListener(
    'touchstart',
    (e) => {
      cancel()
      fired = false
      const t = e.touches[0]
      const target = e.target as Element | null
      // Fields keep the system's own menu (select, paste).
      if (e.touches.length !== 1 || !target || target.closest('input, textarea, select, [contenteditable="true"]')) return
      start = { x: t.clientX, y: t.clientY }
      timer = window.setTimeout(() => {
        if (!start) return
        const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y, view: window })
        target.dispatchEvent(ev)
        start = null
        fired = ev.defaultPrevented
        if (fired) getSelection()?.removeAllRanges()
      }, HOLD_MS)
    },
    { capture: true, passive: true },
  )
  addEventListener(
    'touchmove',
    (e) => {
      const t = e.touches[0]
      if (start && t && Math.hypot(t.clientX - start.x, t.clientY - start.y) > SLOP) cancel()
    },
    { capture: true, passive: true },
  )
  addEventListener(
    'touchend',
    (e) => {
      cancel()
      if (fired) e.preventDefault()
      fired = false
    },
    { capture: true, passive: false },
  )
  addEventListener('touchcancel', cancel, { capture: true, passive: true })
}
