// Wires the legs to one mixer per group and drives the 20 ms clock.
import { errText, logger } from './log.js'
import { MembershipReporter } from './membership.js'
import { FRAME_MS, GroupMixer } from './mixer.js'

const log = logger('hub')

/**
 * Self-correcting 20 ms clock (setInterval drifts). Resyncs after long stalls instead of bursting.
 * @param {(now: number) => void} fn
 */
export function startClock(fn) {
  let next = Date.now() + FRAME_MS
  let timer = /** @type {NodeJS.Timeout | undefined} */ (undefined)
  let running = true
  const step = () => {
    if (!running) return
    const now = Date.now()
    if (now - next > 200) next = now // stalled: drop the backlog
    while (next <= now) {
      fn(next)
      next += FRAME_MS
    }
    timer = setTimeout(step, Math.max(0, next - Date.now()))
  }
  timer = setTimeout(step, FRAME_MS)
  return () => {
    running = false
    clearTimeout(timer)
  }
}

/**
 * @param {import('./config.js').Config} config
 * @returns {Promise<{ stop: () => Promise<void>, mcPort: number | null }>}
 */
export async function startHub(config) {
  /** @type {Map<string, GroupMixer>} */
  const mixers = new Map(config.groups.map((g) => [g.key, new GroupMixer()]))
  /** @type {{ name: string, stop: () => Promise<void> }[]} */
  const legs = []
  let mc = null
  let mcPort = null
  let lumen = null
  let discord = null

  // Who is in the Discord channels / Minecraft groups, for Lumen's voice member list.
  let members = null
  if (config.lumenApi) {
    members = new MembershipReporter({ apiUrl: config.lumenApi.url, token: config.lumenApi.token, groups: config.groups })
    members.start()
  } else {
    log.warn('membership reports off (LUMEN_API_URL / LUMEN_BRIDGE_TOKEN not set): Lumen only shows bridged people while they talk')
  }
  /** @type {(group: string, source: string, list: import('./membership.js').Member[]) => void} */
  const onMembers = (group, source, list) => members?.set(group, source, list)

  if (config.pluginToken) {
    const { MinecraftLeg } = await import('./mc.js')
    mc = new MinecraftLeg({ token: config.pluginToken, host: config.host, port: config.port, mixers, onMembers })
    try {
      mcPort = await mc.start()
      legs.push({ name: 'minecraft', stop: () => mc.stop() })
    } catch (e) {
      log.error('minecraft leg failed to start', e)
      mc = null
    }
  } else {
    log.warn('minecraft leg off (BRIDGE_PLUGIN_TOKEN not set)')
  }

  if (config.livekit) {
    const { LumenLeg } = await import('./lumen.js')
    lumen = new LumenLeg(config.livekit, config.groups, mixers)
    lumen.start()
    legs.push({ name: 'lumen', stop: () => lumen.stop() })
  } else {
    log.warn('lumen leg off (LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET not set)')
  }

  if (config.discordToken) {
    const { DiscordLeg } = await import('./discord.js')
    discord = new DiscordLeg(config.discordToken, config.groups, mixers, config.discordNickname, onMembers)
    void discord.start()
    legs.push({ name: 'discord', stop: () => discord.stop() })
  } else {
    log.warn('discord leg off (DISCORD_TOKEN not set)')
  }

  const stopClock = startClock((now) => {
    for (const [key, mixer] of mixers) {
      let tick
      try {
        tick = mixer.tick(now)
      } catch (e) {
        log.error(`${key}: mixer`, errText(e))
        continue
      }
      try {
        mc?.onTick(key, tick, mixer, now)
      } catch (e) {
        log.error(`${key}: minecraft tick`, errText(e))
      }
      lumen?.onTick(key, tick, now)
      discord?.onTick(key, tick)
    }
  })
  log.info(`running ${config.groups.length} group(s): ${config.groups.map((g) => g.key).join(', ')}`)

  return {
    mcPort,
    async stop() {
      // first, so the legs tearing down can't report anyone after the final empty lists
      await members?.stop()
      stopClock()
      await Promise.all(
        legs.map((l) =>
          l.stop().catch((e) => {
            log.error(`${l.name} stop`, e)
          }),
        ),
      )
      if (lumen) {
        const { dispose } = await import('@livekit/rtc-node')
        await dispose().catch(() => {})
      }
    },
  }
}
