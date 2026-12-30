// Lumen leg: LiveKit room of the Lumen voice channel.
//  - one hidden listener per group (identity bridge:hub:<group>) receives every non-bridge participant
//  - every talking Discord/Minecraft person gets an own participant (bridge:dc:… / bridge:mc:…) that
//    publishes just that person's voice, so Lumen shows everyone by name.
import { AudioFrame, AudioSource, AudioStream, LocalAudioTrack, Room, RoomEvent, TrackKind, TrackPublishOptions, TrackSource } from '@livekit/rtc-node'
import { mintLiveKitToken } from './jwt.js'
import { backoff, errText, logger } from './log.js'
import { FRAME_SAMPLES, SAMPLE_RATE } from './mixer.js'

const log = logger('lumen')
const SPEAKER_IDLE_MS = 60_000
const MAX_SPEAKERS = 10
const MAX_PENDING_CAPTURES = 5
/** A hanging connect would keep its speaker slot forever (only live speakers can be evicted). */
const CONNECT_TIMEOUT_MS = 15_000

/** @template T @param {Promise<T>} p @param {number} ms @returns {Promise<T>} */
function withTimeout(p, ms) {
  /** @type {NodeJS.Timeout | undefined} */
  let t
  return Promise.race([p, new Promise((_, reject) => (t = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)))]).finally(() => clearTimeout(t))
}

/**
 * @typedef {object} Speaker
 * @property {string} identity
 * @property {Room | null} room
 * @property {AudioSource | null} source
 * @property {'connecting'|'live'|'closing'} state
 * @property {number} lastVoice
 * @property {number} pending captureFrame calls in flight
 */

class LumenGroup {
  /**
   * @param {import('./config.js').GroupConfig & { lumenChannel: string }} group
   * @param {{ url: string, apiKey: string, apiSecret: string }} lk
   * @param {import('./mixer.js').GroupMixer} mixer
   */
  constructor(group, lk, mixer) {
    this.group = group
    this.lk = lk
    this.mixer = mixer
    this.room = /** @type {Room | null} */ (null)
    this.stopped = false
    this.retry = backoff()
    this.retryTimer = /** @type {NodeJS.Timeout | undefined} */ (undefined)
    /** @type {Map<string, Speaker>} identity → speaker */
    this.speakers = new Map()
    /** @type {Set<ReadableStreamDefaultReader<import('@livekit/rtc-node').AudioFrame>>} */
    this.streams = new Set()
  }

  /** @param {string} identity @param {string} name @param {Record<string, unknown>} metadata @param {{hidden?: boolean, listener?: boolean}} [o] */
  token(identity, name, metadata, o = {}) {
    return mintLiveKitToken({
      apiKey: this.lk.apiKey,
      apiSecret: this.lk.apiSecret,
      identity,
      name,
      metadata,
      room: /** @type {string} */ (this.group.lumenChannel),
      canPublish: !o.listener,
      canSubscribe: !!o.listener,
      hidden: o.hidden,
    })
  }

