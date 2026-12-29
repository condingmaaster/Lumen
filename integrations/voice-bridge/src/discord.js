// Discord leg: one bot in each configured voice channel. Receives every Discord user separately and
// plays the Lumen + Minecraft mix. DAVE (end-to-end encryption) is on.
import { Readable } from 'node:stream'
import {
  EndBehaviorType,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
} from '@discordjs/voice'
import { Client, Events, GatewayIntentBits } from 'discord.js'
import { backoff, errText, logger } from './log.js'
import { FRAME_SAMPLES } from './mixer.js'
import { OpusDecoder } from './opus.js'

const log = logger('discord')
const STEREO_FRAME_BYTES = FRAME_SAMPLES * 2 * 2
const MAX_QUEUED_BYTES = STEREO_FRAME_BYTES * 8

/** Mono int16 → interleaved s16le stereo buffer. @param {Int16Array} pcm */
export function monoToStereo(pcm) {
  const out = Buffer.allocUnsafe(pcm.length * 4)
  for (let i = 0; i < pcm.length; i++) {
    out.writeInt16LE(pcm[i], i * 4)
    out.writeInt16LE(pcm[i], i * 4 + 2)
  }
  return out
}

class DiscordGroup {
  /**
   * @param {Client} client
   * @param {import('./config.js').GroupConfig & { discordChannel: string }} group
   * @param {import('./mixer.js').GroupMixer} mixer
   * @param {string} nickname
   */
  constructor(client, group, mixer, nickname) {
    this.client = client
    this.group = group
    this.mixer = mixer
    this.nickname = nickname
    this.connection = /** @type {import('@discordjs/voice').VoiceConnection | null} */ (null)
    this.player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play, maxMissedFrames: 50 } })
    this.player.on('error', (e) => log.error(`${group.key}: player`, e))
    this.out = /** @type {Readable | null} */ (null)
    this.silentTicks = 0
    this.stopped = false
    this.retry = backoff(2000, 60000)
    this.retryTimer = /** @type {NodeJS.Timeout | undefined} */ (undefined)
    /** @type {Map<string, OpusDecoder>} */
    this.decoders = new Map()
  }

  async join() {
    if (this.stopped) return
    try {
      const channel = await this.client.channels.fetch(this.group.discordChannel)
      if (!channel || !channel.isVoiceBased() || !('guild' in channel)) throw new Error(`channel ${this.group.discordChannel} is not a voice channel`)
      if (this.stopped) return
      const guild = channel.guild
      const connection = joinVoiceChannel({
        channelId: channel.id,
        guildId: guild.id,
        adapterCreator: guild.voiceAdapterCreator,
        selfDeaf: false,
        selfMute: false,
        daveEncryption: true,
      })
      this.connection = connection
      connection.on('error', (e) => log.error(`${this.group.key}: voice connection`, e))
      connection.on('stateChange', (_old, s) => void this.onState(connection, s.status))
      connection.subscribe(this.player)
      connection.receiver.speaking.on('start', (userId) => this.receive(connection, userId))
      await entersState(connection, VoiceConnectionStatus.Ready, 30_000)
      if (this.stopped) return
      this.retry.reset()
      log.info(`${this.group.key}: joined voice channel ${channel.name}`)
      if (this.nickname && guild.members.me?.nickname !== this.nickname) {
        guild.members.me?.setNickname(this.nickname).catch((e) => log.warn(`${this.group.key}: cannot set nickname: ${errText(e)}`))
      }
    } catch (e) {
      if (this.stopped) return
      log.error(`${this.group.key}: join failed`, e)
      this.connection?.destroy()
      this.connection = null
      this.scheduleJoin()
    }
  }

  scheduleJoin() {
    if (this.stopped) return
    clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => void this.join(), this.retry.next())
  }

  /** @param {import('@discordjs/voice').VoiceConnection} connection @param {VoiceConnectionStatus} status */
  async onState(connection, status) {
    if (connection !== this.connection || this.stopped) return
    if (status === VoiceConnectionStatus.Disconnected) {
      try {
        // moved to another channel or a short network hiccup: discord.js reconnects by itself
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ])
      } catch {
        log.warn(`${this.group.key}: disconnected, rejoining`)
        if (connection === this.connection) {
          this.connection = null
          connection.destroy()
          this.freeDecoders()
          this.scheduleJoin()
        }
      }
    } else if (status === VoiceConnectionStatus.Destroyed && connection === this.connection) {
      this.connection = null
      this.freeDecoders()
      log.warn(`${this.group.key}: connection destroyed, rejoining`)
      this.scheduleJoin()
    }
  }

  /** @param {import('@discordjs/voice').VoiceConnection} connection @param {string} userId */
  receive(connection, userId) {
    if (connection.receiver.subscriptions.has(userId)) return
    if (userId === this.client.user?.id) return
    const guild = this.client.guilds.cache.get(connection.joinConfig.guildId)
    const member = guild?.members.cache.get(userId)
    const user = member?.user ?? this.client.users.cache.get(userId)
    if (user?.bot) return
    const stream = connection.receiver.subscribe(userId, { end: { behavior: EndBehaviorType.AfterSilence, duration: 1000 } })
    this.decoders.get(userId)?.close()
    const decoder = new OpusDecoder(2)
    this.decoders.set(userId, decoder)
    /** @type {import('./mixer.js').SourceMeta} */
    const meta = {
      kind: 'discord',
      id: userId,
      name: member?.displayName ?? user?.displayName ?? user?.username ?? userId,
      username: user?.username ?? userId,
      avatarUrl: (member ?? user)?.displayAvatarURL({ extension: 'png', size: 128 }) ?? null,
    }
    stream.on('data', (packet) => {
      let pcm
      try {
        pcm = decoder.decodeMono(packet)
      } catch {
        return
      }
      if (pcm) this.mixer.push(`dc:${userId}`, 'discord', meta, pcm)
    })
    stream.on('error', (e) => log.error(`${this.group.key}: receive ${userId}`, e))
    stream.once('close', () => {
      if (this.decoders.get(userId) === decoder) {
        this.decoders.delete(userId)
        decoder.close()
      }
    })
  }

  freeDecoders() {
    for (const d of this.decoders.values()) d.close()
    this.decoders.clear()
    this.mixer.removePlace('discord')
  }

  /** @param {ReturnType<import('./mixer.js').GroupMixer['tick']>} tick */
  onTick(tick) {
    if (!this.connection) return
    const mix = tick.mix('discord')
    if (mix) {
      this.silentTicks = 0
      if (!this.out || this.out.destroyed || this.out.readableEnded) this.startOutput()
      if (this.out && this.out.readableLength < MAX_QUEUED_BYTES) this.out.push(monoToStereo(mix))
    } else if (this.out && ++this.silentTicks > 5) {
      // end of a talk spurt: end the resource so the bot stops "speaking" in Discord
      this.out.push(null)
      this.out = null
    }
  }

  startOutput() {
    const out = new Readable({ read() {} })
    this.out = out
    const resource = createAudioResource(out, { inputType: StreamType.Raw, silencePaddingFrames: 5 })
    this.player.play(resource)
  }

  async stop() {
    this.stopped = true
    clearTimeout(this.retryTimer)
    this.out?.push(null)
    this.player.stop(true)
    this.connection?.destroy()
    this.connection = null
    this.freeDecoders()
  }
}

