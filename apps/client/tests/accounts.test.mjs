// Private lists per account (lib/storage.ts): the owner is fixed when the module loads, so every case loads it anew.
import { test } from 'node:test'
import assert from 'node:assert/strict'

let n = 0
const fresh = () => import(`../src/lib/storage.ts?case=${n++}`)
const session = (id) => localStorage.setItem('lumen.session', JSON.stringify({ user: { id }, access_token: 'x', refresh_token: 'y' }))

test('first start moves what the device had to the signed-in account, once', async () => {
  localStorage.clear()
  localStorage.setItem('lumen.bookmarks', JSON.stringify({ m1: { messageId: 'm1' } }))
  localStorage.setItem('lumen.note.u9', JSON.stringify('nett'))
  localStorage.setItem('lumen.theme', JSON.stringify('dark'))
  session('A')
  const a = await fresh()
  assert.equal(a.storageOwner(), 'A')
  assert.deepEqual(a.load('lumen.bookmarks', {}), { m1: { messageId: 'm1' } })
  assert.equal(a.load('lumen.note.u9', ''), 'nett')
  assert.equal(localStorage.getItem('lumen.bookmarks'), null)
  // Device settings stay shared and where they were.
  assert.equal(a.load('lumen.theme', ''), 'dark')
  assert.equal(localStorage.getItem('lumen.theme'), '"dark"')

  // Another account later: starts empty, A's data stays A's.
  session('B')
  const b = await fresh()
  assert.equal(b.storageOwner(), 'B')
  assert.deepEqual(b.load('lumen.bookmarks', {}), {})
  assert.equal(b.load('lumen.note.u9', ''), '')
  b.save('lumen.bookmarks', { m2: {} })
  assert.ok(localStorage.getItem('lumen.bookmarks@B'))
  assert.deepEqual(JSON.parse(localStorage.getItem('lumen.bookmarks@A')), { m1: { messageId: 'm1' } })

  // Back to A: its own again.
  session('A')
  const a2 = await fresh()
  assert.deepEqual(a2.load('lumen.bookmarks', {}), { m1: { messageId: 'm1' } })
})

test('signed out: the last account keeps its lists; a switch is pending only for a stored other account', async () => {
  localStorage.removeItem('lumen.session')
  const s = await fresh()
  assert.equal(s.storageOwner(), 'A')
  assert.equal(s.ownerSwitchPending('A'), false)
  assert.equal(s.ownerSwitchPending('B'), false)
  session('B')
  assert.equal(s.ownerSwitchPending('B'), true)
})

test('storage events: only this account’s copy counts', async () => {
  session('A')
  const s = await fresh()
  assert.equal(s.baseKey('lumen.bookmarks@A'), 'lumen.bookmarks')
  assert.equal(s.baseKey('lumen.bookmarks@B'), '')
  assert.equal(s.baseKey('lumen.bookmarks'), '')
  assert.equal(s.baseKey('lumen.theme'), 'lumen.theme')
  assert.equal(s.baseKey(null), null)
})

test('a broken owner value or a full storage still keeps the signed-in account as owner', async () => {
  localStorage.clear()
  localStorage.setItem('lumen.dataOwner', '{kaputt')
  session('A')
  assert.equal((await fresh()).storageOwner(), 'A')

  localStorage.clear()
  localStorage.setItem('lumen.keywords', JSON.stringify(['x']))
  session('A')
  const setItem = localStorage.setItem
  localStorage.setItem = (k, v) => {
    if (k.includes('@') || k === 'lumen.dataOwner') throw new Error('QuotaExceededError')
    return setItem(k, v)
  }
  try {
    const s = await fresh()
    assert.equal(s.storageOwner(), 'A')
    assert.equal(localStorage.getItem('lumen.keywords'), '["x"]')
  } finally {
    localStorage.setItem = setItem
  }
})
