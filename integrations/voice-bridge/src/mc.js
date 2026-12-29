// Minecraft leg: WebSocket server for the CousinVoiceBridge plugin (see PROTOCOL.md).
import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'
import { decodeMicFrame, encodeMixFrame, normalizeUuid } from './codec.js'
import { errText, logger } from './log.js'
import { OpusDecoder, OpusEncoder } from './opus.js'

const log = logger('mc')
const SPEAKERS_EVERY_MS = 500
const MAX_BUFFERED = 256 * 1024

/** Constant-time token compare (hash first, so lengths never differ). @param {string} a @param {string} b */
export function tokenMatches(a, b) {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb)
}

/**
 * @typedef {object} McServer one connected plugin
 * @property {import('ws').WebSocket} ws
 * @property {string | null} name
 * @property {Set<string>} groups
 * @property {Map<string, string>} names "group\0uuid" → player name
 * @property {Map<string, OpusDecoder>} decoders uuid → decoder
 * @property {Map<string, OpusEncoder>} encoders group → encoder
 * @property {Map<string, {at: number, sig: string}>} speakersSent group → last speakers frame
 */

export class MinecraftLeg {
  /**
   * @param {object} o
   * @param {string} o.token BRIDGE_PLUGIN_TOKEN
   * @param {string} o.host
   * @param {number} o.port
   * @param {Map<string, import('./mixer.js').GroupMixer>} o.mixers group key → mixer
   * @param {(group: string, source: string, members: import('./membership.js').Member[]) => void} [o.onMembers]
   *   players in each group on one server changed (source `mc:<server>`)
   */
  constructor(o) {
    this.token = o.token
    this.host = o.host
    this.port = o.port
    this.mixers = o.mixers
    this.onMembers = o.onMembers ?? (() => {})
    /** @type {Set<McServer>} */
    this.servers = new Set()
    this.http = null
    this.wss = null
  }

