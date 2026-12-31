import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ApiError } from '../src/lib/api.ts'
import { uploadErrorText } from '../src/lib/uploadError.ts'

test('a server fault on upload says it was the server, not the sender', () => {
  assert.match(uploadErrorText(new ApiError('internal', 'Etwas ist schiefgelaufen. Bitte versuche es später erneut.', 500)), /Server konnte die Datei nicht speichern/)
  assert.match(uploadErrorText(new ApiError('network', 'Server nicht erreichbar.', 0)), /Keine Verbindung/)
  assert.equal(uploadErrorText(new ApiError('too_large', 'Die Datei ist zu groß.', 413)), 'Die Datei ist zu groß.')
  assert.equal(uploadErrorText('kaputt'), 'Hochladen fehlgeschlagen')
})

test('only failures that may pass get a retry', async () => {
  const { uploadRetryable } = await import('../src/lib/uploadError.ts')
  assert.equal(uploadRetryable(new ApiError('internal', 'x', 500)), true)
  assert.equal(uploadRetryable(new ApiError('network', 'x', 0)), true)
  assert.equal(uploadRetryable(new ApiError('too_large', 'x', 413)), false)
  const limited = Object.assign(new ApiError('large_daily_limit', 'x', 429), { retryAt: Date.now() + 3600_000 })
  assert.equal(uploadRetryable(limited), false)
})

test('emoji, sticker, sound and profile uploads keep refusals but explain server faults', async () => {
  const { rethrowUpload } = await import('../src/lib/uploadError.ts')
  const refusal = new ApiError('bad_name', 'Der Name ist schon vergeben.', 409)
  assert.throws(() => rethrowUpload(refusal), (e) => e === refusal)
  assert.throws(() => rethrowUpload(new ApiError('internal', 'Etwas ist schiefgelaufen.', 500)), (e) => e instanceof ApiError && e.status === 500 && /Server konnte/.test(e.message))
})
