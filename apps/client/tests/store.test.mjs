// The message list kept in memory (lib/store.ts): live frames, sending, history.
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

const { useStore } = await import('../src/lib/store.ts')
const st = () => useStore.getState()

const author = { id: 'u2', username: 'anna', display_name: 'Anna' }
let n = 0
const msg = (o = {}) => ({ id: `m${++n}`, channel_id: 'c1', author, content: 'hi', created_at: 1000 + n, reactions: [], attachments: [], ...o })
const ids = () => (st().messages.c1 ?? []).map((m) => m.id)

beforeEach(() => {
  st().reset()
  useStore.setState({ me: { id: 'me', username: 'ich', display_name: 'Ich' } })
})

test('live messages stay in time order, also out of order', () => {
  st().apply({ op: 'message_create', message: msg({ id: 'b', created_at: 20 }) })
  st().apply({ op: 'message_create', message: msg({ id: 'a', created_at: 10 }) })
  st().apply({ op: 'message_create', message: msg({ id: 'c', created_at: 30 }) })
  assert.deepEqual(ids(), ['a', 'b', 'c'])
})

test('the same message twice is kept once and counted once', () => {
  const m = msg({ id: 'x' })
  st().apply({ op: 'message_create', message: m })
  st().apply({ op: 'message_create', message: m })
  assert.deepEqual(ids(), ['x'])
  assert.equal(st().unread.c1, 1)
})

test('own message: the confirmation replaces the pending copy, by nonce', () => {
  const me = { id: 'me', username: 'ich', display_name: 'Ich' }
  st().addOptimistic(msg({ id: 'local-1', author: me, nonce: 'n1', pending: true, created_at: 5000 }))
  st().apply({ op: 'message_create', message: msg({ id: 'srv-1', author: me, nonce: 'n1', created_at: 4000 }) })
  assert.deepEqual(ids(), ['srv-1'])
  assert.equal(st().unread.c1, undefined)
})

test('a send that timed out and is confirmed later leaves no second copy', () => {
  st().addOptimistic(msg({ id: 'local-2', nonce: 'n2', pending: true }))
  st().markFailed('c1', 'n2')
  assert.equal(st().messages.c1[0].failed, true)
  st().apply({ op: 'message_create', message: msg({ id: 'srv-2', nonce: 'n2' }) })
  assert.deepEqual(ids(), ['srv-2'])
})

test('a deleted message does not come back from a late edit or old history', () => {
  const m = msg({ id: 'd' })
  st().apply({ op: 'message_create', message: m })
  st().apply({ op: 'message_delete', channel_id: 'c1', message_id: 'd' })
  st().apply({ op: 'message_update', message: { ...m, content: 'edit', edited_at: 9 } })
  st().setHistory('c1', [m])
  assert.deepEqual(ids(), [])
})

test('an older edit does not undo a newer one', () => {
  const m = msg({ id: 'e' })
  st().apply({ op: 'message_create', message: m })
  st().apply({ op: 'message_update', message: { ...m, content: 'neu', edited_at: 20 } })
  st().apply({ op: 'message_update', message: { ...m, content: 'alt', edited_at: 10 } })
  assert.equal(st().messages.c1[0].content, 'neu')
})

test('history keeps a newer local edit but takes reactions and pins from the server', () => {
  const m = msg({ id: 'h' })
  st().apply({ op: 'message_create', message: { ...m, content: 'neu', edited_at: 20 } })
  st().setHistory('c1', [{ ...m, content: 'alt', edited_at: 10, pinned: true, reactions: [{ emoji: '👍', user_ids: ['u3'] }] }])
  const got = st().messages.c1[0]
  assert.equal(got.content, 'neu')
  assert.equal(got.pinned, true)
  assert.equal(got.reactions.length, 1)
  assert.equal(st().historyLoaded.c1, true)
})

test('no unread count for the open chat or own messages', () => {
  st().setActiveChannel('c1')
  st().apply({ op: 'message_create', message: msg() })
  st().setActiveChannel(null)
  st().apply({ op: 'message_create', message: msg({ author: { id: 'me', username: 'ich', display_name: 'Ich' } }) })
  assert.equal(st().unread.c1 ?? 0, 0)
})
