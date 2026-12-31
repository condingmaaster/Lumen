import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ApiError, api } from './api'
import type { AuthResult, User } from './api'
import { load, reloadForOwner, save } from './storage'

// TODO(phase 1): keep the refresh token in the OS keychain on desktop instead of localStorage.
const KEY = 'lumen.session'

// The desktop app writes localStorage to disk only now and then; a refresh token lost that way gets the session
// revoked on the next start (see the reuse check in the gateway), so the session is flushed right away.
const saveSession = (value: Stored | null) => {
  save(KEY, value)
  ;(window as unknown as { lumenDesktop?: { flushStorage?: () => void } }).lumenDesktop?.flushStorage?.()
}

interface Stored {
  user: User
  access_token: string
  refresh_token: string
}

interface SessionApi {
  user: User | null
  /** Demo mode: browse the UI without a gateway. */
  demo: boolean
  signIn: (result: AuthResult) => void
  signOut: () => Promise<void>
  enterDemo: () => void
  /** Returns a valid access token, refreshing it if needed. */
  accessToken: () => Promise<string | null>
}

const Ctx = createContext<SessionApi | null>(null)

function jwtExpiry(token: string): number {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return typeof payload.exp === 'number' ? payload.exp * 1000 : 0
  } catch {
    return 0
  }
}

// A stored login of the wrong shape (hand-edited, from an old version) counts as signed out.
const readStored = (): Stored | null => {
  const v = load<Stored | null>(KEY, null)
  return v && typeof v.access_token === 'string' && typeof v.refresh_token === 'string' && typeof v.user?.id === 'string' ? v : null
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [stored, setStored] = useState<Stored | null>(readStored)
  // `?demo` opens the offline preview directly (used by the live preview on the landing page).
  const [demo, setDemo] = useState(() => new URLSearchParams(location.search).has('demo'))
  const refreshing = useRef<Promise<string | null> | null>(null)
  // The landing page's preview runs on the same origin: it never follows a real login from another tab.
  const demoNow = useRef(demo)
  demoNow.current = demo
  // The latest tokens, updated synchronously on refresh: refresh tokens rotate, and replaying an
  // old one (from a stale render) makes the gateway revoke the whole session.
  // Kept in sync wherever `stored` is set (not during render, which could briefly restore an old value).
  const latest = useRef(stored)

  useEffect(() => {
    saveSession(stored)
    // Another account than this page's private lists belong to (lib/storage): start over with that account's own.
    // Only once it is really stored: with blocked storage the page would come back without it, again and again.
    if (stored) reloadForOwner(stored.user.id)
  }, [stored])

  const signIn = useCallback((r: AuthResult) => {
    setDemo(false)
    latest.current = { user: r.user, access_token: r.access_token, refresh_token: r.refresh_token }
    // Stored right away: another account than the last one reloads into its own lists before anything runs.
    saveSession(latest.current)
    if (reloadForOwner(r.user.id)) return
    setStored(latest.current)
  }, [])

  const signOut = useCallback(async () => {
    // The latest one: a refresh may have rotated it since this render.
    const rt = latest.current?.refresh_token
    latest.current = null
    setStored(null)
    setDemo(false)
    if (rt) await api.logout(rt).catch(() => {})
  }, [])


  // Another tab may have rotated the tokens: pick them up.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== KEY || demoNow.current) return
      const next = readStored()
      // Same account with rotated tokens, or another account signed in there: this tab follows.
      if (next && (!latest.current || next.user.id !== latest.current.user.id || next.refresh_token !== latest.current.refresh_token)) {
        latest.current = next
        setStored(next)
        setDemo(false)
      } else if (!next && latest.current) {
        // Signed out in another tab: this one follows instead of using the tokens until they run out.
        latest.current = null
        setStored(null)
        setDemo(false)
      }
    }
    addEventListener('storage', onStorage)
    return () => removeEventListener('storage', onStorage)
  }, [])

  const accessToken = useCallback(async () => {
    const fresh = (s: Stored | null) => !!s && jwtExpiry(s.access_token) - Date.now() > 30_000
    if (!latest.current) return null
    if (fresh(latest.current)) return latest.current.access_token
    // Only one tab refreshes at a time; inside the lock, re-read storage in case another tab just did.
    const withLock = <T,>(fn: () => Promise<T>) =>
      navigator.locks ? navigator.locks.request('lumen-refresh', fn) : fn()
    refreshing.current ??= withLock(async () => {
      const disk = readStored()
      if (disk && latest.current && (disk.user.id !== latest.current.user.id || disk.refresh_token !== latest.current.refresh_token)) {
        const otherAccount = disk.user.id !== latest.current.user.id
        latest.current = disk
        setStored(disk)
        // Another account took over this device meanwhile: never refresh (and save) the old one over it.
        if (otherAccount) return null
      }
      const cur = latest.current
      if (!cur) return null
      if (fresh(cur)) return cur.access_token
      let t: Awaited<ReturnType<typeof api.refresh>>
      try {
        t = await api.refresh(cur.refresh_token)
      } catch (e) {
        // A rejected refresh token means the session is gone; network errors and rate limits keep it.
        // Signed out or switched accounts meanwhile: that newer state stays.
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429 && latest.current === cur) {
          latest.current = null
          setStored(null)
        }
        return null
      }
      // Signed out (or into another account) while this was on its way: never bring the old session back.
      if (latest.current !== cur) {
        void api.logout(t.refresh_token).catch(() => {})
        return null
      }
      // Persist synchronously so other tabs never see the rotated-away token.
      const next = { ...cur, ...t }
      latest.current = next
      saveSession(next)
      setStored(next)
      return next.access_token
    })
      .catch(() => null)
      .finally(() => {
        refreshing.current = null
      })
    return refreshing.current
  }, [])

  const value = useMemo<SessionApi>(
    () => ({
      user: demo ? DEMO_USER : (stored?.user ?? null),
      demo,
      signIn,
      signOut,
      enterDemo: () => setDemo(true),
      accessToken,
    }),
    [stored, demo, signIn, signOut, accessToken],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export const DEMO_USER: User = { id: 'demo', email: 'demo@lumen.local', username: 'Jona', created_at: 0 }

export function useSession(): SessionApi {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useSession outside SessionProvider')
  return ctx
}
