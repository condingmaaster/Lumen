/**
 * Vorausladen: what the pointer is heading for, or what usually comes next, is fetched before the click,
 * so opening it is instant. Two signals, both only on this device (nothing of it goes to the server):
 *  - the pointer: resting on a channel or conversation, or slowing down on its way to one;
 *  - habit: after chat A this person mostly opens B next, so B is fetched as soon as A opens.
 * A text channel, thread or conversation gets its newest history, a voice channel the voice engine's code (only
 * the code; nothing about the call itself changes), a name or avatar the banner and profile effect of the card. Each thing once per session, a few per minute at most.
 */
import { loaderOf } from '../components/profileFx/meta'
import { effectOf } from './cosmetics'
import { loadHistory, mediaUrl } from './connection'
import { baseKey, load, save } from './storage'
import { useStore } from './store'
import { useUi } from './ui'
import { preloadLiveKit } from './voice'

const KEY = 'lumen.intent'
const OFF_KEY = 'lumen.intentOff'
/** At most this many fetches per minute, so a mouse sweeping over the sidebar fetches nothing much. */
const PER_MINUTE = 12

const done = new Set<string>()
let budget: number[] = []

function allowed() {
  const now = Date.now()
  budget = budget.filter((t) => now - t < 60_000)
  if (budget.length >= PER_MINUTE) return false
  budget.push(now)
  return true
}

let off = load<boolean>(OFF_KEY, false) === true
/** Switched off in the settings, or the connection asks to save data: nothing is fetched ahead and nothing learned. */
const saveData = () => off || !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData

export const intentOn = () => !off
export function setIntentOn(on: boolean) {
  off = !on
  save(OFF_KEY, off)
}

function kindOf(id: string): 'text' | 'voice' | null {
  const s = useStore.getState()
  if (s.dms[id] || s.threads[id]) return 'text'
  for (const sp of s.spaces) for (const cat of sp.categories) for (const ch of cat.channels) if (ch.id === id) return ch.kind === 'voice' ? 'voice' : 'text'
  return null
}

/** Gets someone's profile card ready: the banner picture and the code of their profile effect. */
function prefetchUser(id: string) {
  const key = `u:${id}`
  const s = useStore.getState()
  const u = s.users[id] ?? (s.me?.id === id ? s.me : undefined)
  if (done.has(key) || !u || saveData()) return
  const banner = mediaUrl(u.banner_url)
  const fx = effectOf(u)
  const load = fx ? loaderOf(fx) : null
  if ((!banner && !load) || !allowed()) return
  done.add(key)
  if (banner) new Image().src = banner
  // The module loader keeps the file: the card's own load later is instant.
  void load?.().catch(() => done.delete(key))
}

/** Gets a channel or conversation ready to open. */
export function prefetch(id: string) {
  const s = useStore.getState()
  if (done.has(id) || s.conn !== 'online' || saveData()) return
  const kind = kindOf(id)
  if (!kind) return
  if (kind === 'voice') {
    // One engine for every voice channel: once is enough.
    if (done.has('voice')) return
    if (!allowed()) return
    done.add('voice')
    preloadLiveKit()
    return
  }
  if (s.historyLoaded[id] || !allowed()) return
  done.add(id)
  void loadHistory(id).catch(() => done.delete(id))
}

/* ---------------------------------------------------------------- pointer */

/** The channel or conversation row an element belongs to, a person ("u:<id>": name or avatar), or a server (the channel last open there). */
function targetAt(el: Element | null): string | null {
  const row = el?.closest<HTMLElement>('[data-channel-row], [data-dm-row], [data-intent-chat], [data-intent-user], [data-intent-space]')
  if (!row) return null
  if (row.dataset.intentUser) return `u:${row.dataset.intentUser}`
  if (row.dataset.intentSpace) return useUi.getState().lastChannel[row.dataset.intentSpace] ?? null
  return row.dataset.channelRow ?? row.dataset.intentChat ?? row.dataset.flipId ?? null
}

const get = (target: string) => (target.startsWith('u:') ? prefetchUser(target.slice(2)) : prefetch(target))

interface Sample {
  t: number
  x: number
  y: number
}
let samples: Sample[] = []
let frame = 0
let restingOn: { id: string; since: number } | null = null
let aimedAt: string | null = null

