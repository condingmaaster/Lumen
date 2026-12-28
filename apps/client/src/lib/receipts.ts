// Read receipts (WhatsApp-style ticks) in DMs and group DMs: reporting how far I got to the gateway, and the
// status of my own messages from the other members' markers (store.readStates, see docs/protocol.md).

import { useEffect } from 'react'
import { isDemoMode, onFrame, send } from './connection'
import type { Message, ReadState } from './protocol'
import { useStore } from './store'
import type { LumenState } from './store'

export type ReceiptStatus = 'sending' | 'sent' | 'delivered' | 'read'

/** At most one mark per channel and kind this often; newer ids in between are coalesced. */
const INTERVAL_MS = 1000

type Kind = 'delivered' | 'read'
interface Slot {
  sent: string
  waiting: string | null
  at: number
  timer?: ReturnType<typeof setTimeout>
}
const slots = new Map<string, Slot>()

function slotOf(kind: Kind, channelId: string): Slot {
  const key = `${kind}:${channelId}`
  let slot = slots.get(key)
  if (!slot) slots.set(key, (slot = { sent: '', waiting: null, at: 0 }))
  return slot
}

function flush(kind: Kind, channelId: string, slot: Slot) {
  if (!slot.waiting || slot.timer) return
  const wait = slot.at + INTERVAL_MS - Date.now()
  if (wait > 0) {
    slot.timer = setTimeout(() => {
      slot.timer = undefined
      flush(kind, channelId, slot)
    }, wait)
    return
  }
  // Offline: keep it waiting, READY retries.
  if (!send({ op: kind === 'read' ? 'mark_read' : 'mark_delivered', channel_id: channelId, message_id: slot.waiting })) return
  slot.sent = slot.waiting
  slot.waiting = null
  slot.at = Date.now()
}

function queue(kind: Kind, channelId: string, messageId: string) {
  if (isDemoMode() || !useStore.getState().dms[channelId]) return
  const slot = slotOf(kind, channelId)
  // Ids are UUID v7: string order is time order. A read also counts as delivered on the gateway.
  const covered = (s: Slot) => messageId <= s.sent || (!!s.waiting && messageId <= s.waiting)
  if (covered(slot) || (kind === 'delivered' && covered(slotOf('read', channelId)))) return
  slot.waiting = messageId
  flush(kind, channelId, slot)
}

/** Someone else's message arrived on this device. */
export const markDelivered = (channelId: string, messageId: string) => queue('delivered', channelId, messageId)
/** Someone else's message was in view in a focused window. */
export const markRead = (channelId: string, messageId: string) => queue('read', channelId, messageId)

/** After loading a DM's history: what came in while this device was offline has arrived now. */
export function markNewestDelivered(channelId: string) {
  const s = useStore.getState()
  const newest = (s.messages[channelId] ?? []).findLast((m) => !m.pending && !m.failed && m.author.id !== s.me?.id)
  if (newest) markDelivered(channelId, newest.id)
}

/** Reports messages arriving over the socket as delivered. Mount once (in App). */
export function useReceiptSync() {
  useEffect(
    () =>
      onFrame((f) => {
        if (f.op === 'message_create') {
          if (f.message.author.id !== useStore.getState().me?.id) markDelivered(f.message.channel_id, f.message.id)
        } else if (f.op === 'ready') {
          for (const [key, slot] of slots) {
            const [kind, channelId] = key.split(':') as [Kind, string]
            flush(kind, channelId, slot)
          }
        }
      }),
    [],
  )
}

/** Whether I may see read state: receipts are reciprocal (the gateway also blanks it). */
export const seesReads = (s: LumenState) => s.me?.read_receipts !== false

/** How far one member got with message `id`. */
export function progressOf(r: ReadState | undefined, id: string, showRead: boolean) {
  const read = showRead && !!r?.read_id && r.read_id >= id
  const delivered = read || (!!r?.delivered_id && r.delivered_id >= id)
  return { read, delivered }
}

/**
 * Status of my own message in a DM or group DM; null for everyone else's messages and outside DMs.
 * Delivered = at least one recipient's device has it, read = every recipient has seen it.
 */
export function receiptStatus(s: LumenState, m: Message): ReceiptStatus | null {
  const dm = s.dms[m.channel_id]
  if (!dm || m.author.id !== s.me?.id || m.failed) return null
  if (m.pending) return 'sending'
  const states = s.readStates[m.channel_id] ?? {}
  const showRead = seesReads(s)
  const each = dm.recipients.map((u) => progressOf(states[u.id], m.id, showRead))
  if (each.length && each.every((p) => p.read)) return 'read'
  if (each.some((p) => p.delivered)) return 'delivered'
  return 'sent'
}
