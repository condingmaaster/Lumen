// What a failed upload shows on its card. The gateway's own text for a server fault ("Etwas ist
// schiefgelaufen") reads like the sender did something wrong; for an upload it says what happened instead.

import { ApiError } from './api'

export function uploadErrorText(e: unknown): string {
  if (e instanceof ApiError && e.status >= 500) return 'Der Server konnte die Datei nicht speichern (nicht deine Schuld). Später nochmal versuchen.'
  if (e instanceof ApiError && e.code === 'network') return 'Keine Verbindung zum Server. Nochmal versuchen?'
  return e instanceof Error && e.message ? e.message : 'Hochladen fehlgeschlagen'
}

/** Whether another go may work: a server fault or no line yes, a refusal (too big, a limit until some time) no. */
export function uploadRetryable(e: unknown): boolean {
  if (!(e instanceof ApiError)) return true
  if ((e as { retryAt?: number | null }).retryAt) return false
  return e.code === 'network' || e.status >= 500 || e.status === 408 || e.status === 429
}

/** For `.catch` on any file upload (emoji, sticker, sound, profile picture): a server fault says so; anything else stays. */
export function rethrowUpload(e: unknown): never {
  throw e instanceof ApiError && e.status >= 500 ? new ApiError(e.code, uploadErrorText(e), e.status) : e
}
