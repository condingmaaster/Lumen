// Phone layout + home-screen app helpers. Below 768px the client shows one pane at a time
// (list or main view), like Discord's mobile app.

import { useSyncExternalStore } from 'react'

const phone = window.matchMedia('(max-width: 767px)')

export const isMobile = () => phone.matches

export function useIsMobile() {
  return useSyncExternalStore(
    (cb) => {
      phone.addEventListener('change', cb)
      return () => phone.removeEventListener('change', cb)
    },
    isMobile,
  )
}

/** Started from the home screen ("Zum Home-Bildschirm") instead of a browser tab. */
export const isStandalone = () =>
  (navigator as Navigator & { standalone?: boolean }).standalone === true ||
  window.matchMedia('(display-mode: standalone)').matches

/** iOS has no screen capture in the browser. */
export const canShareScreen = () => typeof navigator.mediaDevices?.getDisplayMedia === 'function'

/**
 * iOS keeps the layout viewport full height when the keyboard opens and pans the page instead.
 * Track the visible height so the composer sits right above the keyboard.
 */
export function trackViewport() {
  const vv = window.visualViewport
  if (!vv) return
  const root = document.documentElement
  const apply = () => {
    root.style.setProperty('--lm-vh', `${vv.height}px`)
    root.classList.toggle('lm-keyboard', vv.height < window.innerHeight - 120)
    if (isMobile() && window.scrollY) window.scrollTo(0, 0)
  }
  vv.addEventListener('resize', apply)
  vv.addEventListener('scroll', apply)
  apply()
}
