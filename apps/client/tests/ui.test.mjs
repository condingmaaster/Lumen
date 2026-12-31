// The saved view (lib/ui.ts): junk from storage opens the friends page instead of breaking the start.
import { test } from 'node:test'
import assert from 'node:assert/strict'

localStorage.setItem('lumen.view', JSON.stringify({ kind: 'space', spaceId: 7 }))
localStorage.setItem('lumen.lastChannel', 'null')
const { useUi } = await import('../src/lib/ui.ts')

test('a broken saved view and channel memory fall back', () => {
  assert.deepEqual(useUi.getState().view, { kind: 'home', dmId: null })
  assert.deepEqual(useUi.getState().lastChannel, {})
})

test('load(): a stored null or another kind than the fallback gives the fallback', async () => {
  const { load } = await import('../src/lib/storage.ts')
  localStorage.setItem('t.a', 'null')
  localStorage.setItem('t.b', '"text"')
  localStorage.setItem('t.c', '[1]')
  assert.deepEqual(load('t.a', {}), {})
  assert.equal(load('t.b', 0), 0)
  assert.equal(load('t.b', ''), 'text')
  assert.deepEqual(load('t.c', {}), [1])
  assert.equal(load('t.a', null), null)
  assert.equal(load('t.b', null), 'text')
})

test('12-hour clock: times and event cards follow the setting', async () => {
  const r = await import('../src/lib/reading.ts')
  const t = await import('../src/lib/timestamps.ts')
  const ev = await import('../src/lib/events.ts')
  const at = new Date(2026, 11, 24, 19, 5).getTime()
  try {
    r.setClock12(true)
    assert.equal(t.formatTime(at, 't'), '7:05 PM')
    assert.equal(t.formatTime(at, 'T'), '7:05:00 PM')
    assert.ok(!ev.whenOf(at, at).endsWith('Uhr'))
    r.setClock12(false)
    assert.equal(t.formatTime(at, 't'), '19:05')
    assert.ok(ev.whenOf(at, at).endsWith('19:05 Uhr'))
  } finally {
    r.setClock12(false)
  }
})
