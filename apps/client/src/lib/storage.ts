// localStorage can be missing or throw (private windows, blocked storage); never let that break the app.

// What belongs to an account (its saved messages, mentions, notes, mutes …) is kept per account: someone else
// signing in on this device never sees it. Device settings (look, layout, sounds) stay shared.
const PRIVATE = new Set([
  'lumen.bookmarks',
  'lumen.mentionsInbox',
  'lumen.mentionsInbox.seen',
  'lumen.mentionsInbox.dismissed',
  'lumen.mentionsRead',
  'lumen.friendNicks',
  'lumen.ignored',
  'lumen.keywords',
  'lumen.muted',
  'lumen.mutedUntil',
  'lumen.notifyLevel',
  'lumen.notifyLevel.channels',
  'lumen.hiddenChannels',
  'lumen.hideMuted',
  'lumen.serverFolders',
  'lumen.dms.pinned',
  'lumen.favorites',
  'lumen.suppressEveryone',
  'lumen.lastChannel',
  'lumen.search.recent',
  'lumen.order',
  'lumen.intent',
  'lumen.notes',
  'lumen.tasks',
  'lumen.presence.custom',
  'lumen.presence.customUntil',
  'lumen.presence.status',
  'lumen.presence.statusUntil',
])
const PRIVATE_PREFIXES = ['lumen.note.', 'lumen.notes.']
const isPrivate = (key: string) => !key.includes('@') && (PRIVATE.has(key) || PRIVATE_PREFIXES.some((p) => key.startsWith(p)))
/** The account the private data on this device was last used by (stays after signing out). */
const OWNER_KEY = 'lumen.dataOwner'

function storedKeys(): string[] {
  const keys: string[] = []
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k != null) keys.push(k)
  }
  return keys
}

/**
 * Fixed for the page's life: the signed-in account, else the last one. Signing into another account reloads the
 * page (lib/session), so every list loads that account's data from the start.
 */
function signedInId(): string {
  try {
    const s: unknown = JSON.parse(localStorage.getItem('lumen.session') ?? 'null')
    const id = (s as { user?: { id?: unknown } } | null)?.user?.id
    return typeof id === 'string' ? id : ''
  } catch {
    return ''
  }
}

const owner: string = (() => {
  // Each step on its own: a broken or full storage must never leave a signed-in account without its owner
  // (the page would reload for it again and again, see ownerSwitchPending).
  const signedIn = signedInId()
  let lastRaw: string | null = null
  let last = ''
  try {
    lastRaw = localStorage.getItem(OWNER_KEY)
    const v: unknown = lastRaw == null ? '' : JSON.parse(lastRaw)
    if (typeof v === 'string') last = v
  } catch {
    /* unreadable: treated as set, so nothing is moved on a guess */
  }
  if (!signedIn) return last
  try {
    if (lastRaw == null) {
      // First start with per-account data: what this device had so far belongs to the account signed in now.
      // A copy that fails (storage full) leaves the original in place and the owner unset: the next start tries again.
      for (const k of storedKeys()) {
        if (!isPrivate(k)) continue
        const v = localStorage.getItem(k)
        if (v != null && localStorage.getItem(`${k}@${signedIn}`) == null) localStorage.setItem(`${k}@${signedIn}`, v)
        localStorage.removeItem(k)
      }
    }
    if (signedIn !== last) localStorage.setItem(OWNER_KEY, JSON.stringify(signedIn))
  } catch {
    /* kept for the next start */
  }
  return signedIn
})()

/** The account whose private data this page uses ('' before anyone ever signed in here). */
export const storageOwner = () => owner

/** True when this page's private lists belong to another account than `userId` and a reload will switch them. */
export function ownerSwitchPending(userId: string): boolean {
  return userId !== owner && signedInId() === userId
}

/** Reloads into `userId`'s own lists, at most once per tab and account (a storage that won't keep it stays put). */
export function reloadForOwner(userId: string): boolean {
  if (!ownerSwitchPending(userId)) return false
  try {
    if (sessionStorage.getItem('lumen.reloadFor') === userId) return false
    sessionStorage.setItem('lumen.reloadFor', userId)
  } catch {
    return false
  }
  location.reload()
  return true
}

/** A storage event's key as this page's lists know it: another account's copy (or an old unscoped one) is none of theirs. */
export function baseKey(key: string | null): string | null {
  if (key === null) return null
  const at = key.lastIndexOf('@')
  if (at >= 0) return key.slice(at + 1) === owner ? key.slice(0, at) : ''
  return owner && isPrivate(key) ? '' : key
}

const scoped = (key: string) => (owner && isPrivate(key) ? `${key}@${owner}` : key)

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(scoped(key))
    if (raw == null) return fallback
    const v: unknown = JSON.parse(raw)
    // A stored null or a value of another kind than the fallback (hand-edited, an old version) would break
    // callers that read it as that kind ("lumen.voice" = null crashed the start): they get the fallback.
    // A null fallback means "anything", so callers check it themselves.
    if (fallback !== null && (v === null || typeof v !== typeof fallback)) return fallback
    return v as T
  } catch {
    return fallback
  }
}

/** Runs `follow` when another tab changed `key` (or cleared all storage), so this tab takes it over instead of
 * later writing its own old value back over it. */
export function onOtherTab(key: string, follow: () => void) {
  const k = scoped(key)
  if (typeof window !== 'undefined') addEventListener('storage', (e) => (e.key === k || e.key === null) && follow())
}

/** Returns whether the value really was stored (false when storage is blocked or full). */
export function save(key: string, value: unknown): boolean {
  try {
    const k = scoped(key)
    if (value === undefined || value === null) localStorage.removeItem(k)
    else localStorage.setItem(k, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
