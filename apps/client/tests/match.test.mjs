// Which messages a search finds (lib/search.ts matches).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const s = await import('../src/lib/search.ts')

const msg = (o = {}) => ({
  id: 'm1',
  channel_id: 'c1',
  author: { id: 'u1', username: 'maxi', display_name: 'Max Müller' },
  content: '',
  created_at: new Date(2026, 11, 24, 18, 0).getTime(),
  reactions: [],
  attachments: [],
  ...o,
})
const find = (query, m, nameOf) => s.matches(m, s.parseQuery(query, true), nameOf)

test('words, umlauts and ß fold; phrases across line breaks', () => {
  assert.ok(find('grosse strasse', msg({ content: 'Die GRÖSSE der Straße' })))
  assert.ok(find('"gute nacht"', msg({ content: 'also gute\nNacht' })))
  assert.ok(!find('hallo', msg({ content: 'tschüss' })))
  // File names count as text.
  assert.ok(find('urlaub', msg({ attachments: [{ filename: 'Urlaub.jpg', content_type: 'image/jpeg' }] })))
})

test('-word leaves out whole words only', () => {
  assert.ok(find('-an', msg({ content: 'dann geht es los' })))
  assert.ok(!find('-an', msg({ content: 'ruf mich an' })))
  assert.ok(!find('-"gute nacht"', msg({ content: 'gute  nacht' })))
})

test('von: matches user name, display name and the shown nickname', () => {
  assert.ok(find('von:max', msg()))
  assert.ok(find('von:mull', msg()))
  assert.ok(find('von:boss', msg(), () => 'Der Boss'))
  assert.ok(!find('von:oss', msg(), () => 'Der Boss'))
  assert.ok(find('von:der', msg(), () => 'Der Boss'))
  assert.ok(!find('von:anna', msg()))
})

test('erwähnt: only real mentions, not code or mail addresses', () => {
  assert.ok(find('erwähnt:anna', msg({ content: 'hey @anna' })))
  assert.ok(!find('erwähnt:anna', msg({ content: '`@anna` oder x@anna.de' })))
})

test('day filters', () => {
  assert.ok(find('am:24.12.2026', msg()))
  assert.ok(!find('am:23.12.2026', msg()))
  assert.ok(find('vor:25.12.2026', msg()))
  assert.ok(!find('vor:24.12.2026', msg()))
  assert.ok(find('nach:23.12.2026', msg()))
  assert.ok(!find('nach:24.12.2026', msg()))
})

test('hat: filters', () => {
  assert.ok(find('hat:bild', msg({ attachments: [{ filename: 'a.png', content_type: 'image/png' }] })))
  assert.ok(find('hat:video', msg({ attachments: [{ filename: 'a.mp4', content_type: 'application/octet-stream' }] })))
  assert.ok(find('hat:link', msg({ content: 'schau https://x.de' })))
  assert.ok(!find('hat:link', msg({ content: 'kein link' })))
  assert.ok(find('hat:reaktion', msg({ reactions: [{ emoji: '👍', user_ids: ['u2'] }] })))
  assert.ok(!find('hat:reaktion', msg({ reactions: [{ emoji: '👍', user_ids: [] }] })))
  assert.ok(find('hat:ort', msg({ content: 'Basis bei XYZ 80 64 -30' })))
  assert.ok(find('hat:weitergeleitet', msg({ content: 'Text\n-# Weitergeleitet von Max aus #allgemein' })))
  assert.ok(!find('hat:gibtsnicht', msg()))
})

test('search: quoted text is literal, phrases light up across line breaks, more letters fold', async () => {
  const s = await import('../src/lib/search.ts')
  const q = s.parseQuery('"-30 grad" "am: Montag"', true)
  assert.deepEqual(q.words, ['-30 grad', 'am: montag'])
  assert.deepEqual(q.not, [])
  assert.equal(s.parseQuery('von:"Max M"', true).from, 'max m')
  assert.deepEqual(s.parseQuery('-"gute nacht"', true).not, ['gute nacht'])
  assert.deepEqual(s.highlightRanges('also gute\nNacht', ['gute nacht']), [[5, 15]])
  assert.deepEqual(s.highlightRanges('Café da', ['cafe']), [[0, 5]])
  assert.equal(s.foldText('Øl Łódź'), 'ol lodz')
})
