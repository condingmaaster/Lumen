import { useEffect, useState } from 'react'
import { ApiError } from './api'
import { GATEWAY_URL } from './config'
import { accessTokenNow, isDemoMode, mediaUrl, rest } from './connection'
import type { Attachment } from './protocol'
import { load, save } from './storage'

export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024
/** Files above MAX_ATTACHMENT_BYTES are "large": chunked upload, 24 h on the server (see uploadLarge). */
export const MAX_LARGE_BYTES = 5 * 1024 * 1024 * 1024
export const MAX_ATTACHMENTS = 10

export const isImage = (a: Pick<Attachment, 'content_type' | 'large'>) => !a.large && a.content_type.startsWith('image/')

// The server hands out everything but pictures as plain downloads (no media type), so videos and sounds are
// told apart by their file name.
const MEDIA: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/mp4',
  weba: 'audio/webm',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  oga: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
}
/** The playable media type of a file, from its name ('' when it is none). */
export const mediaType = (filename: string): string => MEDIA[/\.([a-z0-9]{2,4})$/i.exec(filename)?.[1].toLowerCase() ?? ''] ?? ''

/** Discord's spoiler marker: a picture whose file name starts with it stays hidden until clicked. */
export const SPOILER = 'SPOILER_'
export const isSpoiler = (filename: string) => filename.startsWith(SPOILER)

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  // Just under the next unit rounds up to it: 1023,9 KB would read "1024 KB".
  if (bytes < 1024 * 1023.5) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0).replace('.', ',')} KB`
  if (bytes < 1024 * 1024 * 1023.95) return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2).replace('.', ',')} GB`
}

/** "noch 17 Std." / "noch 25 Min." until `at` (unix ms), or null once it passed. */
export function formatRemaining(at: number, now = Date.now()) {
  const ms = at - now
  if (ms <= 0) return null
  const h = Math.floor(ms / 3_600_000)
  if (h >= 1) return `noch ${h} Std.`
  return `noch ${Math.max(1, Math.ceil(ms / 60_000))} Min.`
}

/** "angekommen bei 2/3" (DMs/groups) or "3× heruntergeladen" (space channels, no member list). */
export function deliveryText(a: Attachment) {
  const n = a.delivered ?? 0
  return a.recipients !== undefined ? `angekommen bei ${n}/${a.recipients}` : n === 1 ? '1× heruntergeladen' : `${n}× heruntergeladen`
}

/** A large file can no longer be downloaded (gone from the server or past its expiry). */
export const largeGone = (a: Attachment, now = Date.now()) => !!a.gone || (a.expires_at !== undefined && a.expires_at <= now)

async function imageSize(file: File): Promise<{ width: number; height: number } | null> {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return null
  try {
    const bmp = await createImageBitmap(file)
    const size = { width: bmp.width, height: bmp.height }
    bmp.close()
    return size
  } catch {
    return null
  }
}

