import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FRAME_SAMPLES, GroupMixer, softClip } from '../src/mixer.js'

const frame = (v) => new Int16Array(FRAME_SAMPLES).fill(v)
const meta = (kind, id) => ({ kind, id, name: id })

test('mix-minus: each place hears only the other places', () => {
  const m = new GroupMixer({ prefill: 1 })
  m.push('lk:a', 'lumen', meta('lumen', 'a'), frame(1000), 0)
  m.push('dc:b', 'discord', meta('discord', 'b'), frame(2000), 0)
  m.push('mc:lobby:c', 'mc:lobby', meta('minecraft', 'c'), frame(300), 0)
  m.push('mc:survival:d', 'mc:survival', meta('minecraft', 'd'), frame(400), 0)
  const t = m.tick(0)
  assert.equal(t.frames.length, 4)
  assert.equal(t.mix('lumen')[0], 2000 + 300 + 400)
  assert.equal(t.mix('discord')[0], 1000 + 300 + 400)
  assert.equal(t.mix('mc:lobby')[0], 1000 + 2000 + 400) // server A hears server B
  assert.equal(t.mix('mc:survival')[0], 1000 + 2000 + 300)
})

test('a place alone gets no mix (null), nobody hears themselves', () => {
  const m = new GroupMixer({ prefill: 1 })
  m.push('dc:b', 'discord', meta('discord', 'b'), frame(2000), 0)
  m.push('dc:e', 'discord', meta('discord', 'e'), frame(2000), 0)
  const t = m.tick(0)
  assert.equal(t.mix('discord'), null)
  assert.equal(t.mix('lumen')[0], 4000)
})

test('silence from other places produces no mix', () => {
  const m = new GroupMixer({ prefill: 1 })
  m.push('lk:a', 'lumen', meta('lumen', 'a'), frame(0), 0)
  assert.equal(m.tick(0).mix('discord'), null)
})

test('soft clipping keeps sums inside int16 and is linear for small values', () => {
  assert.equal(softClip(1000), 1000)
  assert.equal(softClip(-1000), -1000)
  assert.ok(softClip(100000) <= 32767 && softClip(100000) > 30000)
  assert.ok(softClip(-100000) >= -32767)
  assert.ok(softClip(30000) < 30000 && softClip(30000) > softClip(25000)) // monotonic, compressed
  const m = new GroupMixer({ prefill: 1 })
  for (const id of ['a', 'b', 'c']) m.push(`dc:${id}`, 'discord', meta('discord', id), frame(30000), 0)
  const v = m.tick(0).mix('lumen')[0]
  assert.ok(v <= 32767 && v > 30000)
})

test('source is dropped after 200 ms without frames', () => {
  const m = new GroupMixer({ prefill: 1 })
  m.push('dc:b', 'discord', meta('discord', 'b'), frame(2000), 0)
  m.tick(0)
  assert.equal(m.sources.size, 1)
  m.tick(200)
  assert.equal(m.sources.size, 1)
  m.tick(201)
  assert.equal(m.sources.size, 0)
})

test('jitter buffer: prefill, one frame per tick, capped length', () => {
  const m = new GroupMixer({ prefill: 2, maxFrames: 3 })
  m.push('dc:b', 'discord', meta('discord', 'b'), frame(1), 0)
  assert.equal(m.tick(0).frames.length, 0) // still prefilling
  m.push('dc:b', 'discord', meta('discord', 'b'), frame(2), 0)
  const t = m.tick(20)
  assert.equal(t.frames.length, 1)
  assert.equal(t.frames[0].pcm[0], 1)
  for (let i = 3; i <= 8; i++) m.push('dc:b', 'discord', meta('discord', 'b'), frame(i), 40)
  assert.equal(m.sources.get('dc:b').queue.length, 3)
  assert.equal(m.tick(40).frames[0].pcm[0], 6) // oldest dropped
})

test('talking() lists recently voiced sources', () => {
  const m = new GroupMixer({ prefill: 1 })
  m.push('dc:b', 'discord', meta('discord', 'b'), frame(2000), 0)
  m.push('lk:a', 'lumen', meta('lumen', 'a'), frame(0), 0)
  m.tick(0)
  assert.deepEqual(m.talking(500, 100).map((s) => s.id), ['dc:b'])
})
