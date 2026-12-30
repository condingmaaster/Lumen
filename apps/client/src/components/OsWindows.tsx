// Multi-screen (lib/osWindows): each chat pulled out of Lumen is drawn into its own window from here, so it
// shares Lumen's connection, sign-in and state. The window gets Lumen's look (stylesheets, theme), closes
// with its X, and pulled back onto Lumen it turns into a floating window there again.

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { backIntoLumen, dress, dropOsWindow, noteBox, useOsWindows } from '../lib/osWindows'
import type { OsWindow } from '../lib/osWindows'
import { useStore } from '../lib/store'
import { DockBody } from './DockBody'
import { chatNameOf } from './dockParts'
import { PortalHome } from './Overlay'

export function OsWindowLayer() {
  const wins = useOsWindows((s) => s.wins)
  return (
    <>
      {wins.map((w) => (
        <OsWindowBody key={w.channelId} w={w} />
      ))}
    </>
  )
}

/** How much of `a` lies inside `b` (0 … 1). */
function overlap(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  return (w * h) / Math.max(1, a.w * a.h)
}

function OsWindowBody({ w }: { w: OsWindow }) {
  const [home, setHome] = useState<HTMLElement | null>(null)
  const name = useStore((s) => chatNameOf(s, w).name)

  useEffect(() => {
    const { win } = w
    const doc = win.document
    const undress = dress(doc)
    const root = doc.createElement('div')
    root.className = 'lm-oswin'
    doc.body.replaceChildren(root)
    setHome(root)
    // Closed by its X (or the system): the chat is simply gone, like closing a floating window.
    const gone = () => dropOsWindow(w.channelId)
    win.addEventListener('pagehide', gone)
    const closedCheck = setInterval(() => win.closed && gone(), 1000)

    // Pulled back onto Lumen: moved by hand, then held still mostly over Lumen's window.
    const start = { x: win.screenX, y: win.screenY }
    let moved = false
    let still = 0
    let last = { ...start }
    const track = setInterval(() => {
      if (win.closed) return
      const now = { x: win.screenX, y: win.screenY }
      noteBox(w.channelId, { left: now.x, top: now.y, width: win.innerWidth, height: win.innerHeight })
      if (now.x !== last.x || now.y !== last.y) {
        if (Math.hypot(now.x - start.x, now.y - start.y) > 24) moved = true
        last = now
        still = 0
        return
      }
      if (!moved || ++still < 2) return
      const me = { x: now.x, y: now.y, w: win.outerWidth, h: win.outerHeight }
      const lumen = { x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight }
      if (overlap(me, lumen) < 0.6) return
      // Where it is now, in Lumen's page (popChat takes the point it is held at: 120 in, 18 down its title bar).
      const bars = Math.max(0, window.outerHeight - window.innerHeight)
      backIntoLumen(w.channelId, { x: now.x - window.screenX + 120, y: Math.max(26, now.y - window.screenY - bars + 18) })
    }, 200)

    return () => {
      clearInterval(closedCheck)
      clearInterval(track)
      win.removeEventListener('pagehide', gone)
      undress()
    }
  }, [w])

  useEffect(() => {
    if (!w.win.closed) w.win.document.title = `${name} – Lumen`
  }, [w, name])

  if (!home) return null
  return createPortal(
    <PortalHome.Provider value={home}>
      <div className="lm-oswin-body lm-dockpanel">
        <DockBody chat={w} />
      </div>
    </PortalHome.Provider>,
    home,
  )
}
