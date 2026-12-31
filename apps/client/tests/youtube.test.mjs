// YouTube links in messages (components/VideoEmbed.tsx): ids and start times.
import { test } from 'node:test'
import assert from 'node:assert/strict'
const { youtubeLinks } = await import('../src/components/VideoEmbed.tsx')
test('start times in seconds, minutes and hours', () => {
  assert.deepEqual(youtubeLinks('https://youtu.be/dQw4w9WgXcQ?t=1m30s').map((x) => x.start), [90])
  assert.deepEqual(youtubeLinks('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s').map((x) => x.start), [90])
  assert.deepEqual(youtubeLinks('https://youtu.be/dQw4w9WgXcQ?t=1h2m3s x').map((x) => x.start), [3723])
  assert.deepEqual(youtubeLinks('https://youtu.be/dQw4w9WgXcQ').map((x) => x.start), [0])
  assert.deepEqual(youtubeLinks('https://youtu.be/dQw4w9WgXcQ?start=42').map((x) => x.start), [42])
})
