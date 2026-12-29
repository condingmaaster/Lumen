import assert from 'node:assert/strict'
import { test } from 'node:test'
import WebSocket from 'ws'
import { MinecraftLeg } from '../src/mc.js'
import { GroupMixer } from '../src/mixer.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const UUID = '0f0e0d0c-0b0a-4908-8706-050403020100'

test('minecraft leg reports group members per server and drops them on disconnect', async () => {
  /** @type {[string, string, any[]][]} */
  const reports = []
  const mixers = new Map([['talk', new GroupMixer()]])
  const leg = new MinecraftLeg({ token: 'tok', host: '127.0.0.1', port: 0, mixers, onMembers: (g, s, m) => reports.push([g, s, m]) })
  const port = await leg.start()
  const ws = new WebSocket(`ws://127.0.0.1:${port}/mc?token=tok`)
  await new Promise((r) => ws.once('open', r))
  ws.send(JSON.stringify({ t: 'hello', server: 'lobby', groups: ['talk', 'unknown'] }))
  ws.send(JSON.stringify({ t: 'join', group: 'talk', uuid: UUID.toUpperCase(), name: 'Steve' }))
  ws.send(JSON.stringify({ t: 'join', group: 'unknown', uuid: UUID, name: 'Steve' }))
  await sleep(50)
  assert.deepEqual(reports.at(-1), ['talk', 'mc:lobby', [{ id: `bridge:mc:${UUID}`, name: 'Steve', source: 'minecraft', avatar_url: null }]])
  ws.send(JSON.stringify({ t: 'leave', group: 'talk', uuid: UUID }))
  await sleep(50)
  assert.deepEqual(reports.at(-1), ['talk', 'mc:lobby', []])

  ws.send(JSON.stringify({ t: 'join', group: 'talk', uuid: UUID, name: 'Steve' }))
  await sleep(50)
  assert.equal(reports.at(-1)?.[2].length, 1)
  ws.close()
  await sleep(50)
  assert.deepEqual(reports.at(-1), ['talk', 'mc:lobby', []], 'a closed server has nobody in the group any more')
  await leg.stop()
})
