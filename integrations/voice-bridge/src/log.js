// One line per event, no per-frame logging. Secrets are never passed in here.

/** @param {string} scope */
export function logger(scope) {
  const line = (level, msg) => {
    const out = `${new Date().toISOString()} ${level} [${scope}] ${msg}`
    if (level === 'ERROR' || level === 'WARN') console.error(out)
    else console.log(out)
  }
  return {
    /** @param {string} msg */
    info: (msg) => line('INFO', msg),
    /** @param {string} msg */
    warn: (msg) => line('WARN', msg),
    /** @param {string} msg @param {unknown} [err] */
    error: (msg, err) => line('ERROR', err === undefined ? msg : `${msg}: ${errText(err)}`),
  }
}

/** @param {unknown} err */
export function errText(err) {
  if (err instanceof Error) return err.message
  return String(err)
}

/**
 * Exponential backoff helper: 1 s, 2 s, 4 s … capped at `max` ms.
 * @param {number} [min] @param {number} [max]
 */
export function backoff(min = 1000, max = 30000) {
  let next = min
  return {
    next() {
      const d = next
      next = Math.min(max, next * 2)
      return d
    },
    reset() {
      next = min
    },
  }
}
