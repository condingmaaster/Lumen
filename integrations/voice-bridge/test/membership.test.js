import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { MembershipReporter } from '../src/membership.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const groups = [
  { key: 'talk', name: 'Talk', lumenChannel: 'chan-1', discordChannel: '42' },
  { key: 'talk2', name: 'Talk 2', lumenChannel: 'chan-1', discordChannel: null },
  { key: 'mc-only', name: 'MC', lumenChannel: null, discordChannel: null },
]
const anna = { id: 'bridge:dc:1', name: 'Anna', source: 'discord', avatar_url: 'https://cdn.discordapp.com/a.png' }
const steve = { id: 'bridge:mc:0f0e0d0c-0b0a-4908-8706-050403020100', name: 'Steve', source: 'minecraft', avatar_url: null }

/** fetch stand-in that records the reports */
function recorder({ fail = false, delayMs = 0 } = {}) {
  /** @type {{ url: string, auth: string, body: any }[]} */
  const calls = []
  const state = { fail }
  /** @type {typeof fetch} */
  const fetch = async (url, init) => {
    calls.push({ url: String(url), auth: /** @type {any} */ (init?.headers).authorization, body: JSON.parse(String(init?.body)) })
    if (delayMs) await sleep(delayMs)
    if (state.fail) throw new Error('connection refused')
    return /** @type {Response} */ ({ ok: true, status: 204 })
  }
  return { calls, fetch, state }
}

test('membership: debounced full list per Lumen channel, deduped over groups and places', async () => {
  const r = recorder()
  const rep = new MembershipReporter({ apiUrl: 'https://lumen.test/', token: 'tok', groups, fetch: r.fetch, debounceMs: 30, heartbeatMs: 60_000 })
  rep.start()
  await sleep(10)
  // the first report goes out right away (empty: clears what a previous run left)
  assert.equal(r.calls.length, 1)
  assert.equal(r.calls[0].url, 'https://lumen.test/bridge/voice')
  assert.equal(r.calls[0].auth, 'Bearer tok')
  assert.deepEqual(r.calls[0].body, { channel_id: 'chan-1', members: [] })

  rep.set('talk', 'discord', [anna])
  rep.set('talk', 'mc:lobby', [steve])
  rep.set('talk2', 'mc:survival', [steve]) // same player in the other group of the same channel
  rep.set('mc-only', 'mc:lobby', [steve]) // group without a Lumen channel: ignored
  await sleep(80)
  assert.equal(r.calls.length, 2, 'changes within the debounce window coalesce')
  assert.deepEqual(r.calls[1].body, { channel_id: 'chan-1', members: [anna, steve] })

  // unchanged list: nothing sent
  rep.set('talk', 'discord', [anna])
  await sleep(60)
  assert.equal(r.calls.length, 2)

  rep.set('talk', 'mc:lobby', [])
  rep.set('talk2', 'mc:survival', [])
  await sleep(60)
  assert.deepEqual(r.calls.at(-1)?.body.members, [anna])

  await rep.stop()
  assert.deepEqual(r.calls.at(-1)?.body, { channel_id: 'chan-1', members: [] })
  const n = r.calls.length
  rep.set('talk', 'discord', [anna]) // legs tearing down after stop: ignored
  await sleep(60)
  assert.equal(r.calls.length, n)
})

test('membership: heartbeat resends, failures never throw and are retried', async () => {
  const r = recorder({ fail: true })
  const rep = new MembershipReporter({ apiUrl: 'http://127.0.0.1:1', token: 't', groups, fetch: r.fetch, debounceMs: 5, heartbeatMs: 40 })
  rep.start()
  rep.set('talk', 'discord', [anna])
  await sleep(110)
  const failed = r.calls.length
  assert.ok(failed >= 3, `retried (${failed} calls)`)
  r.state.fail = false
  await sleep(60)
  assert.ok(r.calls.length > failed)
  assert.deepEqual(r.calls.at(-1)?.body.members, [anna])
  await rep.stop()
})

test('membership: one report in flight per channel, the newest list wins', async () => {
  const r = recorder({ delayMs: 40 })
  const rep = new MembershipReporter({ apiUrl: 'https://lumen.test', token: 't', groups, fetch: r.fetch, debounceMs: 1, heartbeatMs: 60_000 })
  rep.start() // first (empty) report is now in flight for 40 ms
  await sleep(5)
  rep.set('talk', 'discord', [anna])
  await sleep(5)
  rep.set('talk', 'mc:lobby', [steve])
  await sleep(5)
  assert.equal(r.calls.length, 1, 'waits for the report in flight')
  await sleep(120)
  assert.equal(r.calls.length, 2, 'then sends once with the newest list')
  assert.deepEqual(r.calls[1].body.members, [anna, steve])
  await rep.stop()
})

test('membership: talks to a real HTTP endpoint', async () => {
  /** @type {any[]} */
  const got = []
  const srv = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      got.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(body) })
      res.writeHead(req.headers.authorization === 'Bearer secret' ? 204 : 403).end()
    })
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(undefined)))
  const addr = /** @type {import('node:net').AddressInfo} */ (srv.address())
  const rep = new MembershipReporter({ apiUrl: `http://127.0.0.1:${addr.port}`, token: 'secret', groups, debounceMs: 5, heartbeatMs: 60_000 })
  rep.start()
  rep.set('talk', 'discord', [anna])
  await sleep(100)
  await rep.stop()
  await new Promise((r) => srv.close(() => r(undefined)))
  assert.deepEqual(got.map((g) => g.body.members.length), [0, 1, 0])
  assert.ok(got.every((g) => g.path === '/bridge/voice' && g.auth === 'Bearer secret'))
})
