// Keywords (lib/keywords.ts), personal list orders (lib/order.ts) and text effects (lib/textfx.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const k = await import('../src/lib/keywords.ts')
const o = await import('../src/lib/order.ts')
const fx = await import('../src/lib/textfx.ts')

test('keywords: whole word, any case, spaces stretch, not in links or tokens', () => {
  const w = ['lumen', 'gute nacht']
  assert.ok(k.hasKeyword('Lumen!', w))
  assert.ok(!k.hasKeyword('Lumens', w))
  assert.ok(k.hasKeyword('also gute\n  Nacht', w))
  assert.ok(!k.hasKeyword('https://lumen.example', w))
  assert.ok(!k.hasKeyword('<:lumen:123>', w))
  assert.ok(!k.hasKeyword('Jonas', ['Jona']))
  assert.ok(!k.hasKeyword('Lumen', []))
})

test('keywords: add, no doubles, limit', () => {
  for (const w of [...k.useKeywords.getState().words]) k.removeKeyword(w)
  assert.ok(k.addKeyword('  Lumen  '))
  assert.ok(!k.addKeyword('lumen'))
  assert.ok(!k.addKeyword('   '))
  for (let i = 0; k.useKeywords.getState().words.length < k.MAX_KEYWORDS; i++) k.addKeyword(`w${i}`)
  assert.ok(!k.addKeyword('zu viel'))
  assert.equal(k.useKeywords.getState().words[0], 'Lumen')
  assert.ok(k.hasKeyword('hallo LUMEN'))
})

test('order: known items in the stored order, new ones where asked', () => {
  const id = (x) => x
  assert.deepEqual(o.sortByOrder(['a', 'b', 'c'], id, ['c', 'a']), ['c', 'b', 'a'])
  assert.deepEqual(o.sortByOrder(['a', 'b', 'c'], id, ['c', 'a'], 'start'), ['b', 'c', 'a'])
  assert.deepEqual(o.sortByOrder(['a', 'b', 'c'], id, ['c', 'a'], 'end'), ['c', 'a', 'b'])
  assert.deepEqual(o.sortByOrder(['a', 'b'], id, undefined), ['a', 'b'])
  assert.deepEqual(o.sortByOrder(['a', 'b'], id, ['x']), ['a', 'b'])
})

test('order: moveId next to a target, unknown target changes nothing', () => {
  assert.deepEqual(o.moveId(['a', 'b', 'c'], 'a', { id: 'c', after: true }), ['b', 'c', 'a'])
  assert.deepEqual(o.moveId(['a', 'b', 'c'], 'c', { id: 'a', after: false }), ['c', 'a', 'b'])
  assert.deepEqual(o.moveId(['a', 'b'], 'a', { id: 'x', after: false }), ['a', 'b'])
  assert.deepEqual(o.moveId(['a', 'b'], 'a', { id: 'a', after: true }), ['a', 'b'])
})

test('text effects: known names, umlaut spellings, plain text for previews', () => {
  assert.equal(fx.parseFx('{regenbogen:Hallo}').fx.id, 'regenbogen')
  assert.equal(fx.parseFx('{glühen:warm}').fx.id, 'gluehen')
  assert.equal(fx.parseFx('{gibtsnicht:x}'), null)
  assert.equal(fx.plainFx('Hi {welle:du} und {gibtsnicht:x}'), 'Hi du und {gibtsnicht:x}')
  assert.ok(!new RegExp(fx.FX_TOKEN).test(`{welle:${'x'.repeat(fx.MAX_FX_TEXT + 1)}}`))
})

test('keywords: a long one ending in an emoji is not cut in half', () => {
  for (const w of [...k.useKeywords.getState().words]) k.removeKeyword(w)
  const word = 'a'.repeat(39) + '😀'
  assert.ok(k.addKeyword(word))
  assert.equal(k.useKeywords.getState().words[0], word)
  assert.ok(k.hasKeyword(`x ${word} y`))
})

test('mention inbox: a long text is cut by characters, never inside an emoji', async () => {
  const { mentionEntry } = await import('../src/lib/mentionsInbox.ts')
  const e = mentionEntry({ id: 'm', channel_id: 'c', author: { id: 'u', username: 'a' }, content: `${'x'.repeat(139)}😀 und mehr`, created_at: 1 })
  assert.equal(e.text, `${'x'.repeat(139)}😀`)
})

test('bookmarks: a waiting reminder is the last to make room; bad saved entries are tidied', async () => {
  const b = await import('../src/lib/bookmarks.ts')
  const m = (i) => ({ id: `b${i}`, channel_id: 'c', author: { id: 'u', username: 'a' }, content: 'x', created_at: i })
  b.useBookmarks.setState({ items: {} })
  b.remindLater(m(0), 3_600_000)
  for (let i = 1; i <= 500; i++) b.toggleBookmark(m(i))
  const items = b.useBookmarks.getState().items
  assert.equal(Object.keys(items).length, 500)
  assert.ok(items.b0 && !items.b1)
  b.useBookmarks.setState({ items: {} })
})

test('prefs: quiet hours need a real time of day', async () => {
  const { usePrefs, inQuietHours } = await import('../src/lib/prefs.ts')
  usePrefs.getState().set({ quiet: true, quietFrom: '99:99', quietTo: '07:00' })
  assert.equal(inQuietHours(new Date(2026, 0, 1, 3, 0)), false)
  usePrefs.getState().set({ quietFrom: '22:00' })
  assert.equal(inQuietHours(new Date(2026, 0, 1, 3, 0)), true)
  assert.equal(inQuietHours(new Date(2026, 0, 1, 12, 0)), false)
  usePrefs.getState().set({ quiet: false })
})

test('keywords in code do not notify', () => {
  assert.ok(!k.hasKeyword('`lumen` ist der Befehl', ['Lumen']))
  assert.ok(!k.hasKeyword('```\nlumen start\n```', ['Lumen']))
  assert.ok(k.hasKeyword('`x` und Lumen', ['Lumen']))
})

test('/zeit: a time the clocks skip is refused', async () => {
  if (new Date(2026, 2, 29, 2, 30).getHours() === 2) return // no DST in this test's time zone
  const t = await import('../src/lib/timestamps.ts')
  assert.ok('error' in t.timeTokenFrom('29.03. 2:30', new Date(2026, 2, 28, 21, 0)))
  assert.ok('token' in t.timeTokenFrom('29.03. 4:30', new Date(2026, 2, 28, 21, 0)))
})
