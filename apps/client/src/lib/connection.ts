// Single gateway WebSocket for the whole app + authenticated REST helper.

import { useEffect } from 'react'
import { ApiError } from './api'
import { GATEWAY_URL, GATEWAY_WS_URL, PROTOCOL_VERSION } from './config'
import type { Attachment, ClientFrame, Message, NewEvent, NewPoll, ServerFrame } from './protocol'
import { collectWaitingAttachments, setAttachmentOwner } from './attachments'
import { startHistory, stopHistory } from './history'
import { useDrafts } from './drafts'
import { ownerSwitchPending } from './storage'
import { useSession } from './session'
import { useStore } from './store'

let socket: WebSocket | null = null
let tokenGetter: () => Promise<string | null> = async () => null

type FrameListener = (frame: ServerFrame) => void
const frameListeners = new Set<FrameListener>()

/** Subscribe to every server frame (called after the store applied it). Returns an unsubscribe function. */
export function onFrame(cb: FrameListener): () => void {
  frameListeners.add(cb)
  return () => frameListeners.delete(cb)
}

/** Feed a frame through the store and listeners as if it came from the gateway (used by demo mode). */
export function dispatchLocal(frame: ServerFrame) {
  useStore.getState().apply(frame)
  frameListeners.forEach((cb) => cb(frame))
}

/** Demo mode: no gateway, actions are applied locally. */
let demoMode = false
export const setDemoMode = (on: boolean) => {
  demoMode = on
}
export const isDemoMode = () => demoMode

/** Send a frame if connected; returns false when offline. */
export function send(frame: ClientFrame): boolean {
  if (socket?.readyState !== WebSocket.OPEN) return false
  socket.send(JSON.stringify(frame))
  return true
}

/** A fresh access token (refreshed if needed), for requests that can't go through `rest`. */
export const accessTokenNow = () => tokenGetter()

/** Authenticated REST call against the gateway. Throws ApiError. */
export async function rest<T>(method: string, path: string, body?: unknown, rawContentType?: string): Promise<T> {
  const token = await tokenGetter()
  const headers: Record<string, string> = {}
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers['content-type'] = rawContentType ?? 'application/json'
  let res: Response
  try {
    res = await fetch(GATEWAY_URL + path, {
      method,
      headers,
      body: body === undefined ? undefined : rawContentType ? (body as BodyInit) : JSON.stringify(body),
    })
  } catch {
    throw new ApiError('network', 'Server nicht erreichbar.', 0)
  }
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(data?.error ?? `http_${res.status}`, data?.message ?? `Fehler ${res.status}`, res.status)
  return data as T
}

/** Absolute URL for gateway-hosted media (avatars, banners). */
export const mediaUrl = (path: string | null) => (path ? (/^(https?|blob|data):/.test(path) ? path : GATEWAY_URL + path) : null)

const HISTORY_PAGE = 100
/** Channels whose whole server history is loaded (or being loaded) into the store. */
const historyDone = new Set<string>()
// One page request per channel at a time; a chat opened again meanwhile waits for the same one.
const olderLoading = new Map<string, Promise<boolean>>()
// A first page fetched ahead (lib/intent) and opened meanwhile: both wait for the one request.
const historyLoading = new Map<string, Promise<void>>()
// Bumped on sign-out: a page that arrives later belongs to the old session and is dropped.
let session = 0
// Bumped on every READY: a first page asked for before it may miss what came while offline, so it doesn't count.
let epoch = 0

/** Load the newest server history for a channel once (again after every reconnect). */
export function loadHistory(channelId: string): Promise<void> {
  if (useStore.getState().historyLoaded[channelId]) return Promise.resolve()
  let p = historyLoading.get(channelId)
  if (!p) {
    const mine: Promise<void> = fetchHistory(channelId).finally(() => historyLoading.get(channelId) === mine && historyLoading.delete(channelId))
    p = mine
    historyLoading.set(channelId, p)
  }
  return p
}

async function fetchHistory(channelId: string) {
  const mine = session
  const gen = epoch
  const msgs = await rest<Message[]>('GET', `/channels/${channelId}/messages?limit=${HISTORY_PAGE}`)
  if (mine !== session || gen !== epoch) return
  if (msgs.length < HISTORY_PAGE) historyDone.add(channelId)
  useStore.getState().setHistory(channelId, msgs)
}

/**
 * Fetches the page of server history before the oldest message we have. Resolves to false once
 * the server has nothing older (the channel's beginning is reached).
 */
export function loadOlder(channelId: string): Promise<boolean> {
  if (historyDone.has(channelId) || demoMode) return Promise.resolve(false)
  let p = olderLoading.get(channelId)
  if (!p) {
    p = fetchOlder(channelId)
    olderLoading.set(channelId, p)
  }
  return p
}

async function fetchOlder(channelId: string): Promise<boolean> {
  const oldest = useStore.getState().messages[channelId]?.find((m) => !m.pending && !m.failed)
  const mine = session
  try {
    const q = oldest ? `&before=${oldest.id}` : ''
    const msgs = await rest<Message[]>('GET', `/channels/${channelId}/messages?limit=${HISTORY_PAGE}${q}`)
    if (mine !== session) return false
    if (msgs.length < HISTORY_PAGE) historyDone.add(channelId)
    if (msgs.length) useStore.getState().setHistory(channelId, msgs)
    return msgs.length > 0
  } finally {
    if (mine === session) olderLoading.delete(channelId)
  }
}