  /** @returns {Promise<number>} the bound port */
  start() {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 })
    this.http = createServer((_req, res) => {
      res.writeHead(404).end()
    })
    this.http.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url ?? '/', 'http://hub')
      const token = url.searchParams.get('token') ?? ''
      if (url.pathname !== '/mc' || !tokenMatches(token, this.token)) {
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
        log.warn(`rejected connection from ${req.socket.remoteAddress} (${url.pathname !== '/mc' ? 'path' : 'token'})`)
        return
      }
      this.wss?.handleUpgrade(req, socket, head, (ws) => this.accept(ws, req.socket.remoteAddress ?? '?'))
    })
    return new Promise((resolve, reject) => {
      this.http?.once('error', reject)
      this.http?.listen(this.port, this.host, () => {
        const addr = this.http?.address()
        const port = typeof addr === 'object' && addr ? addr.port : this.port
        log.info(`listening on ${this.host}:${port}/mc`)
        resolve(port)
      })
    })
  }

  /** @param {import('ws').WebSocket} ws @param {string} remote */
  accept(ws, remote) {
    /** @type {McServer} */
    const srv = { ws, name: null, groups: new Set(), names: new Map(), decoders: new Map(), encoders: new Map(), speakersSent: new Map() }
    this.servers.add(srv)
    log.info(`plugin connected from ${remote}`)
    ws.on('message', (data, isBinary) => {
      try {
        if (isBinary) this.onAudio(srv, /** @type {Buffer} */ (data))
        else this.onText(srv, data.toString())
      } catch (e) {
        log.error(`bad frame from ${srv.name ?? remote}`, e)
      }
    })
    ws.on('close', () => {
      log.info(`plugin ${srv.name ?? remote} disconnected`)
      this.drop(srv)
    })
    ws.on('error', (e) => log.error(`plugin ${srv.name ?? remote}`, e))
  }

  /** @param {McServer} srv @param {string} text */
  onText(srv, text) {
    if (!this.servers.has(srv)) return // replaced connection still closing
    const m = JSON.parse(text)
    if (m?.t === 'hello') {
      const name = typeof m.server === 'string' && m.server.trim() ? m.server.trim().slice(0, 64) : null
      if (!name) throw new Error('hello without server name')
      // a reconnecting server replaces its old connection
      for (const other of this.servers) {
        if (other !== srv && other.name === name) {
          log.warn(`server ${name} connected again, closing the old connection`)
          other.ws.close(4000, 'replaced')
          this.drop(other)
        }
      }
      this.releaseCodecs(srv)
      srv.name = name
      srv.groups = new Set((Array.isArray(m.groups) ? m.groups : []).filter((g) => typeof g === 'string' && this.mixers.has(g)))
      const unknown = (Array.isArray(m.groups) ? m.groups : []).filter((g) => !this.mixers.has(g))
      log.info(`server ${name} hello, groups: ${[...srv.groups].join(', ') || '-'}${unknown.length ? ` (unknown: ${unknown.join(', ')})` : ''}`)
      return
    }
    if (!srv.name) return
    if (m?.t === 'join' && srv.groups.has(m.group)) {
      const uuid = normalizeUuid(m.uuid)
      if (!uuid) return
      const name = typeof m.name === 'string' && m.name ? m.name.slice(0, 64) : uuid
      srv.names.set(`${m.group}\0${uuid}`, name)
      this.reportMembers(srv, m.group)
    } else if (m?.t === 'leave' && srv.groups.has(m.group)) {
      const uuid = normalizeUuid(m.uuid)
      if (!uuid) return
      srv.names.delete(`${m.group}\0${uuid}`)
      this.reportMembers(srv, m.group)
      this.mixers.get(m.group)?.remove(sourceId(srv.name, uuid))
      const stillIn = [...srv.names.keys()].some((k) => k.endsWith(`\0${uuid}`))
      if (!stillIn) {
        srv.decoders.get(uuid)?.close()
        srv.decoders.delete(uuid)
      }
    }
  }

  /** @param {McServer} srv @param {Buffer} buf */
  onAudio(srv, buf) {
    if (!srv.name || !this.servers.has(srv)) return
    const f = decodeMicFrame(buf)
    if (!f || !srv.groups.has(f.key)) return
    const mixer = this.mixers.get(f.key)
    if (!mixer) return
    let dec = srv.decoders.get(f.uuid)
    if (!dec) {
      dec = new OpusDecoder(1)
      srv.decoders.set(f.uuid, dec)
    }
    let pcm
    try {
      pcm = dec.decodeMono(f.opus)
    } catch {
      return // corrupt packet
    }
    if (!pcm) return
    const name = srv.names.get(`${f.key}\0${f.uuid}`) ?? f.uuid
    mixer.push(sourceId(srv.name, f.uuid), place(srv.name), { kind: 'minecraft', id: f.uuid, name, username: name, avatarUrl: null, server: srv.name }, pcm)
  }

  /**
   * Called every 20 ms per group with the mixer tick.
   * @param {string} group
   * @param {ReturnType<import('./mixer.js').GroupMixer['tick']>} tick
   * @param {import('./mixer.js').GroupMixer} mixer
   * @param {number} now
   */
  onTick(group, tick, mixer, now) {
    for (const srv of this.servers) {
      if (!srv.name || !srv.groups.has(group) || srv.ws.readyState !== srv.ws.OPEN) continue
      const mix = tick.mix(place(srv.name))
      if (mix && srv.ws.bufferedAmount < MAX_BUFFERED) {
        let enc = srv.encoders.get(group)
        if (!enc) {
          enc = new OpusEncoder()
          srv.encoders.set(group, enc)
        }
        try {
          srv.ws.send(encodeMixFrame(group, enc.encode(mix)))
        } catch (e) {
          log.error(`send to ${srv.name}`, e)
        }
      }
      this.sendSpeakers(srv, group, mixer, now)
    }
  }

  /** @param {McServer} srv @param {string} group @param {import('./mixer.js').GroupMixer} mixer @param {number} now */
  sendSpeakers(srv, group, mixer, now) {
    const last = srv.speakersSent.get(group)
    if (last && now - last.at < SPEAKERS_EVERY_MS) return
    const own = place(/** @type {string} */ (srv.name))
    const names = [
      ...new Set(
        mixer
          .talking(600, now)
          .filter((s) => s.place !== own)
          .map((s) => `${s.meta.name} (${s.meta.kind === 'minecraft' ? s.meta.server : s.meta.kind === 'discord' ? 'Discord' : 'Lumen'})`),
      ),
    ].sort()
    const sig = names.join('\n')
    if (last && last.sig === sig) {
      last.at = now
      return
    }
    if (!last && !names.length) return
    srv.speakersSent.set(group, { at: now, sig })
    try {
      srv.ws.send(JSON.stringify({ t: 'speakers', group, names }))
    } catch (e) {
      log.error(`send to ${srv.name}`, errText(e))
    }
  }

  /** Players of one group on this server, for Lumen's member list. @param {McServer} srv @param {string} group */
  reportMembers(srv, group) {
    if (!srv.name) return
    const members = []
    for (const [key, name] of srv.names) {
      const [g, uuid] = key.split('\0')
      if (g === group) members.push({ id: `bridge:mc:${uuid}`, name, source: /** @type {const} */ ('minecraft'), avatar_url: null })
    }
    try {
      this.onMembers(group, place(srv.name), members)
    } catch (e) {
      log.error(`${srv.name}: member report`, errText(e))
    }
  }

  /** @param {McServer} srv */
  releaseCodecs(srv) {
    for (const d of srv.decoders.values()) d.close()
    for (const e of srv.encoders.values()) e.close()
    srv.decoders.clear()
    srv.encoders.clear()
    srv.names.clear()
    srv.speakersSent.clear()
    // nobody of this server is in any group any more (re-hello or disconnect)
    for (const group of this.mixers.keys()) this.reportMembers(srv, group)
    if (srv.name) for (const m of this.mixers.values()) m.removePlace(place(srv.name))
  }

  /** @param {McServer} srv */
  drop(srv) {
    if (!this.servers.delete(srv)) return
    this.releaseCodecs(srv)
  }

  async stop() {
    for (const srv of [...this.servers]) {
      srv.ws.close(1001, 'hub stopping')
      this.drop(srv)
    }
    this.wss?.close()
    await new Promise((r) => (this.http ? this.http.close(() => r(undefined)) : r(undefined)))
  }
}

/** @param {string} server */
export const place = (server) => `mc:${server}`
/** @param {string} server @param {string} uuid */
const sourceId = (server, uuid) => `mc:${server}:${uuid}`
