// Thread rules and names (lib/threads.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const t = await import('../src/lib/threads.ts')
const { THREAD_NAME_FROM_ROOT_LEN } = await import('../src/lib/protocol.ts')

const msg = (o) => ({ id: 'm', channel_id: 'c', author: { id: 'u', username: 'a' }, content: '', created_at: 1, ...o })
const s = { spaces: [{ id: 's', owner_id: 'boss', categories: [{ id: 'k', name: 'K', channels: [{ id: 'c', kind: 'text' }, { id: 'v', kind: 'voice' }] }] }] }

test('threads start only in text channels of a server', () => {
  assert.ok(t.canStartThread(s, msg({})))
  assert.ok(!t.canStartThread(s, msg({ channel_id: 'v' })))
  assert.ok(!t.canStartThread(s, msg({ channel_id: 'dm' })))
})

test('its creator and the server owner manage it', () => {
  const th = { id: 't', space_id: 's', creator_id: 'me' }
  assert.ok(t.canManageThread(th, 'me', s.spaces))
  assert.ok(t.canManageThread(th, 'boss', s.spaces))
  assert.ok(!t.canManageThread(th, 'other', s.spaces))
  assert.ok(!t.canManageThread(th, undefined, s.spaces))
})

test('default name: start of the text, spoilers covered, else poll/event, else "Thread"', () => {
  assert.equal(t.defaultThreadName(msg({ content: '  Hallo\n  Welt ' })), 'Hallo Welt')
  assert.equal(t.defaultThreadName(msg({ content: 'Ende: ||geheim||' })), 'Ende: ▒▒▒')
  assert.equal([...t.defaultThreadName(msg({ content: '😀'.repeat(200) }))].length, THREAD_NAME_FROM_ROOT_LEN)
  assert.equal(t.defaultThreadName(msg({ poll: { question: 'Pizza?' } })), 'Pizza?')
  assert.equal(t.defaultThreadName(msg({})), 'Thread')
})

test('active means something within the last 7 days', () => {
  const now = 10 * 86_400_000
  assert.ok(t.isActiveThread({ created_at: now - 86_400_000 }, now))
  assert.ok(!t.isActiveThread({ created_at: 0, last_message_at: now - 8 * 86_400_000 }, now))
})
