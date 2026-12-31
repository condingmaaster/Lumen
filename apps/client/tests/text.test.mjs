// Search queries (lib/search.ts) and slash commands (lib/slash.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const s = await import('../src/lib/search.ts')
const sl = await import('../src/lib/slash.ts')

test('search: words, phrases and -words', () => {
  const q = s.parseQuery('Hallo "gute Nacht" -spam', false)
  assert.deepEqual(q.words, ['hallo', 'gute nacht'])
  assert.deepEqual(q.not, ['spam'])
})

test('search: von:, erwähnt: and their English names', () => {
  assert.equal(s.parseQuery('von:@Max', false).from, 'max')
  assert.equal(s.parseQuery('from:max', false).from, 'max')
  assert.equal(s.parseQuery('erwähnt:@anna', false).mentions, 'anna')
  assert.equal(s.parseQuery('mentions:anna', false).mentions, 'anna')
  // Half typed: filters nothing yet.
  assert.equal(s.parseQuery('von:', false).from, null)
})

test('search: hat:/has: with aliases, pinned:', () => {
  assert.deepEqual(s.parseQuery('has:image hat:link', false).has, ['bild', 'link'])
  assert.deepEqual(s.parseQuery('has:forwarded', false).has, ['weitergeleitet'])
  assert.deepEqual(s.parseQuery('pinned:true', false).has, ['pin'])
  assert.deepEqual(s.parseQuery('pinned:false', false).has, [])
  assert.deepEqual(s.parseQuery('pinned:false', false).words, [])
  assert.equal(s.hasFilterOf('has:images'), 'bild')
  assert.equal(s.hasFilterOf('angeheftet:ja'), 'pin')
  assert.equal(s.hasFilterOf('hallo'), null)
})

test('search: #kanal and in:kanal only where channels count', () => {
  assert.equal(s.parseQuery('in:#allgemein', true).channel, 'allgemein')
  assert.equal(s.parseQuery('#allgemein', true).channel, 'allgemein')
  assert.equal(s.parseQuery('in:allgemein', false).channel, null)
})

test('search: day filters', () => {
  const now = new Date(2026, 11, 31, 15, 0)
  const start = s.dayStart('24.12.', now)
  assert.equal(new Date(start).getDate(), 24)
  assert.equal(new Date(start).getFullYear(), 2026)
  // A day ahead without a year is last year's.
  assert.equal(new Date(s.dayStart('1.1.', new Date(2026, 5, 1))).getFullYear(), 2026)
  assert.equal(s.dayStart('31.02.2026', now), null)
  assert.equal(new Date(s.dayStart('gestern', now)).getDate(), 30)
  const q = s.parseQuery('am:2026-12-24', false)
  assert.equal(q.before - q.after, 24 * 3600 * 1000)
})

test('slash: faces, /me, /spoiler', () => {
  assert.deepEqual(sl.runSlash('/shrug na gut', false), { kind: 'send', content: 'na gut ¯\\_(ツ)_/¯' })
  assert.deepEqual(sl.runSlash('/me winkt', false), { kind: 'send', content: '*winkt*' })
  assert.deepEqual(sl.runSlash('/spoiler Ende', false), { kind: 'send', content: '||Ende||' })
  assert.equal(sl.runSlash('/me', false).kind, 'error')
  assert.equal(sl.runSlash('/gibtsnicht', false), null)
  assert.equal(sl.runSlash('kein befehl', false), null)
})

test('slash: /würfel and /münze', () => {
  for (let i = 0; i < 50; i++) {
    const n = Number(/\*\*(\d+)\*\*/.exec(sl.runSlash('/würfel W20', false).content)[1])
    assert.ok(n >= 1 && n <= 20)
  }
  assert.equal(sl.runSlash('/würfel 1', false).kind, 'error')
  assert.match(sl.runSlash('/münze', false).content, /Kopf|Zahl/)
})

test('slash: /msg and /nick', () => {
  assert.deepEqual(sl.runSlash('/msg @max Hallo du', false), { kind: 'dm', who: 'max', content: 'Hallo du' })
  assert.deepEqual(sl.runSlash('/msg max', false), { kind: 'dm', who: 'max', content: '' })
  assert.equal(sl.runSlash('/msg', false).kind, 'error')
  assert.equal(sl.runSlash('/nick Neo', false).kind, 'error')
  assert.deepEqual(sl.runSlash('/nick Neo', true), { kind: 'action', name: 'nick', arg: 'Neo' })
})

test('slash: suggestions hide server-only commands in DMs', () => {
  assert.ok(sl.slashSuggestions('/ni', true).commands.some((c) => c.name === 'nick'))
  assert.equal(sl.slashSuggestions('/ni', false), null)
  assert.equal(sl.slashSuggestions('hallo /m', false), null)
})

test('search: the longest word lights up whole, whatever the order', () => {
  assert.deepEqual(s.highlightRanges('abc', ['ab', 'abc']), [[0, 3]])
  assert.deepEqual(s.highlightRanges('Größe', [s.foldText('grosse')]).length, 1)
})

test('slash: /würfel takes plain digits only', () => {
  assert.equal(sl.runSlash('/würfel 0x14', false).kind, 'error')
  assert.equal(sl.runSlash('/würfel 1e3', false).kind, 'error')
  assert.match(sl.runSlash('/würfel d12', false).content, /W12/)
})
