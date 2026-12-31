// Column layout (lib/layout.ts) and notices (lib/toast.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'

const l = await import('../src/lib/layout.ts')
const t = await import('../src/lib/toast.ts')

test('columns move one step, never past the edge; widths are clamped', () => {
  l.resetLayout()
  l.shiftColumn('rail', -1)
  assert.deepEqual(l.useLayout.getState().order, l.COLUMNS)
  l.shiftColumn('rail', 1)
  assert.deepEqual(l.useLayout.getState().order, ['sidebar', 'rail', 'chat', 'side'])
  l.setColumnOrder(['chat', 'chat', 'rail', 'side'])
  assert.deepEqual(l.useLayout.getState().order, l.COLUMNS)
  l.setColumnWidth('sidebar', 99999)
  assert.equal(l.useLayout.getState().widths.sidebar, l.WIDTH_RANGE.sidebar.max)
  assert.equal(l.isDefaultLayout(l.useLayout.getState()), false)
  l.resetLayout()
  assert.equal(l.isDefaultLayout(l.useLayout.getState()), true)
})

test('notices: the same twice refreshes, at most 4 stay', () => {
  t.useToasts.setState({ items: [] })
  t.toast('a')
  t.toast('a')
  assert.equal(t.useToasts.getState().items.length, 1)
  for (const x of ['b', 'c', 'd', 'e']) t.toast(x)
  const live = t.useToasts.getState().items.filter((x) => x.leaving === undefined)
  assert.deepEqual(live.map((x) => x.text), ['b', 'c', 'd', 'e'])
  const id = live[0].id
  t.dismissToast(id, 1)
  t.dismissToast(id, -1)
  assert.equal(t.useToasts.getState().items.find((x) => x.id === id).leaving, 1)
  t.removeToast(id)
  assert.ok(!t.useToasts.getState().items.some((x) => x.id === id))
})
