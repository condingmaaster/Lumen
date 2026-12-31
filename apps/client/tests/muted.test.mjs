// Mutes and notification levels (lib/muted.ts) and settings (lib/prefs.ts): hostile stored values, expiry, other tabs.
import { test } from 'node:test'
import assert from 'node:assert/strict'

localStorage.setItem('lumen.muted', JSON.stringify(['a', 5, null, 'b']))
localStorage.setItem('lumen.mutedUntil', JSON.stringify({ a: 'soon', b: Date.now() + 60_000 }))
localStorage.setItem('lumen.notifyLevel', JSON.stringify(['all', 'none']))
const m = await import('../src/lib/muted.ts')

test('stored junk is dropped', () => {
  assert.deepEqual(m.useMuted.getState().ids, ['a', 'b'])
  assert.deepEqual(Object.keys(m.useMuted.getState().until), ['b'])
  assert.deepEqual(m.useNotifyLevel.getState().spaces, {})
  assert.equal(m.notifyLevel('x'), 'mentions')
})

test('a mute that ran out no longer counts', () => {
  m.muteFor('c', -1)
  assert.equal(m.isMuted('c'), false)
  m.muteFor('d', null)
  assert.equal(m.isMuted('d'), true)
  m.unmute('d')
  assert.equal(m.isMuted('d'), false)
})

test('another tab changes the lists: this one follows', () => {
  localStorage.setItem('lumen.muted', JSON.stringify(['z']))
  localStorage.setItem('lumen.mutedUntil', '{}')
  localStorage.setItem('lumen.notifyLevel.channels', JSON.stringify({ k: 'none', j: 'bogus' }))
  dispatchEvent(Object.assign(new Event('storage'), { key: 'lumen.muted' }))
  dispatchEvent(Object.assign(new Event('storage'), { key: 'lumen.notifyLevel.channels' }))
  assert.deepEqual(m.useMuted.getState().ids, ['z'])
  assert.equal(m.isMuted('z'), true)
  assert.deepEqual(m.useChannelNotify.getState().ids, { k: 'none' })
})

test('settings follow another tab instead of writing old values back', async () => {
  const { usePrefs } = await import('../src/lib/prefs.ts')
  usePrefs.getState().set({ sounds: true })
  localStorage.setItem('lumen.sounds', 'false')
  localStorage.setItem('lumen.notify.quietFrom', '"99:99"')
  dispatchEvent(Object.assign(new Event('storage'), { key: 'lumen.sounds' }))
  assert.equal(usePrefs.getState().sounds, false)
  assert.equal(usePrefs.getState().quietFrom, '22:00')
  usePrefs.getState().set({ hidePreview: true })
  assert.equal(localStorage.getItem('lumen.sounds'), 'false')
})

test('reading settings: wrong types fall back, other tabs are followed, reading mode stays per tab', async () => {
  localStorage.setItem('lumen.read.compact', '"ja"')
  localStorage.setItem('lumen.read.size', '"18"')
  const r = await import('../src/lib/reading.ts')
  assert.equal(r.useReading.getState().compact, false)
  assert.equal(r.useReading.getState().size, null)
  r.setReading(true)
  localStorage.setItem('lumen.read.compact', 'true')
  dispatchEvent(Object.assign(new Event('storage'), { key: 'lumen.read.compact' }))
  assert.equal(r.useReading.getState().compact, true)
  assert.equal(r.useReading.getState().reading, true)
})

test('lists changed in another tab are taken over (favourites, keywords, streamer mode keeps its own share state)', async () => {
  const { useFavorites } = await import('../src/lib/favorites.ts')
  const { useKeywords } = await import('../src/lib/keywords.ts')
  const { useStreamer, setStreamerSharing } = await import('../src/lib/streamer.ts')
  localStorage.setItem('lumen.favorites', JSON.stringify(['😀', 3]))
  localStorage.setItem('lumen.keywords', JSON.stringify([' Lumen ', 'lumen', 'mc']))
  setStreamerSharing(true)
  localStorage.setItem('lumen.streamer', JSON.stringify({ on: true }))
  for (const key of ['lumen.favorites', 'lumen.keywords', 'lumen.streamer']) dispatchEvent(Object.assign(new Event('storage'), { key }))
  assert.deepEqual(useFavorites.getState().ids, ['😀'])
  assert.equal(useKeywords.getState().words.length, 2)
  assert.equal(useStreamer.getState().on, true)
  assert.equal(useStreamer.getState().sharing, true)
})
