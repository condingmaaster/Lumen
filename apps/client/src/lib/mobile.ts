// Phone layout + home-screen app helpers. Below 768px the client shows one pane at a time
// (list or main view), like Discord's mobile app.

import { useSyncExternalStore } from 'react'

const phone = window.matchMedia('(max-width: 767px)')

export const isMobile = () => phone.matches

/** Phone layout, or a touch screen as the main pointer (tablets): on-screen keyboards may not send Enter. */
const coarse = window.matchMedia('(pointer: coarse)')
export const needsSendButton = () => phone.matches || coarse.matches

/** needsSendButton() as a hook: follows the window crossing the phone width and pointer changes. */
export function useNeedsSendButton() {
  return useSyncExternalStore((cb) => {
    phone.addEventListener('change', cb)
    coarse.addEventListener('change', cb)
    return () => {
      phone.removeEventListener('change', cb)
      coarse.removeEventListener('change', cb)
    }
  }, needsSendButton)
}

export function useIsMobile() {
  return useSyncExternalStore(
    (cb) => {
      phone.addEventListener('change', cb)
      return () => phone.removeEventListener('change', cb)
    },
    isMobile,
  )
}

// Between the phone layout and the desktop member column (1061px+) the list opens as a drawer.
const mid = window.matchMedia('(min-width: 768px) and (max-width: 1060px)')

export const isMidWidth = () => mid.matches

export function useIsMidWidth() {
  return useSyncExternalStore(
    (cb) => {
      mid.addEventListener('change', cb)
      return () => mid.removeEventListener('change', cb)
    },
    isMidWidth,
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

type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let installPrompt: InstallPromptEvent | null = null
const installListeners = new Set<() => void>()
const notifyInstall = () => installListeners.forEach((l) => l())

/** Chrome/Edge on Android fire this once the app is installable; keep it for our own button. */
export function captureInstallPrompt() {
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    installPrompt = e as InstallPromptEvent
    notifyInstall()
  })
  addEventListener('appinstalled', () => {
    installPrompt = null
    notifyInstall()
  })
}

export const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

/** What the phone can do to install Lumen: the browser's own dialog, Apple's share-sheet route, or nothing. */
export function useInstallOffer(): 'prompt' | 'ios' | null {
  const hasPrompt = useSyncExternalStore(
    (cb) => {
      installListeners.add(cb)
      return () => installListeners.delete(cb)
    },
    () => installPrompt != null,
  )
  if (isStandalone() || !isMobile()) return null
  if (hasPrompt) return 'prompt'
  return isIos() ? 'ios' : null
}

export async function promptInstall() {
  const p = installPrompt
  if (!p) return
  await p.prompt()
  await p.userChoice.catch(() => null)
  installPrompt = null
  notifyInstall()
}
