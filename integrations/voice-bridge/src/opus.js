// Thin wrapper around opusscript (wasm). Every instance must be freed with close().
import OpusScript from 'opusscript'
import { FRAME_SAMPLES, SAMPLE_RATE } from './mixer.js'

export class OpusDecoder {
  /** @param {1 | 2} channels */
  constructor(channels) {
    this.channels = channels
    this.codec = new OpusScript(SAMPLE_RATE, channels, OpusScript.Application.VOIP)
  }

  /**
   * Decode one packet to a 20 ms mono frame (stereo is averaged). Returns null for packets that are not 20 ms.
   * @param {Uint8Array} packet
   * @returns {Int16Array | null}
   */
  decodeMono(packet) {
    const out = this.codec.decode(Buffer.from(packet.buffer, packet.byteOffset, packet.byteLength))
    const ch = this.channels
    const samples = out.length / 2 / ch
    if (samples !== FRAME_SAMPLES) return null
    const pcm = new Int16Array(FRAME_SAMPLES)
    if (ch === 1) {
      for (let i = 0; i < FRAME_SAMPLES; i++) pcm[i] = out.readInt16LE(i * 2)
    } else {
      for (let i = 0; i < FRAME_SAMPLES; i++) pcm[i] = (out.readInt16LE(i * 4) + out.readInt16LE(i * 4 + 2)) >> 1
    }
    return pcm
  }

  close() {
    this.codec?.delete()
    this.codec = null
  }
}

export class OpusEncoder {
  constructor() {
    this.codec = new OpusScript(SAMPLE_RATE, 1, OpusScript.Application.VOIP)
  }

  /** @param {Int16Array} pcm 960 mono samples @returns {Buffer} */
  encode(pcm) {
    return this.codec.encode(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength), FRAME_SAMPLES)
  }

  close() {
    this.codec?.delete()
    this.codec = null
  }
}
