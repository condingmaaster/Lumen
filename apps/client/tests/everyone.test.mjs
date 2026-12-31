// @everyone / @here detection (lib/everyone.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { hasPingAll } = await import('../src/lib/everyone.ts')

test('@everyone and @here count as a whole word', () => {
  for (const t of ['@everyone', 'Hey @here!', 'los (@everyone)', '@Everyone kommt']) assert.ok(hasPingAll(t), t)
})

test('not in mail addresses, links, code or longer names', () => {
  for (const t of ['max@everyone.de', 'https://x.com/@everyone', '`@everyone`', '@everyones', '@here-team', '@here.com', 'kein ping']) assert.ok(!hasPingAll(t), t)
})
