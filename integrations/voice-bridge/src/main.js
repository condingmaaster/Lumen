// Entry point: node src/main.js (Node >= 22.12).
import { loadConfig } from './config.js'
import { startHub } from './hub.js'
import { errText, logger } from './log.js'

const log = logger('main')
// rtc-node logs at debug level unless NODE_ENV=production (it is loaded lazily by hub.js, after this line)
process.env.NODE_ENV ??= 'production'

process.on('unhandledRejection', (e) => log.error('unhandled rejection', e))
process.on('uncaughtException', (e) => log.error('uncaught exception', e))

let config
try {
  config = loadConfig()
} catch (e) {
  log.error(errText(e))
  process.exit(1)
}

const hub = await startHub(config)
let stopping = false
const shutdown = async (/** @type {string} */ sig) => {
  if (stopping) return
  stopping = true
  log.info(`${sig}: shutting down`)
  const force = setTimeout(() => process.exit(0), 10_000)
  force.unref()
  await hub.stop()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))
