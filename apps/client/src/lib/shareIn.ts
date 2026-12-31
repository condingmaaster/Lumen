/**
 * Sharing into Lumen and out of it.
 *  In:  the phone's share menu (installed web app: public/sw.js keeps what was shared, the page opens with
 *       ?share=1; Android app: window.lumenShareIn), "Senden an Lumen" on the PC (desktop app: argv → IPC).
 *       Each ends in the "Teilen" picker (ForwardDialog), which sends it to the chosen chat.
 *  Out: "Teilen …" in the menus hands a picture or text to the system's share sheet (where there is one).
 */
import { openShareIn } from '../components/ForwardDialog'
import type { SharedIn } from '../components/ForwardDialog'
import { toast } from './toast'

const CACHE = 'lumen-share'

/** What the service worker kept from a share (see public/sw.js). */
async function fromCache(): Promise<SharedIn | null> {
  if (!('caches' in window)) return null
  const cache = await caches.open(CACHE)
  const meta = await cache.match('meta')
  if (!meta) return null
  const { text, files } = (await meta.json()) as { text: string; files: { key: string; name: string; type: string }[] }
  const out: File[] = []
  for (const f of files) {
    const r = await cache.match(f.key)
    if (r) out.push(new File([await r.blob()], f.name, { type: f.type }))
  }
  await caches.delete(CACHE)
  return { text, files: out }
}

/** Shared text, links and files from outside, as the apps hand them over. */
interface Incoming {
  text?: string
  /** Desktop app: the file's bytes. Android app: a URL the app itself serves. */
  files?: { name: string; type?: string; data?: ArrayBuffer | Uint8Array<ArrayBuffer>; url?: string }[]
  /** Too big or unreadable (desktop app). */
  skipped?: string[]
}

/** Files from the desktop come without a type: the usual ones by their ending (previews need it). */
const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg', pdf: 'application/pdf', txt: 'text/plain',
}
const typeOf = (name: string) => TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? ''

async function receive(p: Incoming) {
  if (p.skipped?.length) toast(`Zu groß oder nicht lesbar: ${p.skipped.join(', ')}`, { kind: 'error' })
  const files: File[] = []
  for (const f of p.files ?? []) {
    try {
      const body = f.data ?? (f.url ? await (await fetch(f.url)).blob() : null)
      if (body) files.push(new File([body], f.name, { type: f.type || (body instanceof Blob ? body.type : '') || typeOf(f.name) }))
    } catch {
      toast(`„${f.name}“ ließ sich nicht übernehmen.`, { kind: 'error' })
    }
  }
  const text = (p.text ?? '').trim()
  if (text || files.length) openShareIn({ text, files })
}

declare global {
  interface Window {
    /** Called by the Android app when something was shared to it. */
    lumenShareIn?: (p: Incoming) => void
    /** Called by the Android app when something new was shared while Lumen is open. */
    lumenSharePoke?: () => void
    LumenAndroid?: { takeShared?: () => string }
  }
}

/** Starts listening for shares after sign-in; returns the stop. */
export function startShareIn() {
  window.lumenShareIn = (p) => void receive(p)
  // Android app: what was shared to it waits there until asked for.
  const android = () => {
    let json = ''
    try {
      json = window.LumenAndroid?.takeShared?.() ?? ''
    } catch {
      /* older app without sharing */
    }
    let shared: Incoming | null = null
    try {
      shared = json ? (JSON.parse(json) as Incoming | null) : null
    } catch {
      /* broken hand-over: nothing to share */
    }
    if (shared && typeof shared === 'object') void receive(shared)
  }
  window.lumenSharePoke = android
  android()
  const desktop = (window as unknown as { lumenDesktop?: { onShareIn?: (cb: (p: Incoming) => void) => (() => void) | void } }).lumenDesktop
  const stopDesktop = desktop?.onShareIn?.((p) => void receive(p))
  const url = new URL(location.href)
  if (url.searchParams.has('share')) {
    url.searchParams.delete('share')
    history.replaceState(history.state, '', url)
    void fromCache()
      .then((s) => s && (s.text || s.files.length) && openShareIn(s))
      .catch(() => toast('Das Geteilte ließ sich nicht öffnen.', { kind: 'error' }))
  }
  return () => {
    stopDesktop?.()
    if (window.lumenSharePoke === android) delete window.lumenSharePoke
  }
}

/* ---------------------------------------------------------------- out */

/** The system share sheet can take this (files need their own check). */
export function canShareOut(files?: File[]) {
  if (typeof navigator.share !== 'function') return false
  if (!files) return true
  return typeof navigator.canShare === 'function' && navigator.canShare({ files })
}

/** Hands text or a file to the system's share sheet. Cancelling there is no error. */
export async function shareOut(data: { text?: string; title?: string; files?: File[] }) {
  try {
    await navigator.share(data)
  } catch (e) {
    if ((e as DOMException)?.name !== 'AbortError') toast('Teilen hat nicht geklappt.', { kind: 'error' })
  }
}
