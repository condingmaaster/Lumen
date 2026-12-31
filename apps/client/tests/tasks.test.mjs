// Task lines (lib/tasks.ts) and shared coordinates (lib/search.ts hasCoords).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const t = await import('../src/lib/tasks.ts')
const { hasCoords } = await import('../src/lib/search.ts')

test('task lines with their line numbers, not inside code blocks', () => {
  const text = 'Einkauf:\n[ ] Milch\n[x] Brot\n```\n[ ] kein Task\n```\n[X] Eier'
  assert.deepEqual(t.taskLines(text), [
    { line: 1, text: 'Milch', checked: false },
    { line: 2, text: 'Brot', checked: true },
    { line: 6, text: 'Eier', checked: true },
  ])
  assert.equal(t.hasTask('> [ ] zitiert'), false)
  assert.equal(t.hasTask('[] nix'), false)
  assert.equal(t.hasTask('[ ]'), false)
})

test('fenceParts keeps the language word and the text around', () => {
  const parts = t.fenceParts('a\n```js\nx()\n```b')
  assert.deepEqual(parts.map((p) => [p.code, p.text, p.lang]), [
    [false, 'a\n', undefined],
    [true, 'x()\n', 'js'],
    [false, 'b', undefined],
  ])
})

test('ticking is stored per message, line and text', () => {
  const key = t.taskKey('m1', 1, 'Milch')
  const before = t.taskDone(t.useTasks.getState().done, key, false)
  t.toggleTask(key, false)
  assert.equal(t.taskDone(t.useTasks.getState().done, key, false), !before)
  // Another text on the same line is another task (the message was edited).
  assert.equal(t.taskDone(t.useTasks.getState().done, t.taskKey('m1', 1, 'Hafermilch'), false), false)
})

test('coordinates: at a word start, with or without colon and commas', () => {
  assert.ok(hasCoords('XYZ 80 64 -30'))
  assert.ok(hasCoords('hier xyz: -12, 70, 400 ist es'))
  assert.ok(!hasCoords('abcxyz 1 2 3'))
  assert.ok(!hasCoords('XYZ 80 64'))
})