/** Sends a message; returns its nonce (also on the confirmed message), or nothing when signed out. */
export function sendMessage(channelId: string, content: string, replyTo?: string, attachments: Attachment[] = [], event?: NewEvent, poll?: NewPoll): string | undefined {
  const { me, addOptimistic, messages } = useStore.getState()
  if (!me) return
  const nonce = crypto.randomUUID()
  const target = replyTo ? messages[channelId]?.find((m) => m.id === replyTo) : undefined
  const msg: Message = {
    id: nonce,
    channel_id: channelId,
    author: me,
    content,
    nonce,
    reply_to: target ? { id: target.id, author: target.author, content: target.content.slice(0, 200) } : null,
    reactions: [],
    attachments,
    ...(event ? { event: { title: event.title, starts_at: event.starts_at, place: event.place || null, rsvp_user_ids: [] } } : {}),
    ...(poll ? { poll: { question: poll.question, multi: poll.multi, closed: false, options: poll.options.map((text) => ({ text, voter_ids: [] })) } } : {}),
    created_at: Date.now(),
    edited_at: null,
    pending: true,
  }
  if (demoMode) {
    dispatchLocal({ op: 'message_create', message: { ...msg, pending: false } })
    return nonce
  }
  addOptimistic(msg)
  const markFailed = () => useStore.getState().markFailed(channelId, nonce)
  const ids = attachments.map((a) => a.id)
  if (!send({ op: 'send_message', channel_id: channelId, nonce, content, reply_to: replyTo, ...(ids.length ? { attachments: ids } : {}), ...(event ? { event } : {}), ...(poll ? { poll } : {}) }))
    markFailed()
  // Error frames carry no nonce, so an unconfirmed send (rate limit, rejection) times out instead.
  else setTimeout(markFailed, SEND_TIMEOUT_MS)
  return nonce
}

const SEND_TIMEOUT_MS = 10_000

/** Newest confirmed message timestamp the client has, so READY can include tombstones since then. */
function newestLocal(): number | undefined {
  let newest = 0
  for (const list of Object.values(useStore.getState().messages)) {
    for (const m of list) if (!m.pending && !m.failed && m.created_at > newest) newest = m.created_at
  }
  return newest || undefined
}

/** Keeps the socket connected while a user is signed in. Mount once (in App). */
export function useConnection() {
  const { user, demo, accessToken } = useSession()

  // Assigned during render (idempotent) so it also survives a hot reload of this module.
  tokenGetter = accessToken

  useEffect(() => {
    // The page reloads into this account's own lists first (lib/session): nothing may reach the old ones.
    if (!user || demo || ownerSwitchPending(user.id)) return
    const store = useStore.getState()
    let closed = false
    let retry = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let ping: ReturnType<typeof setInterval> | undefined

    setAttachmentOwner(user.id)
    const history = startHistory(user.id)
    const connect = async () => {
      store.setConn('connecting')
      // READY's tombstones must also reach messages loaded from this device.
      await history
      // Always use the current token getter: the effect's closure would hold a stale refresh token,
      // and replaying a rotated refresh token makes the gateway revoke the whole session.
      const token = await tokenGetter()
      if (closed) return
      if (!token) {
        // Network error while refreshing (a revoked session signs out and unmounts this effect).
        store.setConn('offline')
        retry = Math.min(retry + 1, 6)
        timer = setTimeout(connect, 500 * 2 ** retry)
        return
      }
      const ws = new WebSocket(GATEWAY_WS_URL)
      socket = ws
      // Every frame (the pong too) shows the line is alive.
      let heard = Date.now()
      ws.onopen = () => ws.send(JSON.stringify({ op: 'hello', protocol: PROTOCOL_VERSION, token, since: newestLocal() }))
      ws.onmessage = (ev) => {
        heard = Date.now()
        let frame: ServerFrame
        try {
          frame = JSON.parse(ev.data) as ServerFrame
        } catch {
          console.warn('[gateway] malformed frame')
          return
        }
        if (!frame || typeof frame !== 'object' || typeof frame.op !== 'string') {
          console.warn('[gateway] malformed frame')
          return
        }
        // Apply READY before flipping to online, so 'online' subscribers see the fresh state.
        // A page requested before the drop may miss what came meanwhile: chats opened now ask again.
        if (frame.op === 'ready') {
          epoch++
          historyLoading.clear()
        }
        useStore.getState().apply(frame)
        if (frame.op === 'ready') {
          retry = 0
          useStore.getState().setConn('online')
          void collectWaitingAttachments()
        } else if (frame.op === 'message_create' && frame.message.attachments?.length && frame.message.author.id !== useStore.getState().me?.id) {
          void collectWaitingAttachments()
        }
        frameListeners.forEach((cb) => cb(frame))
      }
      const lost = () => {
        clearInterval(ping)
        if (socket === ws) socket = null
        if (closed) return
        useStore.getState().setConn('offline')
        retry = Math.min(retry + 1, 6)
        timer = setTimeout(connect, 500 * 2 ** retry)
      }
      ws.onclose = lost
      // A line that died silently (sleep, Wi-Fi switch) stays "open" without ever closing: no answer to
      // the pings for a while means it is gone, so reconnect instead of waiting for a close that never comes.
      ping = setInterval(() => {
        if (Date.now() - heard > 90_000) {
          ws.onclose = null
          ws.onmessage = null
          ws.close()
          lost()
          return
        }
        send({ op: 'ping' })
      }, 30_000)
    }
    void connect()
    return () => {
      closed = true
      clearTimeout(timer)
      clearInterval(ping)
      socket?.close()
      socket = null
      session++
      historyDone.clear()
      olderLoading.clear()
      historyLoading.clear()
      stopHistory()
      // Unsent text belongs to the account that typed it.
      useDrafts.setState({ drafts: {} })
      useStore.getState().reset()
    }
    // Reconnect only when the signed-in user changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, demo])
}
