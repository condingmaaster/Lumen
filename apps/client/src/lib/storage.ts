// localStorage can be missing or throw (private windows, blocked storage); never let that break the app.
export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw == null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

/** Runs `follow` when another tab changed `key` (or cleared all storage), so this tab takes it over instead of
 * later writing its own old value back over it. */
export function onOtherTab(key: string, follow: () => void) {
  if (typeof window !== 'undefined') addEventListener('storage', (e) => (e.key === key || e.key === null) && follow())
}

/** Returns whether the value really was stored (false when storage is blocked or full). */
export function save(key: string, value: unknown): boolean {
  try {
    if (value === undefined || value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
