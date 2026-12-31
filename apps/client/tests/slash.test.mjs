// Slash commands (lib/slash.ts) and timestamps (lib/timestamps.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runSlash, slashSuggestions } from '../src/lib/slash.ts'
import { parseTimeToken, timeTokenFrom, formatTime } from '../src/lib/timestamps.ts'

const secsOf = (r) => Number(/<t:(\d+):F>/.exec(r.token)[1]) * 1000

test('suggestions: by prefix, server-only ones only in a server', () => {
  assert.ok(slashSuggestions('/sh', false).commands.some((c) => c.name === 'shrug'))
  assert.equal(slashSuggestions('hallo /sh', false), null)
  assert.ok(!slashSuggestions('/ni', false)?.commands.some((c) => c.name === 'nick'))
  assert.ok(slashSuggestions('/ni', true).commands.some((c) => c.name === 'nick'))
})

test('faces, /me, /spoiler', () => {
  assert.equal(runSlash('/shrug', false).content, '¯\\_(ツ)_/¯')
  assert.equal(runSlash('/me tanzt', false).content, '*tanzt*')
  assert.equal(runSlash('/spoiler Ende', false).content, '||Ende||')
  assert.equal(runSlash('/me', false).kind, 'error')
  assert.equal(runSlash('/gibtsnicht x', false), null)
  assert.equal(runSlash('kein /me', false), null)
})

test('/würfel: sides 2..1000, plain digits only', () => {
  for (const ok of ['', '20', 'w20', 'D6', '1000']) assert.equal(runSlash(`/würfel ${ok}`.trim(), false).kind, 'send', ok)
  for (const bad of ['1', '1001', '0x14', '1e3', '-6', 'w', 'abc']) assert.equal(runSlash(`/würfel ${bad}`, false).kind, 'error', bad)
  for (let i = 0; i < 50; i++) {
    const n = Number(/\*\*(\d+)\*\*/.exec(runSlash('/würfel 3', false).content)[1])
    assert.ok(n >= 1 && n <= 3)
  }
})

test('/msg and /nick', () => {
  assert.deepEqual(runSlash('/msg @max Hallo du', false), { kind: 'dm', who: 'max', content: 'Hallo du' })
  assert.deepEqual(runSlash('/msg max', false), { kind: 'dm', who: 'max', content: '' })
  assert.equal(runSlash('/msg', false).kind, 'error')
  assert.equal(runSlash('/nick Bob', false).kind, 'error')
  assert.deepEqual(runSlash('/nick Bob', true), { kind: 'action', name: 'nick', arg: 'Bob' })
})

test('/zeit: today, or tomorrow once the time has passed', () => {
  const now = new Date(2026, 11, 31, 18, 0)
  assert.equal(secsOf(timeTokenFrom('20:00', now)), new Date(2026, 11, 31, 20, 0).getTime())
  assert.equal(secsOf(timeTokenFrom('17 uhr', now)), new Date(2027, 0, 1, 17, 0).getTime())
  assert.equal(secsOf(timeTokenFrom('morgen 8.30', now)), new Date(2027, 0, 1, 8, 30).getTime())
  assert.equal(secsOf(timeTokenFrom('heute 7:00', now)), new Date(2026, 11, 31, 7, 0).getTime())
})

test('/zeit with a date: next one when past, leap days, wrong dates', () => {
  const now = new Date(2026, 11, 31, 18, 0)
  assert.equal(secsOf(timeTokenFrom('24.12. 19:00', now)), new Date(2027, 11, 24, 19, 0).getTime())
  assert.equal(secsOf(timeTokenFrom('31.12. 23:59', now)), new Date(2026, 11, 31, 23, 59).getTime())
  assert.equal(secsOf(timeTokenFrom('29.02. 12:00', now)), new Date(2028, 1, 29, 12, 0).getTime())
  assert.equal(secsOf(timeTokenFrom('1.1.27 0:00', now)), new Date(2027, 0, 1, 0, 0).getTime())
  for (const bad of ['31.04. 10:00', '29.02.2027 10:00', '24:00', '12:60', 'bald']) assert.ok('error' in timeTokenFrom(bad, now), bad)
})

test('time tokens: parse and show', () => {
  assert.deepEqual(parseTimeToken('<t:60:R>'), { at: 60_000, style: 'R' })
  assert.equal(parseTimeToken('<t:60>').style, 'f')
  assert.equal(parseTimeToken('<t:60:x>'), null)
  const now = new Date(2026, 11, 31, 10, 0).getTime()
  assert.equal(formatTime(new Date(2026, 11, 29, 12, 0).getTime(), 'R', now), 'vorgestern')
  assert.equal(formatTime(now + 3 * 3600_000, 'R', now), 'in 3 Stunden')
})
