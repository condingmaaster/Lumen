// End-to-end smoke test against a running dev gateway (./dev.sh with LUMEN_DEV=1).
// Creates/reuses two test accounts (verified via the dev mail outbox) and exercises
// REST + WebSocket flows. Run: node --experimental-websocket scripts/e2e.mjs
import { readFileSync, readdirSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { randomBytes, randomUUID } from 'node:crypto'

const API = process.env.LUMEN_API ?? 'http://127.0.0.1:8740'
const WS = API.replace(/^http/, 'ws') + '/ws'
const OUTBOX = 'data/outbox'
const ACCOUNTS = 'data/test-accounts.local.json' // gitignored (data/, *.local.*)

let failures = 0
const ok = (cond, label) => {
  console.log(`${cond ? '✔' : '✘'} ${label}`)
  if (!cond) failures++
}

async function call(method, path, token, body) {
  const headers = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = 'application/json'
  const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  return { status: res.status, data }
}

function verifyTokenFor(email) {
  const files = readdirSync(OUTBOX)
    .map((f) => `${OUTBOX}/${f}`)
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  for (const f of files) {
    const raw = readFileSync(f, 'utf8')
    if (!raw.includes(email)) continue
    const decoded = raw.replace(/=\r?\n/g, '').replace(/=3D/g, '=')
    const m = decoded.match(/verify\?token=([A-Za-z0-9_-]+)/)
    if (m) return m[1]
  }
  return null
}

async function ensureAccount(username) {
  const store = existsSync(ACCOUNTS) ? JSON.parse(readFileSync(ACCOUNTS, 'utf8')) : {}
  let acc = store[username]
  if (!acc) {
    acc = { email: `${username.toLowerCase()}@lumen.test`, password: randomBytes(12).toString('base64url') }
    const r = await call('POST', '/auth/register', null, { email: acc.email, username, password: acc.password })
    if (r.status >= 300) throw new Error(`register ${username}: ${r.status} ${JSON.stringify(r.data)}`)
    await new Promise((res) => setTimeout(res, 1500))
    const t = verifyTokenFor(acc.email)
    if (!t) throw new Error(`no verify mail for ${acc.email}`)
    const v = await call('POST', '/auth/verify', null, { token: t })
    if (v.status >= 300) throw new Error(`verify ${username}: ${v.status} ${JSON.stringify(v.data)}`)
    store[username] = acc
    writeFileSync(ACCOUNTS, JSON.stringify(store, null, 2), { mode: 0o600 })
  }
  const l = await call('POST', '/auth/login', null, { email: acc.email, password: acc.password, device_name: 'e2e' })
  if (l.status !== 200) throw new Error(`login ${username}: ${l.status} ${JSON.stringify(l.data)}`)
  return { username, token: l.data.access_token, id: l.data.user.id }
}

function connect(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS)
    const frames = []
    const waiters = []
    ws.onopen = () => ws.send(JSON.stringify({ op: 'hello', protocol: 1, token }))
    ws.onerror = (e) => reject(e)
    ws.onmessage = (ev) => {
      const f = JSON.parse(ev.data)
      frames.push(f)
      for (const w of [...waiters]) if (w.pred(f)) {
        waiters.splice(waiters.indexOf(w), 1)
        w.resolve(f)
      }
      if (f.op === 'ready') resolve(client)
    }
    const client = {
      ws,
      frames,
      send: (f) => ws.send(JSON.stringify(f)),
      wait: (pred, ms = 3000) =>
        new Promise((res, rej) => {
          const hit = frames.find(pred)
          if (hit) {
            frames.splice(frames.indexOf(hit), 1)
            return res(hit)
          }
          const w = { pred, resolve: (f) => (frames.splice(frames.indexOf(f), 1), res(f)) }
          waiters.push(w)
          setTimeout(() => {
            const i = waiters.indexOf(w)
            if (i >= 0) {
              waiters.splice(i, 1)
              rej(new Error('timeout waiting for frame'))
            }
          }, ms)
        }),
      ready: () => frames.find((f) => f.op === 'ready'),
    }
  })
}

const safe = async (label, fn) => {
  try {
    await fn()
  } catch (e) {
    ok(false, `${label}: ${e.message}`)
  }
}