  async connectListener() {
    if (this.stopped) return
    const room = new Room()
    this.room = room
    room
      .on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
        if (track.kind !== TrackKind.KIND_AUDIO || participant.identity.startsWith('bridge:')) return
        this.listen(track, participant)
      })
      .on(RoomEvent.Disconnected, (reason) => {
        if (this.room !== room || this.stopped) return
        log.warn(`${this.group.key}: listener disconnected (${reason}), reconnecting`)
        this.room = null
        // A server-side drop leaves the old room's audio streams waiting forever; end them here.
        for (const r of this.streams) void r.cancel().catch(() => {})
        this.scheduleListener()
      })
    try {
      const identity = `bridge:hub:${this.group.key}`
      await room.connect(this.lk.url, this.token(identity, 'Sprachbrücke', { bridge: 'hub' }, { hidden: true, listener: true }), {
        autoSubscribe: true,
        dynacast: false,
      })
      if (this.stopped || this.room !== room) {
        await room.disconnect().catch(() => {})
        return
      }
      this.retry.reset()
      log.info(`${this.group.key}: listening in room ${this.group.lumenChannel}`)
    } catch (e) {
      log.error(`${this.group.key}: listener connect failed`, e)
      if (this.room === room) this.room = null
      await room.disconnect().catch(() => {})
      this.scheduleListener()
    }
  }

  scheduleListener() {
    if (this.stopped) return
    clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => void this.connectListener(), this.retry.next())
  }

  /** @param {import('@livekit/rtc-node').RemoteTrack} track @param {import('@livekit/rtc-node').RemoteParticipant} participant */
  async listen(track, participant) {
    const stream = new AudioStream(track, { sampleRate: SAMPLE_RATE, numChannels: 1, frameSizeMs: 20 })
    // A reader (not for-await) so a disconnect can cancel it even while a read is pending.
    const reader = stream.getReader()
    this.streams.add(reader)
    const id = `lk:${participant.identity}:${track.sid ?? ''}`
    let username
    try {
      username = JSON.parse(participant.metadata || '{}').username
    } catch {
      username = undefined
    }
    /** @type {import('./mixer.js').SourceMeta} */
    const meta = { kind: 'lumen', id: participant.identity, name: participant.name || username || participant.identity, username, avatarUrl: null }
    // re-chunk into exact 960-sample frames whatever the stream delivers
    let buf = new Int16Array(FRAME_SAMPLES)
    let fill = 0
    try {
      for (;;) {
        const { value: frame, done } = await reader.read()
        if (done || this.stopped) break
        const data = frame.channels === 1 ? frame.data : downmix(frame)
        let at = 0
        while (at < data.length) {
          const n = Math.min(FRAME_SAMPLES - fill, data.length - at)
          buf.set(data.subarray(at, at + n), fill)
          fill += n
          at += n
          if (fill === FRAME_SAMPLES) {
            meta.name = participant.name || meta.name
            this.mixer.push(id, 'lumen', meta, buf)
            buf = new Int16Array(FRAME_SAMPLES)
            fill = 0
          }
        }
      }
    } catch (e) {
      log.error(`${this.group.key}: audio stream of ${participant.identity}`, e)
    } finally {
      this.streams.delete(reader)
      if (!this.stopped) void reader.cancel().catch(() => {})
      this.mixer.remove(id)
    }
  }

  /** @param {import('./mixer.js').TickFrame[]} frames @param {number} now */
  onTick(frames, now) {
    const seen = new Set()
    for (const f of frames) {
      if (f.place === 'lumen') continue
      const identity = f.meta.kind === 'discord' ? `bridge:dc:${f.meta.id}` : `bridge:mc:${f.meta.id}`
      if (seen.has(identity)) continue // same Minecraft player on two servers: forward one of them
      seen.add(identity)
      let sp = this.speakers.get(identity)
      if (!sp) {
        if (!f.voiced) continue
        if (this.speakers.size >= MAX_SPEAKERS && !this.evictIdle(now)) continue
        sp = { identity, room: null, source: null, state: 'connecting', lastVoice: now, pending: 0 }
        this.speakers.set(identity, sp)
        void this.connectSpeaker(sp, f.meta)
      }
      if (f.voiced) sp.lastVoice = now
      if (sp.state === 'live' && sp.source && sp.pending < MAX_PENDING_CAPTURES) {
        sp.pending++
        const source = sp.source
        source
          .captureFrame(new AudioFrame(f.pcm, SAMPLE_RATE, 1, FRAME_SAMPLES))
          .catch(() => {})
          .finally(() => sp && sp.pending--)
      }
    }
    for (const sp of this.speakers.values()) {
      if (sp.state !== 'closing' && now - sp.lastVoice > SPEAKER_IDLE_MS) void this.closeSpeaker(sp, 'silent for 60 s')
    }
  }

  /** Make room for a new speaker by closing the one silent the longest (at least 5 s). @param {number} now */
  evictIdle(now) {
    let oldest = /** @type {Speaker | null} */ (null)
    for (const sp of this.speakers.values()) if (sp.state === 'live' && (!oldest || sp.lastVoice < oldest.lastVoice)) oldest = sp
    if (!oldest || now - oldest.lastVoice < 5000) return false
    void this.closeSpeaker(oldest, 'making room')
    this.speakers.delete(oldest.identity)
    return true
  }

  /** @param {Speaker} sp @param {import('./mixer.js').SourceMeta} meta */
  async connectSpeaker(sp, meta) {
    const room = new Room()
    sp.room = room
    const bridge = meta.kind === 'discord' ? 'discord' : 'minecraft'
    /** @type {AudioSource | null} */
    let source = null
    try {
      const token = this.token(sp.identity, meta.name, { bridge, username: meta.username ?? meta.name, avatar_url: meta.avatarUrl ?? null })
      await withTimeout(room.connect(this.lk.url, token, { autoSubscribe: false, dynacast: false }), CONNECT_TIMEOUT_MS)
      source = new AudioSource(SAMPLE_RATE, 1, 200)
      const track = LocalAudioTrack.createAudioTrack('microphone', source)
      await room.localParticipant?.publishTrack(track, new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE }))
      if (sp.state === 'closing' || this.stopped) {
        sp.state = 'closing'
        if (this.speakers.get(sp.identity) === sp) this.speakers.delete(sp.identity)
        await source.close().catch(() => {})
        await room.disconnect().catch(() => {})
        return
      }
      sp.source = source
      sp.state = 'live'
      room.on(RoomEvent.Disconnected, () => {
        if (sp.state === 'live') {
          // dropped by the server: forget it, the next voiced frame connects again
          sp.state = 'closing'
          if (this.speakers.get(sp.identity) === sp) this.speakers.delete(sp.identity)
          const s = sp.source
          sp.source = null
          s?.close().catch(() => {})
          log.warn(`${this.group.key}: ${sp.identity} was disconnected`)
        }
      })
      log.info(`${this.group.key}: ${bridge} speaker "${meta.name}" joined Lumen`)
    } catch (e) {
      log.error(`${this.group.key}: speaker ${sp.identity} connect failed`, e)
      sp.state = 'closing'
      await source?.close().catch(() => {})
      await room.disconnect().catch(() => {})
      // keep the entry a moment so a failing server is not hammered every frame
      setTimeout(() => this.speakers.get(sp.identity) === sp && this.speakers.delete(sp.identity), 5000)
    }
  }

  /** @param {Speaker} sp @param {string} why */
  async closeSpeaker(sp, why) {
    const wasLive = sp.state === 'live'
    sp.state = 'closing'
    if (!wasLive) return // still connecting: connectSpeaker sees 'closing', cleans up and removes the entry
    if (this.speakers.get(sp.identity) === sp) this.speakers.delete(sp.identity)
    const { room, source } = sp
    sp.source = null
    try {
      await source?.close()
    } catch {
      /* ignore */
    }
    await room?.disconnect().catch((e) => log.error(`${this.group.key}: disconnect ${sp.identity}`, e))
    log.info(`${this.group.key}: ${sp.identity} left Lumen (${why})`)
  }

  async stop() {
    this.stopped = true
    clearTimeout(this.retryTimer)
    for (const s of this.streams) s.cancel().catch(() => {})
    await Promise.all([...this.speakers.values()].map((sp) => this.closeSpeaker(sp, 'hub stopping')))
    const room = this.room
    this.room = null
    await room?.disconnect().catch(() => {})
  }
}