/** Uploads a file to a channel; it stays pending until a message sends its id. */
export async function uploadAttachment(
  channelId: string,
  file: File,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<Attachment> {
  if (file.size > MAX_LARGE_BYTES) throw new ApiError('file_too_large', 'Dateien dürfen höchstens 5 GB groß sein.', 413)
  if (file.size === 0) throw new ApiError('empty_file', 'Die Datei ist leer.', 400)
  if (file.size > MAX_ATTACHMENT_BYTES && !isDemoMode()) return uploadLarge(channelId, file, onProgress, signal)
  const size = await imageSize(file)
  signal.throwIfAborted()
  if (isDemoMode()) {
    onProgress(1)
    const id = crypto.randomUUID()
    const url = URL.createObjectURL(file)
    remember(id, file)
    return {
      id,
      filename: file.name || 'datei',
      content_type: size ? file.type : 'application/octet-stream',
      size: file.size,
      width: size?.width ?? null,
      height: size?.height ?? null,
      url,
    }
  }
  const token = await accessTokenNow()
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${GATEWAY_URL}/channels/${channelId}/attachments`)
    if (token) xhr.setRequestHeader('authorization', `Bearer ${token}`)
    xhr.setRequestHeader('x-filename', encodeURIComponent(file.name || 'datei'))
    if (size) {
      xhr.setRequestHeader('x-width', String(size.width))
      xhr.setRequestHeader('x-height', String(size.height))
    }
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
    xhr.onload = () => {
      let data: { error?: string; message?: string } | Attachment | null = null
      try {
        data = JSON.parse(xhr.responseText)
      } catch {
        /* not json */
      }
      // A 201 without a usable attachment would break the message it goes into.
      const ok = (d: unknown): d is Attachment => !!d && typeof d === 'object' && ['id', 'filename', 'content_type', 'url'].every((k) => typeof (d as Record<string, unknown>)[k] === 'string')
      if (xhr.status === 201 && ok(data)) {
        // Keep the original locally right away, so our own upload never needs a download.
        remember(data.id, file)
        resolve(data)
      } else {
        const err = data as { error?: string; message?: string } | null
        reject(
          new ApiError(
            err?.error ?? `http_${xhr.status}`,
            err?.message ?? (xhr.status === 413 ? 'Die Datei ist zu groß für den Server.' : `Hochladen fehlgeschlagen (${xhr.status}).`),
            xhr.status,
          ),
        )
      }
    }
    xhr.onerror = () => reject(new ApiError('network', 'Server nicht erreichbar.', 0))
    xhr.onabort = () => reject(new ApiError('aborted', 'Abgebrochen.', 0))
    signal.addEventListener('abort', () => xhr.abort())
    xhr.send(file)
  })
}

// ---- local copy (IndexedDB) -------------------------------------------------------------------
// The server drops files after 7 days; the copy here keeps them visible on this device.
// IndexedDB instead of the Cache API because the desktop app runs from file://.

const LEGACY_DB = 'lumen-attachments'
const STORE = 'files'

/** One database per account, like the message history: switching accounts never mixes copies. */
let owner = ''
const dbName = () => `lumen-attachments-${owner}`

let dbPromise: Promise<IDBDatabase | null> | null = null
// While the copies are being deleted nothing may open the database again (that would block the delete).
let clearing = false
function db(): Promise<IDBDatabase | null> {
  if (clearing) return Promise.resolve(null)
  dbPromise ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(dbName(), 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

interface Entry {
  blob: Blob
  at: number
}

function tx<T>(d: IDBDatabase, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    try {
      const req = run(d.transaction(STORE, mode).objectStore(STORE))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(undefined)
    } catch {
      resolve(undefined)
    }
  })
}

/** True once the copy is safely stored on this device. */
async function remember(id: string, blob: Blob): Promise<boolean> {
  const d = await db()
  if (!d) return false
  return (await tx(d, 'readwrite', (s) => s.put({ blob, at: Date.now() } satisfies Entry, id))) !== undefined
}

async function recall(id: string): Promise<Blob | null> {
  const d = await db()
  if (!d) return null
  const e = (await tx(d, 'readonly', (s) => s.get(id))) as Entry | undefined
  return e?.blob ?? null
}

function deleteDb(name: string) {
  return new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name)
      req.onsuccess = req.onerror = req.onblocked = () => resolve()
    } catch {
      resolve()
    }
  })
}

/** Synchronous, so no lookup in between can still reach the old database. */
function closeDb() {
  const prev = dbPromise
  dbPromise = null
  void prev?.then((d) => d?.close())
  for (const p of urls.values()) void p.then((u) => u && URL.revokeObjectURL(u), () => {})
  urls.clear()
}

/** Switches the local copies to this account's database (called on login). */
export function setAttachmentOwner(userId: string) {
  if (userId === owner) return
  closeDb()
  owner = userId
  // Copies from before they were kept per account can't be told apart.
  void deleteDb(LEGACY_DB)
}

/** Deletes this account's local attachment copies on this device. */
export async function clearAttachmentCopies() {
  const prev = dbPromise
  clearing = true
  try {
    closeDb()
    await prev
    await deleteDb(dbName())
  } finally {
    clearing = false
  }
}

/** Drops local copies (message deleted). */
export async function forgetAttachments(ids: string[]) {
  const d = await db()
  if (d) for (const id of ids) await tx(d, 'readwrite', (s) => s.delete(id))
}

/**
 * Local copy first, then the server (and keep a copy). `null` = gone everywhere;
 * throws when the server can't be reached right now.
 */
export async function fetchAttachment(a: Attachment): Promise<Blob | null> {
  // Large files never go through memory or IndexedDB (see downloadLarge).
  if (a.large) return null
  const who = owner
  const local = await recall(a.id)
  if (local) return local
  const url = mediaUrl(a.url)
  if (!url) return null
  const res = await fetch(url)
  if ([403, 404, 410].includes(res.status)) return null
  if (!res.ok) throw new Error(`http_${res.status}`)
  const blob = await res.blob()
  // Signed into another account meanwhile: the file is neither kept in that account's copies nor confirmed by it.
  if (who !== owner) return blob
  // The server only keeps files until every recipient has one: confirm once it's stored here.
  void remember(a.id, blob).then((ok) => ok && !isDemoMode() && rest('POST', `/attachments/${a.id}/received`).catch(() => {}))
  return blob
}

let persistAsked = false
/** The account whose waiting files are being collected right now. */
let collecting: string | null = null

/**
 * Downloads every file waiting on the server for this account (called after connecting), so they
 * arrive even in chats nobody opens. This device's copy is then the only one: ask the browser not
 * to evict it.
 */
export async function collectWaitingAttachments() {
  if (collecting === owner || isDemoMode()) return
  const who = owner
  collecting = who
  try {
    if (!persistAsked) {
      persistAsked = true
      void navigator.storage?.persist?.().catch(() => false)
    }
    const list = await rest<Attachment[]>('GET', '/attachments/waiting')
    for (const a of list) {
      if (owner !== who) break
      await fetchAttachment(a).catch(() => null)
    }
  } catch {
    /* offline or server busy: next connect tries again */
  } finally {
    if (collecting === who) collecting = null
  }
}

type Src = { state: 'loading' } | { state: 'ready'; url: string } | { state: 'expired' }

const urls = new Map<string, Promise<string | null>>()
/** One object URL per attachment for the whole session (images re-render often). */
function objectUrl(a: Attachment): Promise<string | null> {
  if (a.url.startsWith('blob:')) return Promise.resolve(a.url)
  let p = urls.get(a.id)
  if (!p) {
    p = fetchAttachment(a).then((b) => (b ? URL.createObjectURL(b) : null))
    // Don't cache misses or failures: a later render may find it (back online, new local copy).
    p.then(
      (u) => u === null && urls.delete(a.id),
      () => urls.delete(a.id),
    )
    urls.set(a.id, p)
  }
  return p
}

/**
 * Displayable URL for an image attachment, served from the local copy when there is one.
 * Stays "loading" while the server is unreachable and retries, instead of calling it expired.
 */
export function useAttachmentSrc(a: Attachment): Src {
  const [src, setSrc] = useState<{ id: string; src: Src } | null>(null)
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let wait = 5000
    const load = () => {
      clearTimeout(timer)
      objectUrl(a).then(
        (url) => live && setSrc({ id: a.id, src: url ? { state: 'ready', url } : { state: 'expired' } }),
        () => {
          if (!live) return
          timer = setTimeout(load, wait)
          wait = Math.min(wait * 2, 60_000)
        },
      )
    }
    load()
    addEventListener('online', load)
    return () => {
      live = false
      clearTimeout(timer)
      removeEventListener('online', load)
    }
  }, [a])
  return src?.id === a.id ? src.src : { state: 'loading' }
}

/** Saves a file to disk through the browser's download (Electron asks where to save). */
export async function downloadAttachment(a: Attachment): Promise<'ok' | 'expired' | 'offline'> {
  const url = await objectUrl(a).catch(() => undefined)
  if (url === undefined) return 'offline'
  if (!url) return 'expired'
  const link = document.createElement('a')
  link.href = url
  link.download = a.filename
  document.body.append(link)
  link.click()
  link.remove()
  return 'ok'
}

// ---- large files (> 100 MB, up to 5 GB) ---------------------------------------------------------
// Uploaded in chunks with a SHA-256 per chunk; an interrupted upload resumes where the server's
// copy ends. The server keeps the file for 24 hours at most; recipients download it on demand,
// straight to disk.

/** The gateway refused a large upload; `retryAt` (unix ms) for the daily limit. */
export class LargeUploadError extends ApiError {
  readonly retryAt: number | null
  constructor(code: string, message: string, status: number, retryAt: number | null = null) {
    super(code, message, status)
    this.retryAt = retryAt
  }
}

interface UploadSession {
  id: string
  size: number
  chunk_size: number
  received: number
}

interface CallInit {
  body?: BodyInit
  json?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
}

async function call<T>(method: string, path: string, init: CallInit = {}): Promise<T> {
  const token = await accessTokenNow()
  const headers: Record<string, string> = { ...init.headers }
  if (token) headers.authorization = `Bearer ${token}`
  if (init.json !== undefined) headers['content-type'] = 'application/json'
  let res: Response
  try {
    res = await fetch(GATEWAY_URL + path, {
      method,
      headers,
      body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
      signal: init.signal,
    })
  } catch {
    init.signal?.throwIfAborted()
    throw new ApiError('network', 'Server nicht erreichbar.', 0)
  }
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    throw new LargeUploadError(
      data?.error ?? `http_${res.status}`,
      data?.message ?? `Fehler ${res.status}`,
      res.status,
      typeof data?.retry_at === 'number' ? data.retry_at : null,
    )
  }
  return data as T
}

async function sha256Hex(buf: ArrayBuffer) {
  if (!crypto.subtle) throw new ApiError('no_crypto', 'Dieses Gerät kann die Datei nicht prüfen (unsichere Verbindung).', 400)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buf))
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Waits `ms`, or less when the device comes back online. */
const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      removeEventListener('online', done)
      signal.removeEventListener('abort', abort)
    }
    const done = () => {
      cleanup()
      resolve()
    }
    const abort = () => {
      cleanup()
      reject(signal.reason)
    }
    const timer = setTimeout(done, ms)
    addEventListener('online', done)
    signal.addEventListener('abort', abort)
  })

/** Problems worth retrying (network, server restarting); everything else is final. */
const transient = (e: unknown) =>
  e instanceof ApiError &&
  (e.status === 0 ||
    (e.status >= 500 && e.status !== 507) ||
    ['upload_busy', 'chunk_corrupt', 'too_many_parallel_uploads', 'rate_limited'].includes(e.code))

/** Consecutive failed attempts before giving up (with backoff up to 30 s: roughly 15 minutes). */
const MAX_FAILURES = 30

/** Chunked upload of a large file. Survives network drops (resumes from the server's state). */
async function uploadLarge(channelId: string, file: File, onProgress: (fraction: number) => void, signal: AbortSignal): Promise<Attachment> {
  signal.throwIfAborted()
  // Not cut off by the signal: a session the server already opened would hold a slot for an hour, unseen.
  const session = await call<UploadSession>('POST', `/channels/${channelId}/uploads`, {
    json: { filename: file.name || 'datei', size: file.size },
  })
  // Abandoned uploads free their slot right away (the server drops idle ones after an hour anyway).
  const cancel = () => void call('DELETE', `/uploads/${session.id}`).catch(() => {})
  if (signal.aborted) {
    cancel()
    signal.throwIfAborted()
  }
  signal.addEventListener('abort', cancel)
  const status = async () => (await call<UploadSession>('GET', `/uploads/${session.id}`, { signal })).received
  try {
    let received = session.received
    let failures = 0
    onProgress(received / file.size)
    while (received < file.size) {
      signal.throwIfAborted()
      const end = Math.min(received + session.chunk_size, file.size)
      try {
        const buf = await file.slice(received, end).arrayBuffer()
        const hash = await sha256Hex(buf)
        const r = await call<{ received: number }>('PUT', `/uploads/${session.id}?offset=${received}`, {
          body: buf,
          headers: { 'content-type': 'application/octet-stream', 'x-chunk-sha256': hash },
          signal,
        })
        received = r.received
        failures = 0
        onProgress(received / file.size)
      } catch (e) {
        signal.throwIfAborted()
        if (e instanceof ApiError && e.code === 'wrong_offset') {
          // A reply got lost on the way: continue from the server's state.
          try {
            received = await status()
          } catch (e2) {
            signal.throwIfAborted()
            if (!transient(e2) || ++failures > MAX_FAILURES) throw e2
            await pause(Math.min(1000 * 2 ** Math.min(failures, 5), 30_000), signal)
          }
          continue
        }
        if (!transient(e) || ++failures > MAX_FAILURES) throw e
        await pause(Math.min(1000 * 2 ** Math.min(failures, 5), 30_000), signal)
        try {
          received = await status()
        } catch (e2) {
          signal.throwIfAborted()
          if (!transient(e2)) throw e2
        }
      }
    }
    // The server re-reads the whole file to check it.
    for (let attempt = 0; ; attempt++) {
      try {
        const att = await call<Attachment>('POST', `/uploads/${session.id}/finish`, { signal })
        signal.removeEventListener('abort', cancel)
        rememberLocalCopy(att.id, file)
        return att
      } catch (e) {
        signal.throwIfAborted()
        if (!transient(e) || attempt >= 5) throw e
        await pause(3000, signal)
      }
    }
  } catch (e) {
    signal.removeEventListener('abort', cancel)
    if (!(e instanceof ApiError && e.code === 'upload_not_found')) cancel()
    throw e
  }
}

export interface StoredLargeFile {
  attachment: Attachment
  channel_id: string
  message_id: string | null
  created_at: number
  /** Every recipient of the DM/group has it: deleting loses nothing. */
  delivered_to_all: boolean
}

export interface StoredLargeFiles {
  files: StoredLargeFile[]
  uploads_in_progress: number
  max_files: number
}

/** My large files on the server right now (for the "delete some?" dialog). */
export const listLargeFiles = () => rest<StoredLargeFiles>('GET', '/attachments/large')

/** Deletes one of my large files from the server at once. */
export const deleteLargeFile = (id: string) => rest<void>('DELETE', `/attachments/${id}`)

interface DownloadEvent {
  id: string
  state: string
  received: number
  total: number
}

interface DesktopDownloads {
  start: (url: string, filename: string, attachmentId: string) => Promise<{ ok: boolean; id?: string }>
  onEvent: (cb: (e: DownloadEvent) => void) => () => void
  rememberSent?: (attachmentId: string, file: File) => Promise<void>
  local?: (attachmentId: string) => Promise<{ name: string } | null>
  open?: (attachmentId: string) => Promise<boolean>
  reveal?: (attachmentId: string) => Promise<boolean>
}

const desktopDownloads = () => (window as unknown as { lumenDesktop?: { downloads?: DesktopDownloads } }).lumenDesktop?.downloads

export type LargeDownloadResult = 'ok' | 'expired' | 'offline' | 'canceled'

// Large files this device has (sent from here, or downloaded here), so the chat keeps showing them
// as files after the server dropped them. The desktop app also knows where they are on disk.
const LOCAL_KEY = 'lumen.largeLocal'
type LocalHow = 'sent' | 'saved'
const localCopies: Record<string, LocalHow> = (() => {
  const v = load<unknown>(LOCAL_KEY, {})
  return v && typeof v === 'object' ? (v as Record<string, LocalHow>) : {}
})()
function markLocal(id: string, how: LocalHow) {
  localCopies[id] = how
  save(LOCAL_KEY, localCopies)
}

function rememberLocalCopy(id: string, file: File) {
  markLocal(id, 'sent')
  void desktopDownloads()?.rememberSent?.(id, file).catch(() => {})
}

/** Where this device's copy of a large file is: on disk (desktop, still there), or just "sent/saved here". */
export type LocalCopy = { how: LocalHow; desktop: boolean } | null

export async function localCopy(a: Attachment): Promise<LocalCopy> {
  const bridge = desktopDownloads()
  if (bridge?.local) {
    const found = await bridge.local(a.id).catch(() => null)
    return found ? { how: localCopies[a.id] ?? 'saved', desktop: true } : null
  }
  const how = localCopies[a.id]
  return how ? { how, desktop: false } : null
}

export const openLocalCopy = (a: Attachment) => desktopDownloads()?.open?.(a.id) ?? Promise.resolve(false)
export const revealLocalCopy = (a: Attachment) => desktopDownloads()?.reveal?.(a.id) ?? Promise.resolve(false)

/**
 * Downloads a large file. Desktop app: straight into the chosen file, with progress. Browser: a
 * normal download (the browser shows progress). The server counts it as delivered once the last
 * byte went out.
 */
export async function downloadLarge(a: Attachment, onProgress?: (fraction: number) => void): Promise<LargeDownloadResult> {
  if (largeGone(a)) return 'expired'
  let url: string
  try {
    url = (await rest<{ url: string }>('POST', `/attachments/${a.id}/download`)).url
  } catch (e) {
    return e instanceof ApiError && e.status === 404 ? 'expired' : 'offline'
  }
  const abs = mediaUrl(url)!
  const bridge = desktopDownloads()
  if (bridge) {
    return new Promise((resolve) => {
      let id: string | undefined
      const early: DownloadEvent[] = []
      const handle = (e: DownloadEvent) => {
        if (e.state === 'progressing') onProgress?.(e.total > 0 ? e.received / e.total : 0)
        else if (e.state === 'completed') {
          markLocal(a.id, 'saved')
          finish('ok')
        }
        else if (e.state === 'cancelled') finish('canceled')
        else if (e.state === 'interrupted') finish('offline')
      }
      const off = bridge.onEvent((e) => {
        if (id === undefined) early.push(e)
        else if (e.id === id) handle(e)
      })
      const finish = (r: LargeDownloadResult) => {
        off()
        resolve(r)
      }
      bridge.start(abs, a.filename, a.id).then(
        (r) => {
          if (!r.ok || !r.id) return finish('canceled')
          id = r.id
          early.filter((e) => e.id === id).forEach(handle)
        },
        () => finish('offline'),
      )
    })
  }
  // Content-Disposition: attachment makes this a download, not a navigation.
  const link = document.createElement('a')
  link.href = abs
  link.rel = 'noopener'
  document.body.append(link)
  link.click()
  link.remove()
  markLocal(a.id, 'saved')
  return 'ok'
}
