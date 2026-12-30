// Tells the Lumen gateway who is in each bridged Discord channel / Minecraft group, so Lumen lists them
// as voice members even while they are silent (POST <LUMEN_API_URL>/bridge/voice, see PROTOCOL.md).
// The full list per Lumen channel goes out ~500 ms after a change and every 30 s as a heartbeat (the
// gateway drops members not reported for 90 s). Failures are logged and retried on the next heartbeat.
import { errText, logger } from './log.js'

const log = logger('members')
const DEBOUNCE_MS = 500
const HEARTBEAT_MS = 30_000
const TIMEOUT_MS = 5_000
const MAX_MEMBERS = 100
const STOP_WAIT_MS = 3_000

/**
 * @typedef {object} Member
 * @property {string} id `bridge:dc:<discord id>` or `bridge:mc:<uuid>`
 * @property {string} name
 * @property {'discord' | 'minecraft'} source
 * @property {string | null} avatar_url
 */

/**
 * @typedef {object} ChannelState
 * @property {Map<string, Member[]>} sources "<group>\0<source key>" → members
 * @property {NodeJS.Timeout | undefined} timer pending debounce
 * @property {Promise<void> | null} inflight
 * @property {boolean} dirty changed while a report was in flight
 * @property {boolean} failing last report failed (logged once until it works again)
 */

export class MembershipReporter {
  /**
   * @param {object} o
   * @param {string} o.apiUrl LUMEN_API_URL (gateway base URL)
   * @param {string} o.token LUMEN_BRIDGE_TOKEN
   * @param {import('./config.js').GroupConfig[]} o.groups
   * @param {typeof fetch} [o.fetch]
   * @param {number} [o.debounceMs]
   * @param {number} [o.heartbeatMs]
   * @param {number} [o.timeoutMs]
   */
  constructor(o) {
    this.url = `${o.apiUrl.replace(/\/+$/, '')}/bridge/voice`
    this.token = o.token
    this.fetch = o.fetch ?? globalThis.fetch
    this.debounceMs = o.debounceMs ?? DEBOUNCE_MS
    this.heartbeatMs = o.heartbeatMs ?? HEARTBEAT_MS
    this.timeoutMs = o.timeoutMs ?? TIMEOUT_MS
    /** @type {Map<string, string>} group key → Lumen channel */
    this.channelOf = new Map()
    /** @type {Map<string, ChannelState>} Lumen channel → state */
    this.channels = new Map()
    for (const g of o.groups) {
      if (!g.lumenChannel) continue
      this.channelOf.set(g.key, g.lumenChannel)
      if (!this.channels.has(g.lumenChannel)) {
        this.channels.set(g.lumenChannel, { sources: new Map(), timer: undefined, inflight: null, dirty: false, failing: false })
      }
    }
    this.heartbeat = /** @type {NodeJS.Timeout | undefined} */ (undefined)
    this.stopped = false
  }

  /** First report right away (clears what a previous run left behind), then the heartbeat. */
  start() {
    for (const channel of this.channels.keys()) this.flush(channel)
    this.heartbeat = setInterval(() => {
      for (const channel of this.channels.keys()) this.flush(channel)
    }, this.heartbeatMs)
    this.heartbeat.unref?.()
  }

  /**
   * The members one place (`discord`, `mc:<server>`) currently has in a group; replaces the previous list.
   * @param {string} group @param {string} source @param {Member[]} members
   */
  set(group, source, members) {
    if (this.stopped) return
    const channel = this.channelOf.get(group)
    const st = channel ? this.channels.get(channel) : undefined
    if (!channel || !st) return
    const key = `${group}\0${source}`
    const prev = st.sources.get(key) ?? []
    if (!members.length) st.sources.delete(key)
    else st.sources.set(key, members)
    if (JSON.stringify(prev) === JSON.stringify(members)) return
    clearTimeout(st.timer)
    st.timer = setTimeout(() => this.flush(channel), this.debounceMs)
  }

  /** Everyone in a channel over all its groups and places; one entry per person. @param {string} channel */
  members(channel) {
    const st = this.channels.get(channel)
    /** @type {Map<string, Member>} */
    const out = new Map()
    for (const list of st?.sources.values() ?? []) for (const m of list) if (!out.has(m.id)) out.set(m.id, m)
    // The gateway rejects a whole report over 100 entries (MAX_BRIDGE_MEMBERS), so send the first 100.
    return [...out.values()].sort((a, b) => a.id.localeCompare(b.id)).slice(0, MAX_MEMBERS)
  }

  /** Sends the channel's list now, one report at a time per channel. @param {string} channel */
  flush(channel) {
    const st = this.channels.get(channel)
    if (!st || this.stopped) return
    clearTimeout(st.timer)
    st.timer = undefined
    if (st.inflight) {
      st.dirty = true
      return
    }
    st.inflight = this.send(channel, this.members(channel)).finally(() => {
      st.inflight = null
      if (st.dirty) {
        st.dirty = false
        this.flush(channel)
      }
    })
  }

  /** @param {string} channel @param {Member[]} members */
  async send(channel, members) {
    const st = this.channels.get(channel)
    try {
      const res = await this.fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.token}` },
        body: JSON.stringify({ channel_id: channel, members }),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      if (st?.failing) log.info(`${channel}: reporting members works again`)
      if (st) st.failing = false
    } catch (e) {
      if (!st?.failing) log.error(`${channel}: cannot report members (retrying every ${Math.round(this.heartbeatMs / 1000)} s)`, errText(e))
      if (st) st.failing = true
    }
  }

  /** Stops reporting and tells the gateway everyone left (bounded wait). */
  async stop() {
    if (this.stopped) return
    this.stopped = true
    clearInterval(this.heartbeat)
    const all = [...this.channels.entries()].map(async ([channel, st]) => {
      clearTimeout(st.timer)
      await st.inflight
      await this.send(channel, [])
    })
    let timer
    await Promise.race([Promise.all(all), new Promise((r) => (timer = setTimeout(r, STOP_WAIT_MS)))])
    clearTimeout(timer)
  }
}
