// LiveKit access tokens (HS256), same claim shape as crates/gateway/src/voice.rs.
import { createHmac } from 'node:crypto'

/** @param {Buffer | string} data */
const b64url = (data) => Buffer.from(data).toString('base64url')

/**
 * @param {object} o
 * @param {string} o.apiKey
 * @param {string} o.apiSecret
 * @param {string} o.identity
 * @param {string} o.name
 * @param {string} o.room
 * @param {Record<string, unknown> | null} [o.metadata] serialized to a JSON string claim
 * @param {boolean} [o.canPublish]
 * @param {boolean} [o.canSubscribe]
 * @param {boolean} [o.hidden] hidden participants are not shown to others (hub listener)
 * @param {number} [o.ttlSec]
 * @param {number} [o.now] seconds since epoch (tests)
 */
export function mintLiveKitToken(o) {
  const now = o.now ?? Math.floor(Date.now() / 1000)
  /** @type {Record<string, unknown>} */
  const video = {
    room: o.room,
    roomJoin: true,
    canPublish: o.canPublish ?? true,
    canSubscribe: o.canSubscribe ?? true,
  }
  if (o.hidden) video.hidden = true
  /** @type {Record<string, unknown>} */
  const claims = { iss: o.apiKey, sub: o.identity, name: o.name }
  if (o.metadata) claims.metadata = JSON.stringify(o.metadata)
  claims.nbf = now
  claims.exp = now + (o.ttlSec ?? 6 * 60 * 60)
  claims.video = video
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = b64url(JSON.stringify(claims))
  const sig = createHmac('sha256', o.apiSecret).update(`${head}.${body}`).digest('base64url')
  return `${head}.${body}.${sig}`
}
