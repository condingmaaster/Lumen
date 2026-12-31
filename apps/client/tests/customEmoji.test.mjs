// Custom emoji text (lib/customEmoji.ts): shortcodes, tokens, plain text, jumbo size.
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

const { useStore } = await import('../src/lib/store.ts')
const { resolveShortcodes, plainText, jumboCount, stickerIdOf } = await import('../src/lib/customEmoji.ts')

const ID = '0123abcd-0000-4000-8000-00000000beef'
const space = (emojis) => ({ id: 's1', name: 'S', categories: [], emojis, stickers: [] })

beforeEach(() => useStore.setState({ spaces: [] }))

test('a token stays as it is, also with no custom emoji anywhere', () => {
  assert.equal(resolveShortcodes(`<:smile:${ID}>`), `<:smile:${ID}>`)
  assert.equal(resolveShortcodes(':smile: hi'), '😄 hi')
  assert.equal(resolveShortcodes(':gibtsnicht:'), ':gibtsnicht:')
})

test('custom names win and become tokens', () => {
  useStore.setState({ spaces: [space([{ id: ID, name: 'smile', animated: true }])] })
  assert.equal(resolveShortcodes(':Smile:'), `<a:smile:${ID}>`)
  assert.equal(resolveShortcodes(`<a:smile:${ID}> :smile:`), `<a:smile:${ID}> <a:smile:${ID}>`)
})

test('plain text: tokens as :name:, spoilers covered unless asked', () => {
  assert.equal(plainText(`hi <:party:${ID}>`, true), 'hi :party:')
  assert.equal(plainText('a ||geheim|| b', false), 'a ▒▒▒ b')
  assert.equal(plainText('`a || b` ||x||', false), '`a || b` ▒▒▒')
  assert.equal(plainText('a ||geheim|| b', true), 'a ||geheim|| b')
})

test('jumbo: only emoji, up to 27', () => {
  assert.equal(jumboCount(`<:a1:${ID}> 😀`), 2)
  assert.equal(jumboCount('😀 hallo'), 0)
  assert.equal(jumboCount('😀'.repeat(28)), 0)
  assert.equal(jumboCount(''), 0)
  assert.equal(stickerIdOf(` <sticker:${ID}> `), ID)
})

test('a backslash keeps :shortcode: as text', () => {
  assert.equal(resolveShortcodes('\\:smile: :smile:'), '\\:smile: 😄')
})