const a = await ensureAccount('E2E_Alpha')
const b = await ensureAccount('E2E_Beta')
const A = await connect(a.token)
const B = await connect(b.token)
const ready = A.ready()
ok(ready.spaces.length >= 1 && ready.spaces[0].name === 'Cousin SMP', 'READY contains the Cousin SMP space')
ok((ready.spaces[0].members ?? []).some((u) => u.id === b.id), 'space members include the other account')
const textChannels = ready.spaces[0].categories.flatMap((c) => c.channels).filter((c) => c.kind === 'text')
const text = textChannels.find((c) => c.name === 'memes') ?? textChannels[0]
const voiceCh = ready.spaces[0].categories.flatMap((c) => c.channels).find((c) => c.kind === 'voice')

await safe('space message', async () => {
  const nonce = randomUUID()
  A.send({ op: 'send_message', channel_id: text.id, nonce, content: 'e2e hallo 👋' })
  const mine = await A.wait((f) => f.op === 'message_create' && f.message.nonce === nonce)
  const theirs = await B.wait((f) => f.op === 'message_create' && f.message.id === mine.message.id)
  ok(theirs.message.nonce === null, 'message relayed; nonce hidden from others')
  const hist = await call('GET', `/channels/${text.id}/messages?limit=5`, b.token)
  ok(hist.data.some((m) => m.id === mine.message.id), 'message is in relay-cache history')

  B.send({ op: 'send_message', channel_id: text.id, nonce: randomUUID(), content: 'antwort', reply_to: mine.message.id })
  const rep = await A.wait((f) => f.op === 'message_create' && f.message.reply_to?.id === mine.message.id)
  ok(!!rep, 'reply carries reply_to')
  await call('DELETE', `/channels/${text.id}/messages/${rep.message.id}`, b.token)

  const r1 = await call('PUT', `/channels/${text.id}/messages/${mine.message.id}/reactions/${encodeURIComponent('🔥')}`, b.token)
  ok(r1.status === 204, 'reaction added')
  const ru = await A.wait((f) => f.op === 'reaction_update' && f.message_id === mine.message.id)
  ok(ru.reactions[0]?.emoji === '🔥' && ru.reactions[0].user_ids.includes(b.id), 'reaction_update broadcast')

  const ed = await call('PATCH', `/channels/${text.id}/messages/${mine.message.id}`, a.token, { content: 'e2e bearbeitet' })
  ok(ed.status === 200 && ed.data.edited_at, 'edit by author')
  const edB = await call('PATCH', `/channels/${text.id}/messages/${mine.message.id}`, b.token, { content: 'hack' })
  ok(edB.status === 403, 'edit by non-author rejected')
  await B.wait((f) => f.op === 'message_update' && f.message.id === mine.message.id)
  const del = await call('DELETE', `/channels/${text.id}/messages/${mine.message.id}`, a.token)
  ok(del.status === 204, 'delete by author')
  await B.wait((f) => f.op === 'message_delete' && f.message_id === mine.message.id)
  ok(true, 'message_delete broadcast')
})

await safe('typing', async () => {
  A.send({ op: 'typing', channel_id: text.id })
  const t = await B.wait((f) => f.op === 'typing' && f.user_id === a.id)
  ok(!!t, 'typing relayed with user_id')
})

await safe('friends', async () => {
  await call('DELETE', `/friends/${b.id}`, a.token)
  const req = await call('POST', '/friends', a.token, { username: b.username })
  ok(req.status === 200 && req.data.kind === 'outgoing', 'friend request sent')
  await B.wait((f) => f.op === 'friend_update' && f.friend.user.id === a.id && f.friend.kind === 'incoming')
  const acc = await call('PUT', `/friends/${a.id}`, b.token)
  ok(acc.data?.kind === 'friend', 'friend request accepted')
  await A.wait((f) => f.op === 'friend_update' && f.friend.kind === 'friend')
  ok(true, 'friend_update reaches requester')
})

