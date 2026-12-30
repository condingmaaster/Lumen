// Message links: `<gateway>/app/#/m/<channel>/<message>`. Copied from the message menu; inside a message the link
// becomes a chip that opens the chat (channel, thread or DM) and scrolls to the message. Opened in a browser, the web
// app does the same once it is connected. Channel links (`#/c/<channel>`, from the channel menu) work the same
// way, without a message to scroll to.

import { useEffect } from 'react'
import { GATEWAY_URL } from './config'
import { useStore } from './store'
import type { LumenState } from './store'
import { openThread } from './threads'
import { toast } from './toast'
import { useUi } from './ui'

const ID = '[0-9A-Za-z-]{1,64}'
const HASH = new RegExp(`^#/m/(${ID})/(${ID})$`)
const CHANNEL_HASH = new RegExp(`^#/c/(${ID})$`)

/** Where the web app lives: the gateway serves it under /app/. */
const webBase = () => `${GATEWAY_URL.replace(/\/+$/, '')}/app/`

export const messageLink = (channelId: string, messageId: string) => `${webBase()}#/m/${channelId}/${messageId}`
export const channelLink = (channelId: string) => `${webBase()}#/c/${channelId}`
/** "Leute einladen": the gateway's website (download + web app). Whoever registers there is in the space
 * right away (members are all verified users), so the link needs no invite code. */
export const inviteLink = () => `${GATEWAY_URL.replace(/\/+$/, '')}/`

/** The bases a message link of ours may start with: the gateway's web app, and this page when it is the web app. */
function bases(): string[] {
  const out = [webBase()]
  if (location.protocol.startsWith('http')) out.push(new URL(import.meta.env.BASE_URL, location.href).href)
  return out
}

/** Channel and message of a link to a message here (message null for a channel link), else null. */
export function parseMessageLink(url: string): { channelId: string; messageId: string | null } | null {
  const base = bases().find((b) => url.startsWith(b))
  if (!base) return null
  return fromHash(url.slice(base.length))
}

function fromHash(hash: string): { channelId: string; messageId: string | null } | null {
  const m = HASH.exec(hash)
  if (m) return { channelId: m[1], messageId: m[2] }
  const c = CHANNEL_HASH.exec(hash)
  return c ? { channelId: c[1], messageId: null } : null
}

/** What the link points at, as far as this client knows: a space channel, a thread or a DM. */
export function linkTarget(s: LumenState, channelId: string): { kind: 'channel' | 'thread' | 'dm'; name: string; spaceId?: string } | null {
  for (const sp of s.spaces)
    for (const c of sp.categories)
      for (const ch of c.channels) if (ch.id === channelId) return { kind: 'channel', name: ch.name, spaceId: sp.id }
  const t = s.threads[channelId]
  if (t) return { kind: 'thread', name: t.name, spaceId: t.space_id }
  if (s.dms[channelId]) return { kind: 'dm', name: 'Direktnachricht' }
  return null
}

/** Opens the chat of the link and scrolls to the message (if any). False when that chat isn't known here. */
export function openMessageLink(channelId: string, messageId: string | null): boolean {
  const s = useStore.getState()
  const target = linkTarget(s, channelId)
  if (!target) return false
  const ui = useUi.getState()
  if (messageId) ui.setPendingJump({ channelId, messageId })
  if (target.kind === 'thread') {
    openThread(channelId)
    return true
  }
  // An open thread would cover the message on narrow screens (and point elsewhere on wide ones).
  if (ui.thread) ui.setThread(null)
  if (target.kind === 'dm') ui.openHome(channelId)
  else ui.openSpace(target.spaceId!, channelId)
  return true
}

/** A link opened in the browser (`…/app/#/m/…`): jump there once the spaces are in, then drop the hash. */
export function useMessageLinkOnStart() {
  useEffect(() => {
    const m = fromHash(location.hash)
    if (!m) return
    const go = () => {
      const s = useStore.getState()
      if (!s.spaces.length) return false
      if (!openMessageLink(m.channelId, m.messageId)) toast('Diesen Kanal gibt es nicht mehr, oder du hast keinen Zugriff darauf.', { kind: 'error' })
      history.replaceState(null, '', location.pathname + location.search)
      return true
    }
    if (go()) return
    const off = useStore.subscribe(() => go() && off())
    return off
  }, [])
}
