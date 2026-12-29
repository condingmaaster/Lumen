// Binary audio frames between hub and Minecraft plugin (see PROTOCOL.md).
//   plugin → hub: 0x01 | keyLen:u8 | key (utf-8) | uuid (16 bytes, msb+lsb big endian) | opus
//   hub → plugin: 0x02 | keyLen:u8 | key | opus

export const FRAME_MIC = 0x01
export const FRAME_MIX = 0x02

/**
 * @param {Buffer} buf
 * @returns {{ key: string, uuid: string, opus: Buffer } | null} null for malformed or other frames
 */
export function decodeMicFrame(buf) {
  if (buf.length < 2 || buf[0] !== FRAME_MIC) return null
  const keyLen = buf[1]
  const uuidAt = 2 + keyLen
  const opusAt = uuidAt + 16
  if (keyLen === 0 || buf.length <= opusAt) return null
  const key = buf.toString('utf8', 2, uuidAt)
  const uuid = bytesToUuid(buf.subarray(uuidAt, opusAt))
  return { key, uuid, opus: buf.subarray(opusAt) }
}

/** @param {string} key @param {Uint8Array} opus */
export function encodeMixFrame(key, opus) {
  const k = Buffer.from(key, 'utf8')
  if (k.length === 0 || k.length > 255) throw new RangeError('group key must be 1–255 bytes')
  const out = Buffer.allocUnsafe(2 + k.length + opus.length)
  out[0] = FRAME_MIX
  out[1] = k.length
  k.copy(out, 2)
  out.set(opus, 2 + k.length)
  return out
}

/** Test/fake-client helper: the plugin side of the codec. @param {string} key @param {string} uuid @param {Uint8Array} opus */
export function encodeMicFrame(key, uuid, opus) {
  const k = Buffer.from(key, 'utf8')
  const out = Buffer.allocUnsafe(2 + k.length + 16 + opus.length)
  out[0] = FRAME_MIC
  out[1] = k.length
  k.copy(out, 2)
  uuidToBytes(uuid).copy(out, 2 + k.length)
  out.set(opus, 2 + k.length + 16)
  return out
}

/** @param {Buffer} buf @returns {{ key: string, opus: Buffer } | null} */
export function decodeMixFrame(buf) {
  if (buf.length < 2 || buf[0] !== FRAME_MIX) return null
  const keyLen = buf[1]
  if (keyLen === 0 || buf.length <= 2 + keyLen) return null
  return { key: buf.toString('utf8', 2, 2 + keyLen), opus: buf.subarray(2 + keyLen) }
}

/** 16 bytes → canonical lowercase 8-4-4-4-12. @param {Uint8Array} b */
export function bytesToUuid(b) {
  const h = Buffer.from(b).toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`
}

/** @param {string} uuid */
export function uuidToBytes(uuid) {
  const hex = uuid.replace(/-/g, '')
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw new RangeError('invalid uuid')
  return Buffer.from(hex, 'hex')
}

/** Normalize a uuid string from a JSON frame (with or without dashes, any case). @param {unknown} s */
export function normalizeUuid(s) {
  if (typeof s !== 'string') return null
  try {
    return bytesToUuid(uuidToBytes(s))
  } catch {
    return null
  }
}
