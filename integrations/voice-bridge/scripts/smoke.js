// End-to-end smoke test against a real LiveKit server (Discord leg stays off).
//
//   NODE_ENV=production SMOKE_ENV=/path/to/dev.env  ELECTRON_RUN_AS_NODE=1 electron scripts/smoke.js
//   (NODE_ENV=production keeps rtc-node's debug logs quiet)
//
// Reads LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET from the env file (values are never printed),
// starts the hub on a random port with a throwaway room, and checks:
//   1. a wrong plugin token is rejected
//   2. a fake Minecraft player (sine wave over ws) appears in the room as bridge:mc:<uuid> with metadata,
//      and its track carries sound
//   3. while only Minecraft talks, the hub sends nothing back to Minecraft (mix-minus)
//   4. a Lumen participant talking reaches Minecraft as 0x02 frames + a speakers frame
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { AudioFrame, AudioSource, AudioStream, LocalAudioTrack, Room, RoomEvent, TrackKind, TrackPublishOptions, TrackSource } from '@livekit/rtc-node'
import OpusScript from 'opusscript'
import WebSocket from 'ws'
import { decodeMixFrame, encodeMicFrame } from '../src/codec.js'
import { parseConfig } from '../src/config.js'
import { startHub } from '../src/hub.js'
import { mintLiveKitToken } from '../src/jwt.js'
import { rms } from '../src/mixer.js'

const envFile = process.env.SMOKE_ENV ?? '/home/jona/Projekte/Lumen/data/dev.env'
/** @type {Record<string, string>} */
const env = {}
for (const line of readFileSync(envFile, 'utf8').split('\n')) {
  const m = /^\s*(LIVEKIT_URL|LIVEKIT_API_KEY|LIVEKIT_API_SECRET)\s*=\s*(.*?)\s*$/.exec(line)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const room = `bridge-smoke-${randomBytes(4).toString('hex')}`
const pluginToken = randomBytes(16).toString('hex')
const config = parseConfig({ groups: [{ key: 'smoke', name: 'Smoke', lumenChannel: room }] }, { ...env, BRIDGE_PLUGIN_TOKEN: pluginToken, BRIDGE_PORT: '0' })
if (!config.livekit) throw new Error('LIVEKIT_* missing in env file')
const lk = config.livekit

const results = []
const check = (name, ok) => {
  results.push([name, ok])
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const hub = await startHub(config)
const base = `ws://127.0.0.1:${hub.mcPort}/mc`

// 1. wrong token
check(
  'wrong plugin token rejected',
  await new Promise((resolve) => {
    const ws = new WebSocket(`${base}?token=wrong`)
    ws.on('open', () => (ws.close(), resolve(false)))
    ws.on('error', () => resolve(true))
  }),
)

// observer in the Lumen room
const observer = new Room()
let bridged = null
let bridgedRms = 0
observer.on(RoomEvent.TrackSubscribed, async (track, _pub, p) => {
  if (track.kind !== TrackKind.KIND_AUDIO || !p.identity.startsWith('bridge:mc:')) return
  bridged = p
  for await (const f of new AudioStream(track, { sampleRate: 48000, numChannels: 1 })) bridgedRms = Math.max(bridgedRms, rms(f.data))
})
let sawHub = false
observer.on(RoomEvent.ParticipantConnected, (p) => p.identity.startsWith('bridge:hub:') && (sawHub = true))
await observer.connect(lk.url, mintLiveKitToken({ ...lk, identity: 'smoke-observer', name: 'Smoke Observer', room }), { autoSubscribe: true, dynacast: false })
for (const p of observer.remoteParticipants.values()) if (p.identity.startsWith('bridge:hub:')) sawHub = true

// fake Minecraft server
const uuid = randomUUID()
const ws = new WebSocket(`${base}?token=${pluginToken}`)
await new Promise((r, j) => (ws.once('open', r), ws.once('error', j)))
let mixFrames = 0
let mixRms = 0
const speakers = []
const dec = new OpusScript(48000, 1)
ws.on('message', (data, bin) => {
  if (!bin) {
    const m = JSON.parse(data.toString())
    if (m.t === 'speakers') speakers.push(m.names)
    return
  }
  const f = decodeMixFrame(/** @type {Buffer} */ (data))
  if (!f || f.key !== 'smoke') return
  mixFrames++
  const pcm = dec.decode(f.opus)
  mixRms = Math.max(mixRms, rms(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2)))
})
ws.send(JSON.stringify({ t: 'hello', server: 'smoke-server', groups: ['smoke'] }))
ws.send(JSON.stringify({ t: 'join', group: 'smoke', uuid, name: 'SmokeSteve' }))

const enc = new OpusScript(48000, 1, OpusScript.Application.VOIP)
let phase = 0
const talk = setInterval(() => {
  const pcm = Buffer.alloc(1920)
  for (let i = 0; i < 960; i++) pcm.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * 300 * (phase * 960 + i)) / 48000)), i * 2)
  phase++
  ws.send(encodeMicFrame('smoke', uuid, enc.encode(pcm, 960)))
}, 20)

for (let i = 0; i < 100 && !(bridged && bridgedRms > 500); i++) await sleep(100)
check('hub listener hidden from room', !sawHub)
check(`bridge:mc participant appears (${bridged?.identity ?? 'none'})`, bridged?.identity === `bridge:mc:${uuid}`)
let meta = {}
try {
  meta = JSON.parse(bridged?.metadata || '{}')
} catch {}
check('participant name + metadata', bridged?.name === 'SmokeSteve' && meta.bridge === 'minecraft' && meta.username === 'SmokeSteve' && meta.avatar_url === null)
check(`bridged track carries sound (rms ${Math.round(bridgedRms)})`, bridgedRms > 500)
check(`no echo to Minecraft while only Minecraft talks (${mixFrames} frames)`, mixFrames === 0)

// 4. Lumen participant talks → Minecraft hears it
const source = new AudioSource(48000, 1)
await observer.localParticipant.publishTrack(LocalAudioTrack.createAudioTrack('mic', source), new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE }))
let lphase = 0
let feeding = true
const feed = (async () => {
  while (feeding) {
    const d = new Int16Array(960)
    for (let i = 0; i < 960; i++) d[i] = Math.round(9000 * Math.sin((2 * Math.PI * 440 * (lphase * 960 + i)) / 48000))
    lphase++
    await source.captureFrame(new AudioFrame(d, 48000, 1, 960))
  }
})()
for (let i = 0; i < 100 && !(mixFrames > 20 && speakers.length); i++) await sleep(100)
feeding = false
await feed.catch(() => {})
check(`Lumen voice reaches Minecraft (${mixFrames} frames, rms ${Math.round(mixRms)})`, mixFrames > 20 && mixRms > 500)
check(`speakers frame (${JSON.stringify(speakers.at(-1) ?? null)})`, speakers.some((n) => n.includes('Smoke Observer (Lumen)')))

clearInterval(talk)
ws.close()
enc.delete()
dec.delete()
await source.close().catch(() => {})
await observer.disconnect()
await hub.stop()
const failed = results.filter(([, ok]) => !ok).length
console.log(failed ? `${failed} check(s) failed` : 'all checks passed')
process.exit(failed ? 1 : 0)
