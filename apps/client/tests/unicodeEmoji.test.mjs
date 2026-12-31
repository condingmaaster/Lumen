// Which characters in a message become clickable emoji (lib/emoji.ts emojiParts, used by components/UnicodeEmoji.tsx).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { emojiParts } = await import('../src/lib/emoji.ts')

/** Plain runs stay as they are, clickable emoji become "[char]". */
const shape = (text) => emojiParts(text).map((p) => (typeof p === 'string' ? p : `[${p.char}]`)).join('')

test('emoji become clickable, the text around stays as it is', () => {
  assert.equal(shape('so 😂 gut🔥'), 'so [😂] gut[🔥]')
  assert.equal(shape('👍🏽 und 👨‍👩‍👧'), '[👍🏽] und [👨‍👩‍👧]')
  assert.equal(shape('🇩🇪 Platz 1️⃣'), '[🇩🇪] Platz [1️⃣]')
  assert.equal(shape('❤️'), '[❤️]')
  assert.deepEqual(emojiParts('a😂').map((p) => (typeof p === 'string' ? p : p.at)), ['a', 1])
})

test('text symbols without emoji presentation stay text', () => {
  assert.equal(shape('© 2026 ™ ↔ ❤'), '© 2026 ™ ↔ ❤')
  assert.deepEqual(emojiParts('kein Emoji hier'), ['kein Emoji hier'])
  assert.deepEqual(emojiParts(''), [''])
})
