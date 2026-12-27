// Small helpers shared by the voice components.

import type { ReactNode } from 'react'
import { displayName } from '../../lib/protocol'
import { useStore } from '../../lib/store'
import { useUi } from '../../lib/ui'

export interface ChannelLabel {
  name: string
  /** "Cousin SMP" for space channels, "Direktnachricht" / "Gruppe" for calls */
  context: string
  kind: 'voice' | 'dm' | 'group_dm' | 'unknown'
  spaceId?: string
}

/** Human label for a voice channel or a DM/group call. */
export function useChannelLabel(channelId: string | null): ChannelLabel | null {
  const spaces = useStore((s) => s.spaces)
  const dm = useStore((s) => (channelId ? s.dms[channelId] : undefined))
  if (!channelId) return null
  if (dm) {
    const name = dm.name || dm.recipients.map(displayName).join(', ') || 'Unbenannte Gruppe'
    return { name, context: dm.kind === 'dm' ? 'Anruf' : 'Gruppenanruf', kind: dm.kind }
  }
  for (const sp of spaces)
    for (const cat of sp.categories)
      for (const ch of cat.channels)
        if (ch.id === channelId) return { name: ch.name, context: sp.name, kind: 'voice', spaceId: sp.id }
  return { name: 'Sprachkanal', context: '', kind: 'unknown' }
}

/** Navigate to the channel/DM a voice connection belongs to. */
export function openVoiceChannel(label: ChannelLabel | null, channelId: string | null) {
  if (!label || !channelId) return
  const ui = useUi.getState()
  if (label.kind === 'voice' && label.spaceId) ui.openSpace(label.spaceId, channelId)
  else if (label.kind === 'dm' || label.kind === 'group_dm') ui.openHome(channelId)
}

/** Round control button used in the stage bar and call overlay. */
export function RoundButton({
  onClick,
  title,
  active = false,
  danger = false,
  success = false,
  size = 'md',
  disabled,
  children,
}: {
  onClick?: () => void
  title: string
  /** toggled-on state (e.g. camera on) */
  active?: boolean
  /** "off" state shown in red (e.g. muted) or destructive action */
  danger?: boolean
  success?: boolean
  size?: 'md' | 'lg'
  disabled?: boolean
  children: ReactNode
}) {
  const base = size === 'lg' ? 'h-14 w-14' : 'h-12 w-12'
  const tone = success
    ? 'bg-success text-white hover:brightness-110'
    : danger
      ? 'bg-danger text-white hover:brightness-110'
      : active
        ? 'bg-fg text-app hover:opacity-90'
        : 'bg-surface-2 text-fg hover:bg-elevated border border-line'
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active || undefined}
      disabled={disabled}
      className={`grid ${base} shrink-0 place-items-center rounded-full shadow-sm transition-all active:scale-95 disabled:pointer-events-none disabled:opacity-40 ${tone}`}
    >
      {children}
    </button>
  )
}

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
