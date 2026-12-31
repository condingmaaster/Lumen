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
