// Server folders (lib/serverFolders.ts).
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

const f = await import('../src/lib/serverFolders.ts')
const all = () => f.useServerFolders.getState().folders
const ids = () => all().map((x) => x.spaceIds)

beforeEach(() => f.useServerFolders.setState({ folders: [] }))

test('dragging a server onto another makes a folder; more join it', () => {
  f.mergeServers('a', 'b')
  assert.deepEqual(ids(), [['b', 'a']])
  f.mergeServers('c', 'a')
  assert.deepEqual(ids(), [['b', 'a', 'c']])
  f.mergeServers('c', 'b')
  assert.deepEqual(ids(), [['b', 'a', 'c']])
})

test('a closed folder goes along whole, the empty one is gone', () => {
  f.mergeServers('a', 'b')
  f.toggleFolder(all()[0].id)
  assert.equal(all()[0].open, undefined)
  f.mergeServers('b', 'x')
  assert.deepEqual(ids(), [['x', 'b', 'a']])
})

test('an open folder gives up only the dragged server', () => {
  f.mergeServers('a', 'b')
  f.mergeServers('a', 'x')
  assert.deepEqual(ids(), [['b'], ['x', 'a']])
  f.removeFromFolder('b')
  assert.deepEqual(ids(), [['x', 'a']])
})

test('rename: trimmed, at most 40 characters, empty means "Ordner"', () => {
  const id = f.addToFolder('a', null)
  f.renameFolder(id, '  Spiele  ')
  assert.equal(all()[0].name, 'Spiele')
  f.renameFolder(id, '   ')
  assert.equal(all()[0].name, 'Ordner')
  f.renameFolder(id, '🎮'.repeat(50))
  assert.equal(all()[0].name, '🎮'.repeat(40))
  f.dissolveFolder(id)
  assert.deepEqual(all(), [])
})