function look() {
  frame = 0
  const last = samples[samples.length - 1]
  const first = samples[0]
  if (!last || !first || last === first) return
  const dt = Math.max(1, last.t - first.t)
  const vx = (last.x - first.x) / dt
  const vy = (last.y - first.y) / dt
  const speed = Math.hypot(vx, vy)
  // Resting (or nearly) on a row for a moment: that's where the click goes.
  const under = targetAt(document.elementFromPoint(last.x, last.y))
  if (under && speed < 0.15) {
    if (restingOn?.id !== under) restingOn = { id: under, since: last.t }
    else if (last.t - restingOn.since > 60) get(under)
  } else restingOn = null
  // Slowing down on the way somewhere: where it lands about 120 ms from now, seen twice in a row.
  const mid = samples[Math.floor(samples.length / 2)]
  const before = mid && mid !== first ? Math.hypot(mid.x - first.x, mid.y - first.y) / Math.max(1, mid.t - first.t) : speed
  if (speed > 0.2 && speed < before * 0.8) {
    const ahead = targetAt(document.elementFromPoint(last.x + vx * 120, last.y + vy * 120))
    if (ahead && ahead === aimedAt) get(ahead)
    aimedAt = ahead
  } else aimedAt = null
}

let still = 0

function onMove(e: PointerEvent) {
  if (off || e.pointerType !== 'mouse') return
  const t = e.timeStamp
  const x = e.clientX
  const y = e.clientY
  samples.push({ t, x, y })
  samples = samples.filter((s) => t - s.t < 100)
  if (!frame) frame = requestAnimationFrame(look)
  // A pointer that stops dead sends no more moves: still on a row after a moment, that's where it goes.
  clearTimeout(still)
  still = window.setTimeout(() => {
    const at = targetAt(document.elementFromPoint(x, y))
    if (at) get(at)
  }, 90)
}

/* ---------------------------------------------------------------- habit */

type Habits = Record<string, Record<string, number>>
const valid = (v: unknown): v is Habits =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((m) => !!m && typeof m === 'object' && Object.values(m).every((n) => typeof n === 'number'))
let habits: Habits = (() => {
  const v = load<unknown>(KEY, {})
  return valid(v) ? v : {}
})()

/** Counts "from → to"; old habits fade as new ones come (each count halves past 50). */
function learn(from: string, to: string) {
  const next = { ...(habits[from] ?? {}) }
  next[to] = (next[to] ?? 0) + 1
  if (next[to] > 50) for (const k of Object.keys(next)) next[k] = Math.floor(next[k] / 2)
  // Faded to nothing, or more than 20 places to go: the rarest go.
  for (const k of Object.keys(next)) if (!next[k]) delete next[k]
  const ranked = Object.keys(next).sort((a, b) => next[b] - next[a])
  for (const k of ranked.slice(20)) delete next[k]
  // Most recently used last; room for 150 chats.
  const all = { ...habits }
  delete all[from]
  all[from] = next
  const keys = Object.keys(all)
  if (keys.length > 150) delete all[keys[0]]
  habits = all
  save(KEY, habits)
}

/** How many chats it has learned something about. */
export const habitCount = () => Object.keys(habits).length

/** Forgets every habit learned on this device. */
export function forgetHabits() {
  habits = {}
  save(KEY, habits)
}

/** What usually follows: at least 3 times and at least 40 % of the time. */
function usualNext(from: string): string | null {
  const counts = habits[from]
  if (!counts) return null
  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  let best: string | null = null
  for (const [to, n] of Object.entries(counts)) if (n >= 3 && n / total >= 0.4 && (!best || n > counts[best])) best = to
  return best
}

if (typeof window !== 'undefined') {
  addEventListener('pointermove', onMove, { passive: true })
  // Switched off or habits forgotten in another tab: this one follows, and never writes the old habits back.
  addEventListener('storage', (e) => {
    const key = baseKey(e.key)
    if (key === OFF_KEY || key === null) off = load<boolean>(OFF_KEY, false) === true
    if (key === KEY || key === null) {
      const v = load<unknown>(KEY, {})
      habits = valid(v) ? v : {}
    }
  })
  // A reconnect forgets loaded history (READY): the chats can be fetched ahead again.
  let conn = useStore.getState().conn
  useStore.subscribe((s) => {
    if (s.conn === conn) return
    conn = s.conn
    if (conn === 'online') for (const k of [...done]) if (k !== 'voice' && !k.startsWith('u:')) done.delete(k)
  })
  // Switching passes through "nothing open" (A → null → B): the last chat really open is what counts.
  let prev = useStore.getState().activeChannelId
  useStore.subscribe((s) => {
    const now = s.activeChannelId
    if (!now || now === prev) return
    if (prev && !off) learn(prev, now)
    prev = now
    const next = usualNext(now)
    if (next) prefetch(next)
  })
}
