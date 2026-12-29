import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { mintLiveKitToken } from '../src/jwt.js'

const parse = (part) => JSON.parse(Buffer.from(part, 'base64url').toString())

test('LiveKit token: HS256, claims like the gateway', () => {
  const tok = mintLiveKitToken({
    apiKey: 'key', apiSecret: 'secret', identity: 'bridge:mc:abc', name: 'Steve', room: 'room1',
    metadata: { bridge: 'minecraft', username: 'Steve', avatar_url: null }, canSubscribe: false, now: 1000,
  })
  const [h, b, s] = tok.split('.')
  assert.deepEqual(parse(h), { alg: 'HS256', typ: 'JWT' })
  assert.equal(s, createHmac('sha256', 'secret').update(`${h}.${b}`).digest('base64url'))
  assert.ok(!tok.includes('=') && !tok.includes('+') && !tok.includes('/'))
  const c = parse(b)
  assert.equal(c.iss, 'key')
  assert.equal(c.sub, 'bridge:mc:abc')
  assert.equal(c.name, 'Steve')
  assert.equal(c.nbf, 1000)
  assert.equal(c.exp, 1000 + 6 * 3600)
  assert.equal(typeof c.metadata, 'string')
  assert.deepEqual(JSON.parse(c.metadata), { bridge: 'minecraft', username: 'Steve', avatar_url: null })
  assert.deepEqual(c.video, { room: 'room1', roomJoin: true, canPublish: true, canSubscribe: false })
})

test('hidden listener token', () => {
  const c = parse(mintLiveKitToken({ apiKey: 'k', apiSecret: 's', identity: 'bridge:hub:talk', name: 'x', room: 'r', canPublish: false, hidden: true }).split('.')[1])
  assert.deepEqual(c.video, { room: 'r', roomJoin: true, canPublish: false, canSubscribe: true, hidden: true })
})