export class DiscordLeg {
  /**
   * @param {string} token
   * @param {import('./config.js').GroupConfig[]} groups
   * @param {Map<string, import('./mixer.js').GroupMixer>} mixers
   * @param {string} nickname
   * @param {(group: string, source: string, members: import('./membership.js').Member[]) => void} [onMembers]
   *   people in a group's Discord voice channel changed (source `discord`)
   */
  constructor(token, groups, mixers, nickname, onMembers = () => {}) {
    this.token = token
    this.onMembers = onMembers
    this.client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] })
    /** @type {Map<string, DiscordGroup>} */
    this.groups = new Map()
    for (const g of groups) {
      const mixer = mixers.get(g.key)
      if (g.discordChannel && mixer) this.groups.set(g.key, new DiscordGroup(this.client, /** @type {any} */ (g), mixer, nickname))
    }
    this.stopped = false
    this.retry = backoff(5000, 300000)
    this.client.on(Events.Error, (e) => log.error('client', e))
    this.client.once(Events.ClientReady, (c) => {
      log.info(`logged in as ${c.user.tag}`)
      for (const g of this.groups.values()) void g.join()
      for (const g of this.groups.values()) this.reportMembers(g.group)
    })
    // someone joined, left or moved between voice channels (cached voice states, GuildVoiceStates intent)
    this.client.on(Events.VoiceStateUpdate, (before, after) => {
      for (const g of this.groups.values()) {
        if (before.channelId === g.group.discordChannel || after.channelId === g.group.discordChannel) this.reportMembers(g.group)
      }
    })
    // voice events missed during a gateway outage: the cache is fresh again after a resume/reconnect
    const resync = () => {
      for (const g of this.groups.values()) this.reportMembers(g.group)
    }
    this.client.on(Events.ShardResume, resync)
    this.client.on(Events.ShardReady, resync)
  }

  /** Everyone in the group's Discord voice channel except bots (the bridge bot itself included). @param {import('./config.js').GroupConfig} group */
  reportMembers(group) {
    try {
      const channel = this.client.channels.cache.get(/** @type {string} */ (group.discordChannel))
      const guild = channel && 'guild' in channel ? channel.guild : null
      /** @type {import('./membership.js').Member[]} */
      const members = []
      for (const vs of guild?.voiceStates.cache.values() ?? []) {
        if (vs.channelId !== group.discordChannel || vs.id === this.client.user?.id) continue
        const member = vs.member
        const user = member?.user ?? this.client.users.cache.get(vs.id)
        if (user?.bot) continue
        members.push({
          id: `bridge:dc:${vs.id}`,
          name: member?.displayName ?? user?.displayName ?? user?.username ?? vs.id,
          source: 'discord',
          // No Discord avatar: every Lumen client would load it from Discord's servers and show Discord its IP.
          avatar_url: null,
        })
      }
      this.onMembers(group.key, 'discord', members)
    } catch (e) {
      log.error(`${group.key}: member report`, errText(e))
    }
  }

  async start() {
    if (!this.groups.size) return
    while (!this.stopped) {
      try {
        await this.client.login(this.token)
        return
      } catch (e) {
        const wait = this.retry.next()
        log.error(`login failed, retrying in ${Math.round(wait / 1000)} s`, e)
        await new Promise((r) => setTimeout(r, wait))
      }
    }
  }

  /** @param {string} group @param {ReturnType<import('./mixer.js').GroupMixer['tick']>} tick */
  onTick(group, tick) {
    try {
      this.groups.get(group)?.onTick(tick)
    } catch (e) {
      log.error(`${group}: tick`, errText(e))
    }
  }

  async stop() {
    this.stopped = true
    await Promise.all([...this.groups.values()].map((g) => g.stop()))
    await this.client.destroy()
  }
}
