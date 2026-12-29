// bridge.json (groups) + secrets from the environment. Secrets are never logged.
import { readFileSync } from 'node:fs'

/**
 * @typedef {object} GroupConfig
 * @property {string} key group key, shared with the Minecraft plugin
 * @property {string} name
 * @property {string | null} lumenChannel LiveKit room (= Lumen voice channel id)
 * @property {string | null} discordChannel Discord voice channel id
 */

/**
 * @typedef {object} Config
 * @property {GroupConfig[]} groups
 * @property {string} discordNickname
 * @property {{ url: string, apiKey: string, apiSecret: string } | null} livekit
 * @property {string | null} discordToken
 * @property {string | null} pluginToken
 * @property {{ url: string, token: string } | null} lumenApi gateway for membership reports (LUMEN_API_URL + LUMEN_BRIDGE_TOKEN)
 * @property {string} host
 * @property {number} port
 */

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/**
 * @param {unknown} json parsed bridge.json
 * @param {NodeJS.ProcessEnv} env
 * @returns {Config}
 */
export function parseConfig(json, env) {
  const raw = /** @type {any} */ (json)
  if (!raw || !Array.isArray(raw.groups)) throw new Error('bridge.json: "groups" must be an array')
  const seen = new Set()
  /** @type {GroupConfig[]} */
  const groups = raw.groups.map((g, i) => {
    const key = str(g?.key)
    if (!key || Buffer.byteLength(key) > 255) throw new Error(`bridge.json: groups[${i}].key missing or too long`)
    if (seen.has(key)) throw new Error(`bridge.json: duplicate group key "${key}"`)
    seen.add(key)
    return {
      key,
      name: str(g.name) ?? key,
      lumenChannel: str(g.lumenChannel),
      discordChannel: str(g.discordChannel),
    }
  })
  const url = str(env.LIVEKIT_URL)
  const apiKey = str(env.LIVEKIT_API_KEY)
  const apiSecret = str(env.LIVEKIT_API_SECRET)
  const port = str(env.BRIDGE_PORT) === null ? 8750 : Number(env.BRIDGE_PORT)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('BRIDGE_PORT is not a valid port')
  const apiUrl = str(env.LUMEN_API_URL)
  const bridgeToken = str(env.LUMEN_BRIDGE_TOKEN)
  if (apiUrl && !/^https?:\/\//.test(apiUrl)) throw new Error('LUMEN_API_URL must start with http:// or https://')
  return {
    groups,
    discordNickname: str(raw.discordNickname) ?? '🔊 Lumen & Minecraft',
    livekit: url && apiKey && apiSecret ? { url, apiKey, apiSecret } : null,
    discordToken: str(env.DISCORD_TOKEN),
    pluginToken: str(env.BRIDGE_PLUGIN_TOKEN),
    lumenApi: apiUrl && bridgeToken ? { url: apiUrl, token: bridgeToken } : null,
    host: str(env.BRIDGE_HOST) ?? '127.0.0.1',
    port,
  }
}

/** @param {NodeJS.ProcessEnv} [env] */
export function loadConfig(env = process.env) {
  const path = env.BRIDGE_CONFIG || './bridge.json'
  let json
  try {
    json = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    throw new Error(`cannot read ${path}: ${e instanceof Error ? e.message : e}`)
  }
  return parseConfig(json, env)
}
