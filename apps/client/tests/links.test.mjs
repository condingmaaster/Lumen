// Message and channel links (lib/links.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { messageLink, channelLink, parseMessageLink } = await import('../src/lib/links.ts')

test('our own links come back as channel and message', () => {
  assert.deepEqual(parseMessageLink(messageLink('c-1', 'm-2')), { channelId: 'c-1', messageId: 'm-2' })
  assert.deepEqual(parseMessageLink(channelLink('c-1')), { channelId: 'c-1', messageId: null })
  // This page as the web app (here: the test's localhost).
  assert.deepEqual(parseMessageLink('http://localhost:5173/#/m/a/b'), { channelId: 'a', messageId: 'b' })
})

test('anything else is no message link', () => {
  for (const u of ['https://example.com/app/#/m/a/b', `${channelLink('a')}/x`, `${messageLink('a', 'b')}?x`, 'http://localhost:5173/#/m/a', 'http://localhost:5173/#/m/a b/c'])
    assert.equal(parseMessageLink(u), null, u)
})
