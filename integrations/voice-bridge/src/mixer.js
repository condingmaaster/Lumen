// Mix-minus mixer for one bridge group.
//
// Every source (one Lumen participant, one Discord user, one Minecraft player) belongs to a *place*:
// 'lumen', 'discord' or 'mc:<server>'. Each source has a small jitter buffer of 20 ms PCM frames
// (48 kHz mono Int16, 960 samples). On every clock tick each source gives up at most one frame, and the
// mix for a place is the sum of all sources from the *other* places, soft clipped.

export const SAMPLE_RATE = 48000
export const FRAME_SAMPLES = 960
export const FRAME_MS = 20

/**
 * @typedef {object} SourceMeta
 * @property {'lumen'|'discord'|'minecraft'} kind
 * @property {string} id discord user id / minecraft uuid / lumen identity
 * @property {string} name display name
 * @property {string} [username]
 * @property {string | null} [avatarUrl]
 * @property {string} [server] minecraft server name
 */

/**
 * @typedef {object} TickFrame
 * @property {string} id source id
 * @property {string} place
 * @property {SourceMeta} meta
 * @property {Int16Array} pcm
 * @property {boolean} voiced this frame is above the voice threshold
 */

/**
 * Soft clipper: linear up to `knee`, then a tanh curve that approaches full scale.
 * @param {number} x sample in int16 units (may exceed the range)
 */
export function softClip(x) {
  const FULL = 32767
  const knee = 0.6 * FULL
  const a = Math.abs(x)
  if (a <= knee) return Math.round(x)
  const room = FULL - knee
  const y = knee + room * Math.tanh((a - knee) / room)
  return Math.round(x < 0 ? -y : y)
}

/** RMS of an int16 frame. @param {Int16Array} pcm */
export function rms(pcm) {
  let s = 0
  for (let i = 0; i < pcm.length; i++) s += pcm[i] * pcm[i]
  return Math.sqrt(s / (pcm.length || 1))
}

export class GroupMixer {
  /**
   * @param {object} [o]
   * @param {number} [o.timeoutMs] drop a source after this long without frames
   * @param {number} [o.maxFrames] jitter buffer cap (oldest frames are dropped)
   * @param {number} [o.prefill] frames buffered before a (re)started source plays
   * @param {number} [o.voiceRms] RMS above which a frame counts as voice
   * @param {number} [o.hangoverMs] a place keeps getting a mix this long after the last voiced frame
   */
  constructor(o = {}) {
    this.timeoutMs = o.timeoutMs ?? 200
    this.maxFrames = o.maxFrames ?? 6
    this.prefill = o.prefill ?? 2
    this.voiceRms = o.voiceRms ?? 150
    this.hangoverMs = o.hangoverMs ?? 300
    /** @type {Map<string, {place: string, meta: SourceMeta, queue: Int16Array[], playing: boolean, lastPush: number, lastVoice: number}>} */
    this.sources = new Map()
  }

  /**
   * Add one 20 ms frame of a source.
   * @param {string} id @param {string} place @param {SourceMeta} meta @param {Int16Array} pcm @param {number} [now]
   */
  push(id, place, meta, pcm, now = Date.now()) {
    if (pcm.length !== FRAME_SAMPLES) throw new RangeError(`frame must be ${FRAME_SAMPLES} samples`)
    let s = this.sources.get(id)
    if (!s) {
      s = { place, meta, queue: [], playing: false, lastPush: now, lastVoice: -Infinity }
      this.sources.set(id, s)
    }
    s.place = place
    s.meta = meta
    s.lastPush = now
    s.queue.push(pcm)
    while (s.queue.length > this.maxFrames) s.queue.shift()
  }

  /** @param {string} id */
  remove(id) {
    this.sources.delete(id)
  }

  /** Drop every source of a place (e.g. a Minecraft server disconnected). @param {string} place */
  removePlace(place) {
    for (const [id, s] of this.sources) if (s.place === place) this.sources.delete(id)
  }

  /**
   * One clock step: take at most one frame per source and build the mixes.
   * @param {number} [now]
   */
  tick(now = Date.now()) {
    /** @type {TickFrame[]} */
    const frames = []
    /** @type {Map<string, number>} place → last voiced time of a source there */
    const activeUntil = new Map()
    for (const [id, s] of this.sources) {
      if (now - s.lastPush > this.timeoutMs) {
        this.sources.delete(id)
        continue
      }
      if (!s.playing && s.queue.length >= this.prefill) s.playing = true
      if (s.playing) {
        const pcm = s.queue.shift()
        if (pcm) {
          const voiced = rms(pcm) >= this.voiceRms
          if (voiced) s.lastVoice = now
          frames.push({ id, place: s.place, meta: s.meta, pcm, voiced })
        } else {
          s.playing = false // underrun: buffer up again
        }
      }
      if (now - s.lastVoice <= this.hangoverMs) activeUntil.set(s.place, now)
    }
    const hangover = [...activeUntil.keys()]
    return {
      frames,
      /**
       * Mix-minus for a place: everything from the other places, or null when nobody there is talking.
       * @param {string} place
       * @returns {Int16Array | null}
       */
      mix(place) {
        if (!hangover.some((p) => p !== place)) return null
        const acc = new Float64Array(FRAME_SAMPLES)
        let any = false
        for (const f of frames) {
          if (f.place === place) continue
          any = true
          for (let i = 0; i < FRAME_SAMPLES; i++) acc[i] += f.pcm[i]
        }
        // a talking source is in its hangover but had an underrun this tick: send silence, keep the stream
        const out = new Int16Array(FRAME_SAMPLES)
        if (any) for (let i = 0; i < FRAME_SAMPLES; i++) out[i] = softClip(acc[i])
        return out
      },
    }
  }

  /**
   * Sources that talked within `windowMs` (for speaker lists).
   * @param {number} windowMs @param {number} [now]
   * @returns {{ id: string, place: string, meta: SourceMeta }[]}
   */
  talking(windowMs, now = Date.now()) {
    const out = []
    for (const [id, s] of this.sources) if (now - s.lastVoice <= windowMs) out.push({ id, place: s.place, meta: s.meta })
    return out
  }
}