/** @param {AudioFrame} frame */
function downmix(frame) {
  const out = new Int16Array(frame.samplesPerChannel)
  const ch = frame.channels
  for (let i = 0; i < out.length; i++) {
    let s = 0
    for (let c = 0; c < ch; c++) s += frame.data[i * ch + c]
    out[i] = Math.round(s / ch)
  }
  return out
}

export class LumenLeg {
  /**
   * @param {{ url: string, apiKey: string, apiSecret: string }} lk
   * @param {import('./config.js').GroupConfig[]} groups
   * @param {Map<string, import('./mixer.js').GroupMixer>} mixers
   */
  constructor(lk, groups, mixers) {
    /** @type {Map<string, LumenGroup>} */
    this.groups = new Map()
    for (const g of groups) {
      const mixer = mixers.get(g.key)
      if (g.lumenChannel && mixer) this.groups.set(g.key, new LumenGroup(/** @type {any} */ (g), lk, mixer))
    }
  }

  start() {
    for (const g of this.groups.values()) void g.connectListener()
  }

  /** @param {string} group @param {ReturnType<import('./mixer.js').GroupMixer['tick']>} tick @param {number} now */
  onTick(group, tick, now) {
    try {
      this.groups.get(group)?.onTick(tick.frames, now)
    } catch (e) {
      log.error(`${group}: tick`, errText(e))
    }
  }

  async stop() {
    await Promise.all([...this.groups.values()].map((g) => g.stop()))
  }
}
