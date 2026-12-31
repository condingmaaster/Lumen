// Emoji helpers (lib/emoji.ts), emoticons (lib/emoticons.ts) and time tokens (lib/timestamps.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const e = await import('../src/lib/emoji.ts')
const { convertEmoticons } = await import('../src/lib/emoticons.ts')
const t = await import('../src/lib/timestamps.ts')

test('findEmoji: with or without U+FE0F and skin tone', () => {
  assert.equal(e.shortName(e.findEmoji('😂')), 'joy')
  assert.ok(e.findEmoji('❤'))
  assert.equal(e.findEmoji('❤️')?.char, e.findEmoji('❤')?.char)
  assert.equal(e.findEmoji('👍🏽')?.char, e.findEmoji('👍')?.char)
  assert.equal(e.findEmoji('x'), undefined)
})

test('searchEmojis: exact shortcode first, German words too', () => {
  assert.equal(e.searchEmojis('joy')[0]?.char, '😂')
  assert.equal(e.searchEmojis(':fire:')[0]?.char, '🔥')
  assert.ok(e.searchEmojis('herz').length > 0)
  assert.deepEqual(e.searchEmojis('   '), [])
})

test('withTone: one person takes the tone, families and objects do not', () => {
  assert.equal(e.withTone('👍', 3), '👍\u{1F3FD}')
  assert.equal(e.withTone('👍\u{1F3FB}', 3), '👍\u{1F3FB}')
  assert.equal(e.withTone('🔥', 3), '🔥')
  assert.equal(e.withTone('👨‍👩‍👧', 3), '👨‍👩‍👧')
  assert.equal(e.withTone('👍', 0), '👍')
})

test('emojiOnlyCount: only emoji (flags and keycaps too), else 0', () => {
  assert.equal(e.emojiOnlyCount('😂 🔥'), 2)
  assert.equal(e.emojiOnlyCount('🇩🇪1️⃣'), 2)
  assert.equal(e.emojiOnlyCount('😂 haha'), 0)
  assert.equal(e.emojiOnlyCount(''), 0)
  assert.equal(e.emojiOnlyCount('😂'.repeat(30)), 0)
})

test('shortcodes: replaced only when known; the query before the caret', () => {
  assert.equal(e.replaceShortcodes('so :joy: und :gibtsnicht:'), 'so 😂 und :gibtsnicht:')
  assert.equal(e.shortcodeQuery('hallo :fi'), 'fi')
  assert.equal(e.shortcodeQuery('12:30'), null)
  assert.equal(e.shortcodeQuery(':f'), null)
})

test('favourites: toggle, the limit, drop', () => {
  for (const k of [...e.getFavorites()]) e.toggleFavorite(k)
  assert.equal(e.toggleFavorite('😂'), true)
  assert.ok(e.isFavorite('😂'))
  assert.equal(e.toggleFavorite('😂'), false)
  for (let i = 0; i < e.FAV_MAX; i++) e.toggleFavorite(`k${i}`)
  assert.equal(e.toggleFavorite('one-too-many'), false)
  assert.ok(!e.isFavorite('one-too-many'))
  e.dropFavorites(e.getFavorites())
  assert.deepEqual(e.getFavorites(), [])
})

test('frequently used: the one used most comes first, without its tone', () => {
  for (let i = 0; i < 3; i++) e.pushRecent('🔥')
  e.pushRecent('👍🏽')
  const r = e.getRecent()
  assert.equal(r[0], '🔥')
  assert.ok(r.includes('👍'))
  assert.equal(e.quickReactions().length, 6)
})

test('emoticons: free-standing only, never in code or words', () => {
  assert.equal(convertEmoticons('hi :) du'), 'hi 🙂 du')
  assert.equal(convertEmoticons('<3'), '❤️')
  assert.equal(convertEmoticons('`:)` und http://x.de/:)'), '`:)` und http://x.de/:)')
  assert.equal(convertEmoticons('8) Eier'), '8) Eier')
  assert.equal(convertEmoticons('a:)b'), 'a:)b')
})

test('time tokens: parse, styles, out of range', () => {
  assert.deepEqual(t.parseTimeToken('<t:1767225600:R>'), { at: 1767225600000, style: 'R' })
  assert.equal(t.parseTimeToken('<t:1767225600>').style, 'f')
  assert.equal(t.parseTimeToken('<t:9999999999999>'), null)
  assert.equal(t.parseTimeToken('<t:12:x>'), null)
  const now = new Date(2026, 11, 31, 12, 0).getTime()
  assert.equal(t.formatTime(now - 2 * 86_400_000, 'R', now), 'vorgestern')
  assert.equal(t.formatTime(now - 5 * 60_000, 'R', now), 'vor 5 Minuten')
  assert.equal(t.formatTime(new Date(2026, 11, 24, 19, 5).getTime(), 't'), '19:05')
})

test('/zeit: today, tomorrow, a date, the next one once it is over', () => {
  const now = new Date(2026, 11, 31, 15, 0)
  const at = (arg) => {
    const r = t.timeTokenFrom(arg, now)
    assert.ok('token' in r, arg)
    return new Date(Number(/<t:(\d+):F>/.exec(r.token)[1]) * 1000)
  }
  assert.equal(at('20:00').getDate(), 31)
  // Already past today: tomorrow.
  assert.equal(at('10:00').getDate(), 1)
  assert.equal(at('morgen 18:30').getDate(), 1)
  assert.equal(at('24.12. 19:00').getFullYear(), 2027)
  assert.equal(at('31.12. 19:00').getFullYear(), 2026)
  assert.equal(at('29.02. 12:00').getFullYear(), 2028)
  assert.ok('error' in t.timeTokenFrom('25:00', now))
  assert.ok('error' in t.timeTokenFrom('31.02.2027 10:00', now))
  assert.ok('error' in t.timeTokenFrom('irgendwann', now))
})

test('/zeit 29.02. after this year\'s leap day waits for the next one', () => {
  const r = t.timeTokenFrom('29.02. 20:00', new Date(2028, 2, 1, 10, 0))
  const d = new Date(Number(/<t:(\d+):F>/.exec(r.token)[1]) * 1000)
  assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()], [2032, 1, 29, 20])
})

test('emoji search: only underscores finds nothing', () => {
  assert.deepEqual(e.searchEmojis('_'), [])
  assert.deepEqual(e.searchEmojis(':__:'), [])
})

test('emoticons stay as typed in a code span over two lines', () => {
  assert.equal(convertEmoticons('`x\n:) `'), '`x\n:) `')
})

test('text symbols alone stay text-sized, real emoji go big', async () => {
  const { emojiOnlyCount } = await import('../src/lib/emoji.ts')
  assert.equal(emojiOnlyCount('©'), 0)
  assert.equal(emojiOnlyCount('™'), 0)
  assert.equal(emojiOnlyCount('❤'), 1)
  assert.equal(emojiOnlyCount('©️'), 1)
  assert.equal(emojiOnlyCount('😀 👍'), 2)
})

test('search ignores accents and ß', async () => {
  const { searchEmojis } = await import('../src/lib/emoji.ts')
  const plain = searchEmojis('herz').map((x) => x.char)
  assert.ok(plain.length > 0)
  assert.deepEqual(searchEmojis('HERZ').map((x) => x.char), plain)
  assert.deepEqual(searchEmojis('hérz').map((x) => x.char), plain)
})
