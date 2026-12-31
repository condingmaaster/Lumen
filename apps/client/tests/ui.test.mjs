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
