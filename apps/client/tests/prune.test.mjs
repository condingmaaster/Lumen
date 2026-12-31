// Dock entries of things that are gone (lib/dockPrune.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { useStore } = await import('../src/lib/store.ts')
const { useDock } = await import('../src/lib/dock.ts')
await import('../src/lib/dockPrune.ts')

const space = (chs) => ({ id: 's1', name: 'S', owner_id: 'x', categories: [{ id: 'k', name: 'K', channels: chs.map((id) => ({ id, name: id, kind: 'text' })) }] })

test('a deleted channel leaves the dock, a notes panel and other channels stay', () => {
  useStore.setState({ me: { id: 'me', username: 'ich' }, spaces: [space(['a', 'b'])], dms: {}, threads: {} })
  useDock.setState({ chats: [{ channelId: 'a', side: 'right' }, { channelId: 'b', side: 'left' }, { channelId: 'notes:mine', side: 'right' }, { channelId: 'members:s1', side: 'right' }], pops: [] })
  useStore.setState({ spaces: [space(['b'])] })
  assert.deepEqual(useDock.getState().chats.map((c) => c.channelId), ['b', 'notes:mine', 'members:s1'])
})

test('an account switch drops nothing', () => {
  useStore.setState({ me: { id: 'me', username: 'ich' }, spaces: [space(['a'])], dms: {}, threads: {} })
  useDock.setState({ chats: [{ channelId: 'a', side: 'right' }], pops: [] })
  useStore.setState({ me: { id: 'other', username: 'du' }, spaces: [] })
  assert.equal(useDock.getState().chats.length, 1)
})
