import { useEffect, useState } from 'react'
import { ApiError } from './api'
import { GATEWAY_URL } from './config'
import { accessTokenNow, isDemoMode, mediaUrl, rest } from './connection'
import type { Attachment } from './protocol'

export const MAX_ATTACHMENT_BYTES = 100 * 1024 * 1024
export const MAX_ATTACHMENTS = 10

export const isImage = (a: Pick<Attachment, 'content_type'>) => a.content_type.startsWith('image/')

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0).replace('.', ',')} KB`
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
}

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
  if (file.size > MAX_ATTACHMENT_BYTES) throw new ApiError('file_too_large', 'Dateien dürfen höchstens 100 MB groß sein.', 413)
  if (file.size === 0) throw new ApiError('empty_file', 'Die Datei ist leer.', 400)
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
      if (xhr.status === 201 && data) {
        // Keep the original locally right away, so our own upload never needs a download.
        remember((data as Attachment).id, file)
        resolve(data as Attachment)
      } else {
        const err = data as { error?: string; message?: string } | null
        reject(
          new ApiError(
            err?.error ?? `http_${xhr.status}`,
            err?.message ?? (xhr.status === 413 ? 'Die Datei ist zu groß (max. 100 MB).' : `Hochladen fehlgeschlagen (${xhr.status}).`),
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
function db(): Promise<IDBDatabase | null> {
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
  closeDb()
  await prev
  await deleteDb(dbName())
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
  const local = await recall(a.id)
  if (local) return local
  const url = mediaUrl(a.url)
  if (!url) return null
  const res = await fetch(url)
  if ([403, 404, 410].includes(res.status)) return null
  if (!res.ok) throw new Error(`http_${res.status}`)
  const blob = await res.blob()
  // The server only keeps files until every recipient has one: confirm once it's stored here.
  void remember(a.id, blob).then((ok) => ok && !isDemoMode() && rest('POST', `/attachments/${a.id}/received`).catch(() => {}))
  return blob
}

let persistAsked = false
let collecting = false

/**
 * Downloads every file waiting on the server for this account (called after connecting), so they
 * arrive even in chats nobody opens. This device's copy is then the only one: ask the browser not
 * to evict it.
 */
export async function collectWaitingAttachments() {
  if (collecting || isDemoMode()) return
  collecting = true
  try {
    if (!persistAsked) {
      persistAsked = true
      void navigator.storage?.persist?.().catch(() => false)
    }
    const list = await rest<Attachment[]>('GET', '/attachments/waiting')
    for (const a of list) await fetchAttachment(a).catch(() => null)
  } catch {
    /* offline or server busy: next connect tries again */
  } finally {
    collecting = false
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