let dm
await safe('dm', async () => {
  const r = await call('POST', '/dms', a.token, { user_ids: [b.id] })
  dm = r.data
  ok(r.status === 200 && dm.kind === 'dm', 'DM created')
  const again = await call('POST', '/dms', a.token, { user_ids: [b.id] })
  ok(again.data.id === dm.id, '1:1 DM deduplicated')
  const nonce = randomUUID()
  A.send({ op: 'send_message', channel_id: dm.id, nonce, content: 'privat' })
  const dmMsg = await B.wait((f) => f.op === 'message_create' && f.message.channel_id === dm.id)
  ok(true, 'DM message delivered')
  await call('DELETE', `/channels/${dm.id}/messages/${dmMsg.message.id}`, a.token)
})

await safe('presence', async () => {
  A.send({ op: 'set_presence', status: 'dnd', custom_status: 'baut' })
  const p = await B.wait((f) => f.op === 'presence_update' && f.presence.user_id === a.id && f.presence.status === 'dnd')
  ok(p.presence.custom_status === 'baut', 'presence update with custom status')
  A.send({ op: 'set_presence', status: 'online', custom_status: null })
})

await safe('voice', async () => {
  const t = await call('POST', '/voice/token', a.token, { room: voiceCh.id })
  ok(t.status === 200 && t.data.token, 'voice token for space voice channel')
  const bad = await call('POST', '/voice/token', a.token, { room: randomUUID() })
  ok(bad.status === 403 || bad.status === 404, 'voice token for foreign room rejected')
  A.send({ op: 'voice_join', channel_id: voiceCh.id, self_mute: false, self_deaf: false })
  await B.wait((f) => f.op === 'voice_state_update' && f.state.user_id === a.id && f.state.channel_id === voiceCh.id)
  ok(true, 'voice_state_update broadcast')
  A.send({ op: 'voice_update', self_mute: true })
  await B.wait((f) => f.op === 'voice_state_update' && f.state.user_id === a.id && f.state.self_mute)
  ok(true, 'voice_update mute broadcast')
  A.send({ op: 'voice_leave' })
  await B.wait((f) => f.op === 'voice_state_remove' && f.user_id === a.id)
  ok(true, 'voice_leave broadcast')
})

await safe('call', async () => {
  const t = await call('POST', '/voice/token', a.token, { room: dm.id })
  ok(t.status === 200, 'voice token for DM call')
  A.send({ op: 'voice_join', channel_id: dm.id, self_mute: false, self_deaf: false })
  A.send({ op: 'call_ring', channel_id: dm.id })
  const c = await B.wait((f) => f.op === 'call_update' && f.call.channel_id === dm.id && f.call.ringing.includes(b.id))
  ok(!!c, 'callee is rung')
  B.send({ op: 'call_decline', channel_id: dm.id })
  await A.wait((f) => f.op === 'call_update' && f.call.channel_id === dm.id && !f.call.ringing.includes(b.id))
  ok(true, 'decline stops ringing')
  A.send({ op: 'voice_leave' })
  await B.wait((f) => f.op === 'call_end' && f.channel_id === dm.id)
  ok(true, 'call ends when last participant leaves')
})

await safe('profile', async () => {
  const p = await call('PATCH', '/me', a.token, { bio: 'e2e bio', accent_color: '#8b5cf6' })
  ok(p.status === 200 && p.data.bio === 'e2e bio', 'profile update')
  await B.wait((f) => f.op === 'user_update' && f.user.id === a.id)
  ok(true, 'user_update reaches related users')
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201ad6f5e2b0000000049454e44ae426082', 'hex')
  const up = await fetch(API + '/me/avatar', { method: 'PUT', headers: { authorization: `Bearer ${a.token}`, 'content-type': 'image/png' }, body: png })
  const me = await up.json()
  ok(up.status === 200 && me.avatar_url, 'avatar upload')
  const img = await fetch(API + me.avatar_url)
  ok(img.status === 200, 'avatar served')
  const bad = await fetch(API + '/me/avatar', { method: 'PUT', headers: { authorization: `Bearer ${a.token}`, 'content-type': 'image/png' }, body: 'not an image' })
  ok(bad.status === 400 || bad.status === 415, 'bad avatar bytes rejected')
})

A.ws.close()
B.ws.close()
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED')
process.exit(failures ? 1 : 0)
