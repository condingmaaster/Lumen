import { GATEWAY_URL } from './config'

export interface User {
  id: string
  email: string
  username: string
  created_at: string | number
}

export interface Tokens {
  access_token: string
  refresh_token: string
}

export interface AuthResult extends Tokens {
  user: User
}

export interface DiscordStart {
  url: string
}

/** Error returned by the gateway: `{ error: "<code>", message: "<German text>" }`. */
export class ApiError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, message: string, status: number) {
    super(message)
    this.code = code
    this.status = status
  }
}

const FALLBACK_MESSAGES: Record<string, string> = {
  network: 'Server nicht erreichbar. Läuft der Lumen-Gateway?',
  rate_limited: 'Zu viele Versuche. Bitte warte kurz.',
  invalid_credentials: 'E-Mail oder Passwort ist falsch.',
  email_not_verified: 'Bitte bestätige zuerst deine E-Mail-Adresse.',
}

async function request<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (init.token) headers.authorization = `Bearer ${init.token}`
  let res: Response
  try {
    // A stalled request (sleep, dead proxy) must not hold everything waiting for it (the token refresh above all).
    res = await fetch(GATEWAY_URL + path, { ...init, headers, signal: init.signal ?? AbortSignal.timeout?.(30_000) })
  } catch {
    throw new ApiError('network', FALLBACK_MESSAGES.network, 0)
  }
  if (res.status === 204) return undefined as T
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    const code: string = body?.error ?? `http_${res.status}`
    throw new ApiError(code, body?.message ?? FALLBACK_MESSAGES[code] ?? `Fehler ${res.status}`, res.status)
  }
  return body as T
}

const post = <T>(path: string, data: unknown, token?: string) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(data), token })

export const api = {
  register: (email: string, username: string, password: string) =>
    post<{ status: string }>('/auth/register', { email, username, password }),
  verify: (token: string) => post<AuthResult>('/auth/verify', { token }),
  resend: (email: string) => post<void>('/auth/resend', { email }),
  login: (email: string, password: string, device_name: string) =>
    post<AuthResult>('/auth/login', { email, password, device_name }),
  refresh: (refresh_token: string) => post<Tokens>('/auth/refresh', { refresh_token }),
  logout: (refresh_token: string) => post<void>('/auth/logout', { refresh_token }),
  forgot: (email: string) => post<void>('/auth/forgot', { email }),
  reset: (token: string, new_password: string) => post<void>('/auth/reset', { token, new_password }),
  discordStart: (loopback_port?: number) => post<DiscordStart>('/auth/discord/start', { loopback_port }),
  discordExchange: (code: string, device_name: string) =>
    post<AuthResult>('/auth/discord/exchange', { code, device_name }),
  me: (token: string) => request<User>('/me', { token }),
  voiceToken: (token: string, room: string, identity: string) =>
    post<{ url: string; token: string }>('/voice/token', { room, identity }, token),
}

export function deviceName(): string {
  const ua = navigator.userAgent
  const os = /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : /Mac/.test(ua) ? 'macOS' : 'Gerät'
  const app = 'lumenDesktop' in window ? 'Lumen Desktop' : 'Browser'
  return `${app} · ${os}`
}
