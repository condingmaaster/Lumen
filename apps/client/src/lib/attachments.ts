import { useEffect, useState } from 'react'
import { ApiError } from './api'
import { GATEWAY_URL } from './config'
import { accessTokenNow, isDemoMode, mediaUrl } from './connection'
import type { Attachment } from './protocol'

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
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
  if (file.size > MAX_ATTACHMENT_BYTES) throw new ApiError('file_too_large', 'Dateien dürfen höchstens 25 MB groß sein.', 413)
  if (file.size === 0) throw new ApiError('empty_file', 'Die Datei ist leer.', 400)
  const size = await imageSize(file)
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
            err?.message ?? (xhr.status === 413 ? 'Die Datei ist zu groß (max. 25 MB).' : `Hochladen fehlgeschlagen (${xhr.status}).`),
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

const DB_NAME = 'lumen-attachments'
const STORE = 'files'
/** Local copies older than this are dropped on start (messages are gone by then anyway). */
const LOCAL_TTL_MS = 90 * 24 * 60 * 60 * 1000

let dbPromise: Promise<IDBDatabase | null> | null = null
function db(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => {
        resolve(req.result)
        void prune(req.result)
      }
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

async function prune(d: IDBDatabase) {
  const cutoff = Date.now() - LOCAL_TTL_MS
  try {
    const req = d.transaction(STORE, 'readwrite').objectStore(STORE).openCursor()
    req.onsuccess = () => {
      const cur = req.result
      if (!cur) return
      if ((cur.value as Entry).at < cutoff) cur.delete()
      cur.continue()
    }
  } catch {
    /* ignore */
  }
}

async function remember(id: string, blob: Blob) {
  const d = await db()
  if (d) await tx(d, 'readwrite', (s) => s.put({ blob, at: Date.now() } satisfies Entry, id))
}

async function recall(id: string): Promise<Blob | null> {
  const d = await db()
  if (!d) return null
  const e = (await tx(d, 'readonly', (s) => s.get(id))) as Entry | undefined
  return e?.blob ?? null
}

/** Deletes every local attachment copy on this device. */
export async function clearAttachmentCopies() {
  const d = await db()
  d?.close()
  dbPromise = null
  urls.clear()
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(DB_NAME)
      req.onsuccess = req.onerror = req.onblocked = () => resolve()
    } catch {
      resolve()
    }
  })
}

/** Drops local copies (message deleted). */
export async function forgetAttachments(ids: string[]) {
  const d = await db()
  if (d) for (const id of ids) await tx(d, 'readwrite', (s) => s.delete(id))
}

/** Local copy first, then the server (and keep a copy). `null` = expired everywhere. */
export async function fetchAttachment(a: Attachment): Promise<Blob | null> {
  const local = await recall(a.id)
  if (local) return local
  const url = mediaUrl(a.url)
  if (!url) return null
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const blob = await res.blob()
    void remember(a.id, blob)
    return blob
  } catch {
    return null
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
    p.then((u) => u === null && urls.delete(a.id))
    urls.set(a.id, p)
  }
  return p
}

/** Displayable URL for an image attachment, served from the local copy when there is one. */
export function useAttachmentSrc(a: Attachment): Src {
  const [src, setSrc] = useState<Src>({ state: 'loading' })
  useEffect(() => {
    let live = true
    void objectUrl(a).then((url) => live && setSrc(url ? { state: 'ready', url } : { state: 'expired' }))
    return () => {
      live = false
    }
  }, [a])
  return src
}

/** Saves a file to disk through the browser's download (Electron asks where to save). */
export async function downloadAttachment(a: Attachment): Promise<boolean> {
  const url = await objectUrl(a)
  if (!url) return false
  const link = document.createElement('a')
  link.href = url
  link.download = a.filename
  document.body.append(link)
  link.click()
  link.remove()
  return true
}
