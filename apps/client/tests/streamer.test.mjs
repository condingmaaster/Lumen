// Streamer mode (lib/streamer.ts) and private nicknames (lib/friendNicks.ts).
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

const s = await import('../src/lib/streamer.ts')
const { useStore } = await import('../src/lib/store.ts')
const n = await import('../src/lib/friendNicks.ts')

beforeEach(() => s.useStreamer.setState({ on: false, auto: true, personal: true, invites: true, sounds: false, notifications: true, sharing: false, snoozed: false }))

test('streamer mode: by hand, or by itself while sharing', () => {
  assert.equal(s.streamerHides('personal'), false)
  s.setStreamerSharing(true)
  assert.equal(s.streamerHides('personal'), true)
  assert.equal(s.streamerHides('sounds'), false)
  s.setStreamer({ auto: false })
  assert.equal(s.streamerHides('personal'), false)
  s.setStreamer({ on: true })
  assert.equal(s.streamerHides('invites'), true)
})

test('switched off during a share it waits for the next share', () => {
  s.setStreamerSharing(true)
  s.toggleStreamer()
  assert.equal(s.streamerHides('personal'), false)
  s.setStreamerSharing(false)
  s.setStreamerSharing(true)
  assert.equal(s.streamerHides('personal'), true)
  s.toggleStreamer()
  s.toggleStreamer()
  assert.equal(s.useStreamer.getState().on, true)
})

test('private nicknames: tidy, capped, never on yourself', () => {
  useStore.setState({ me: { id: 'me', username: 'ich' } })
  n.setFriendNick('u1', '  Der   Max  ')
  assert.equal(n.friendNickOf('u1'), 'Der Max')
  n.setFriendNick('u1', '😀'.repeat(40))
  assert.equal(n.friendNickOf('u1'), '😀'.repeat(32))
  n.setFriendNick('u1', '   ')
  assert.equal(n.friendNickOf('u1'), undefined)
  n.setFriendNick('me', 'Ich selbst')
  assert.equal(n.friendNickOf('me'), undefined)
})
