// Dock logic (lib/dock.ts): docking, the limits, Ctrl+Shift+T, ordering, swapping zones, windows and saved layouts.
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'

const d = await import('../src/lib/dock.ts')
const { useDock } = d
const chats = () => useDock.getState().chats.map((c) => `${c.channelId}@${c.side}`)
const pops = () => useDock.getState().pops.map((p) => p.channelId)

beforeEach(() => {
  d.resetDock()
  // Empty the Ctrl+Shift+T memory of earlier tests.
  while (d.reopenClosed()) d.resetDock()
})

test('docking adds a chat, docking again moves it', () => {
  d.dockChat('a', 'right')
  d.dockChat('b', 'left')
  d.dockChat('a', 'top')
  assert.deepEqual(chats(), ['b@left', 'a@top'])
})

test('over the limit the oldest gives way, never the new one', () => {
  for (let i = 0; i <= d.MAX_DOCKED_CHATS; i++) d.dockChat(`c${i}`)
  const ids = useDock.getState().chats.map((c) => c.channelId)
  assert.equal(ids.length, d.MAX_DOCKED_CHATS)
  assert.ok(!ids.includes('c0'))
  assert.ok(ids.includes(`c${d.MAX_DOCKED_CHATS}`))
})

test('Ctrl+Shift+T brings back the last closed panel at its place', () => {
  d.dockChat('a')
  d.dockChat('b')
  d.dockChat('c')
  d.undockChat('b')
  assert.equal(d.reopenClosed(), 'b')
  assert.deepEqual(chats(), ['a@right', 'b@right', 'c@right'])
  assert.equal(d.reopenClosed(), null)
})

test('a panel closed only to move on (keep=false) is not brought back', () => {
  d.dockChat('a')
  d.undockChat('a', false)
  assert.equal(d.reopenClosed(), null)
})

test('a chat is docked or floating, never both', () => {
  d.dockChat('a')
  d.popChat('a')
  assert.deepEqual(chats(), [])
  assert.deepEqual(pops(), ['a'])
  d.dockChat('a')
  assert.deepEqual(pops(), [])
  assert.deepEqual(chats(), ['a@right'])
})

test('at most MAX_POPS windows; the oldest closes', () => {
  for (let i = 0; i <= d.MAX_POPS; i++) d.popChat(`w${i}`)
  assert.equal(pops().length, d.MAX_POPS)
  assert.ok(!pops().includes('w0'))
})

test('moveDocked and shiftDocked reorder only within the zone', () => {
  d.dockChat('a', 'right')
  d.dockChat('x', 'left')
  d.dockChat('b', 'right')
  d.dockChat('c', 'right')
  d.moveDocked('c', 'a')
  assert.deepEqual(chats(), ['c@right', 'a@right', 'x@left', 'b@right'])
  d.shiftDocked('b', -1)
  assert.deepEqual(chats(), ['c@right', 'b@right', 'x@left', 'a@right'])
  // Nothing before the first one of its zone.
  d.shiftDocked('c', -1)
  assert.deepEqual(chats(), ['c@right', 'b@right', 'x@left', 'a@right'])
})

test('swapZones flips panels, sizes and the call', () => {
  d.dockChat('a', 'left')
  d.dockChat('b', 'top')
  d.setDockSize('left', 300)
  d.dockCall('right')
  d.setDockTabs('left', true)
  d.swapZones('left')
  assert.equal(useDock.getState().tabs.right, true)
  assert.equal(useDock.getState().tabs.left, undefined)
  assert.equal(useDock.getState().active.right, 'a')
  assert.deepEqual(chats(), ['a@right', 'b@top'])
  assert.equal(useDock.getState().sizes.right, d.clampDock('left', 300))
  assert.equal(useDock.getState().call, 'left')
})

test('closeZone closes one zone and each panel can come back', () => {
  d.dockChat('a', 'left')
  d.dockChat('b', 'left')
  d.dockChat('c', 'right')
  d.closeZone('left')
  assert.deepEqual(chats(), ['c@right'])
  d.reopenClosed()
  d.reopenClosed()
  assert.deepEqual(chats().sort(), ['a@left', 'b@left', 'c@right'])
})

test('fitPop keeps a window on screen and within its limits', () => {
  const box = d.fitPop(99999, -50, 10, 99999)
  assert.ok(box.width >= d.POP_MIN.width)
  assert.ok(box.top >= 8)
  assert.ok(box.left <= 1280 - 120)
  // Fully on screen top to bottom (node has no window: 1280 × 800).
  assert.ok(box.top + box.height <= 800 - 8)
})

test('a saved layout comes back, and junk in it is dropped', () => {
  d.dockChat('a', 'left')
  d.popChat('w')
  const snap = JSON.parse(JSON.stringify(d.dockSnapshot()))
  d.resetDock()
  d.restoreDock(snap)
  assert.deepEqual(chats(), ['a@left'])
  assert.deepEqual(pops(), ['w'])
  d.restoreDock({ chats: [{ channelId: 5 }, null, { channelId: 'ok', side: 'nowhere' }], pops: 'x', sizes: { left: 'big' } })
  assert.deepEqual(pops(), [])
  assert.deepEqual(chats(), [])
  assert.equal(useDock.getState().sizes.left, undefined)
})

test('snapZone: the nearest edge within SNAP px, null for a tiny column', () => {
  const chat = { left: 0, top: 0, width: 800, height: 600 }
  assert.equal(d.snapZone(10, 300, chat), 'left')
  assert.equal(d.snapZone(795, 300, chat), 'right')
  assert.equal(d.snapZone(400, 590, chat), 'bottom')
  assert.equal(d.snapZone(400, 300, chat), null)
  assert.equal(d.snapZone(10, 10, { left: 0, top: 0, width: 200, height: 200 }), null)
})

test('a closed window comes back with Ctrl+Shift+T where it was', () => {
  d.popChat('w')
  d.placePop('w', { left: 200, top: 100, width: 420, height: 500 })
  d.closePop('w')
  assert.deepEqual(pops(), [])
  assert.equal(d.reopenClosed(), 'w')
  const w = useDock.getState().pops[0]
  assert.deepEqual([w.left, w.top, w.width, w.height], [200, 100, 420, 500])
})

test('with the dock full, a closed panel comes back as a window', () => {
  for (let i = 0; i < d.MAX_DOCKED_CHATS; i++) d.dockChat(`c${i}`)
  d.undockChat('c0')
  d.dockChat('extra')
  assert.equal(d.reopenClosed(), 'c0')
  assert.ok(pops().includes('c0'))
  assert.equal(useDock.getState().chats.length, d.MAX_DOCKED_CHATS)
})

test('snap, maximise and back to the box from before', () => {
  d.popChat('w')
  d.placePop('w', { left: 200, top: 100, width: 420, height: 500 })
  d.snapPop('w', 'left')
  let w = useDock.getState().pops[0]
  assert.equal(w.snap, 'left')
  assert.equal(w.left, 8)
  d.toggleMaxPop('w')
  w = useDock.getState().pops[0]
  assert.equal(w.snap, undefined)
  assert.equal(w.width, 1280 - 16)
  d.toggleMaxPop('w')
  w = useDock.getState().pops[0]
  assert.deepEqual([w.left, w.top, w.width, w.height, w.restore], [200, 100, 420, 500, undefined])
})
