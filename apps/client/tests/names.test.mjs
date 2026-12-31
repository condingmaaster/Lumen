// Muting (lib/muted.ts) and server nicknames (lib/nicknames.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const mu = await import('../src/lib/muted.ts')
const n = await import('../src/lib/nicknames.ts')

test('mute forever, for a while, and toggle', () => {
  mu.muteFor('c1', null)
  assert.ok(mu.isMuted('c1'))
  mu.toggleMuted('c1')
  assert.ok(!mu.isMuted('c1'))
  mu.muteFor('c2', 60_000)
  assert.ok(mu.isMuted('c2'))
  // Ran out (the computer slept past it): no longer muted, even before the timer fires.
  mu.useMuted.setState((s) => ({ until: { ...s.until, c2: Date.now() - 1 } }))
  assert.ok(!mu.isMuted('c2'))
  mu.unmute('c2')
  // Muted for a while, then for good: the end time goes.
  mu.muteFor('c3', 60_000)
  mu.muteFor('c3', null)
  assert.equal(mu.useMuted.getState().until.c3, undefined)
  mu.unmute('c3')
})

test('notification level per server, default mentions only', () => {
  assert.equal(mu.notifyLevel('s-new'), 'mentions')
  mu.setNotifyLevel('s1', 'all')
  assert.equal(mu.notifyLevel('s1'), 'all')
})

const spaces = [
  { id: 's1', name: 'A', icon_url: null, owner_id: 'boss', categories: [{ id: 'k', name: 'K', position: 0, channels: [{ id: 'ch1' }] }], nicknames: { u1: 'Maxi', u2: '' } },
  { id: 's2', name: 'B', icon_url: null, owner_id: 'x', categories: [] },
]
const max = { id: 'u1', username: 'max', display_name: 'Max' }

test('nicknames: per server, blank counts as none', () => {
  assert.equal(n.nicknameIn(spaces, 's1', 'u1'), 'Maxi')
  assert.equal(n.nicknameIn(spaces, 's1', 'u2'), undefined)
  assert.equal(n.nicknameIn(spaces, 's2', 'u1'), undefined)
  assert.equal(n.nicknameIn(spaces, null, 'u1'), undefined)
  assert.equal(n.memberName('s1', max, spaces), 'Maxi')
  assert.equal(n.memberName('s2', max, spaces), 'Max')
})

test('which server a channel belongs to; who may edit a nickname', () => {
  assert.equal(n.spaceOfChannel(spaces, 'ch1'), 's1')
  assert.equal(n.spaceOfChannel(spaces, 'dm'), undefined)
  assert.ok(n.canEditNickname(spaces[0], 'u1', 'u1'))
  assert.ok(n.canEditNickname(spaces[0], 'boss', 'u1'))
  assert.ok(!n.canEditNickname(spaces[0], 'u2', 'u1'))
  assert.ok(!n.canEditNickname(undefined, 'u1', 'u1'))
})
