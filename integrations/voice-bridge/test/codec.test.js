import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bytesToUuid, decodeMicFrame, decodeMixFrame, encodeMicFrame, encodeMixFrame, normalizeUuid } from '../src/codec.js'

const UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5'

test('mic frame: decode plugin layout byte by byte', () => {
  const key = Buffer.from('talk')
  const uuid = Buffer.from(UUID.replace(/-/g, ''), 'hex')
  const opus = Buffer.from([0xf8, 0xff, 0xfe])
  const buf = Buffer.concat([Buffer.from([0x01, key.length]), key, uuid, opus])
  const f = decodeMicFrame(buf)
  assert.equal(f.key, 'talk')
  assert.equal(f.uuid, UUID)
  assert.deepEqual([...f.opus], [0xf8, 0xff, 0xfe])
})

test('mic frame round trip and malformed frames', () => {
  const f = decodeMicFrame(encodeMicFrame('grüppe', UUID.toUpperCase(), Buffer.from([1, 2])))
  assert.equal(f.key, 'grüppe')
  assert.equal(f.uuid, UUID)
  assert.equal(decodeMicFrame(Buffer.from([0x01])), null)
  assert.equal(decodeMicFrame(Buffer.from([0x02, 1, 0x41, 1])), null)
  assert.equal(decodeMicFrame(Buffer.concat([Buffer.from([0x01, 4]), Buffer.from('talk'), Buffer.alloc(16)])), null) // no opus
  assert.equal(decodeMicFrame(Buffer.from([0x01, 200, 1, 2, 3])), null) // key longer than frame
})

test('mix frame layout', () => {
  const buf = encodeMixFrame('talk', Buffer.from([9, 8, 7]))
  assert.deepEqual([...buf], [0x02, 4, 0x74, 0x61, 0x6c, 0x6b, 9, 8, 7])
  assert.deepEqual(decodeMixFrame(buf), { key: 'talk', opus: Buffer.from([9, 8, 7]) })
  assert.throws(() => encodeMixFrame('', Buffer.from([1])))
})

test('uuid helpers', () => {
  assert.equal(bytesToUuid(Buffer.alloc(16, 0xab)), 'abababab-abab-abab-abab-abababababab')
  assert.equal(normalizeUuid(UUID.replace(/-/g, '').toUpperCase()), UUID)
  assert.equal(normalizeUuid('nope'), null)
  assert.equal(normalizeUuid(42), null)
})
