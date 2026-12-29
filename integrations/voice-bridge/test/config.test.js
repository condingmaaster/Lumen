import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseConfig } from '../src/config.js'
import { tokenMatches } from '../src/mc.js'

test('config: legs are off without their secrets', () => {
  const c = parseConfig({ groups: [{ key: 'talk', lumenChannel: 'abc' }] }, {})
  assert.equal(c.discordToken, null)
  assert.equal(c.livekit, null)
  assert.equal(c.pluginToken, null)
  assert.equal(c.host, '127.0.0.1')
  assert.equal(c.port, 8750)
  assert.equal(c.groups[0].discordChannel, null)
  assert.equal(c.groups[0].name, 'talk')
})

test('config: rejects bad groups', () => {
  assert.throws(() => parseConfig({}, {}))
  assert.throws(() => parseConfig({ groups: [{ key: 'a' }, { key: 'a' }] }, {}))
  assert.throws(() => parseConfig({ groups: [{}] }, {}))
})

test('plugin token compare', () => {
  assert.equal(tokenMatches('abc', 'abc'), true)
  assert.equal(tokenMatches('abc', 'abd'), false)
  assert.equal(tokenMatches('', 'abc'), false)
})
