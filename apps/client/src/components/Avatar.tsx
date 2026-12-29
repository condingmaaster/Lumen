import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { decorationOf } from '../lib/cosmetics'
import { mediaUrl } from '../lib/connection'
import type { PublicUser, UserStatus } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { onCameOnline, ringPulse } from '../lib/presenceFx'
import { useStore } from '../lib/store'
import { AvatarDecoration } from './Decoration'

const HUES = [262, 280, 300, 330, 200, 170, 140, 30]

function hue(name: string) {
  let h = 0
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return HUES[h % HUES.length]
}

export const STATUS_LABEL: Record<UserStatus | 'invisible', string> = {
  online: 'Online',
  idle: 'Abwesend',
  dnd: 'Nicht stören',
  offline: 'Offline',
  invisible: 'Unsichtbar',
}

export const STATUS_COLOR: Record<UserStatus, string> = {
  online: 'bg-success',
  idle: 'bg-warning',
  dnd: 'bg-danger',
  offline: 'bg-faint',
}

/** The cut-out inside the dot: none (online, offline), a moon (idle), a bar (dnd). */
const MARK: Record<UserStatus, CSSProperties> = {
  online: { width: '0%', height: '0%' },
  idle: { width: '45%', height: '45%', transform: 'translate(-30%, -30%)' },
  dnd: { width: '55%', height: '2px', borderRadius: '2px' },
  offline: { width: '0%', height: '0%' },
}

/**
 * Presence dot; `ring` is the color class of the surface behind it (for the cut-out look). A status
 * change morphs (dot → moon → bar) instead of switching: CSS transitions in layout.css, which pick up
 * from the current shape when it changes again and stay off with motion "Aus".
 */
export function StatusDot({ status, size = 12, ring = 'border-app', className = '' }: { status: UserStatus; size?: number; ring?: string; className?: string }) {
  return (
    <span
      title={STATUS_LABEL[status]}
      className={`lm-dot grid shrink-0 place-items-center rounded-full border-[3px] ${ring} ${STATUS_COLOR[status]} ${
        status === 'online' ? 'shadow-[0_0_0_3px_color-mix(in_srgb,var(--lm-success)_14%,transparent)]' : ''
      } ${className}`}
      style={{ width: size + 6, height: size + 6, boxSizing: 'border-box' }}
    >
      <span className="lm-dot-mark" style={MARK[status]} />
    </span>
  )
}

interface AvatarProps {
  name: string
  size?: number
  speaking?: boolean
  src?: string | null
  status?: UserStatus
  /** Background class behind the status dot. */
  ring?: string
  /** Avatar decoration id (lib/cosmetics.ts); shown from 32 px up. */
  decoration?: string | null
  /** 'loop' in profile cards, 'hover' in lists. */
  decoAnim?: 'loop' | 'hover'
  /** User id: a ring pulses once when this user comes online. */
  pulseId?: string
}

/** Below this size a frame would only be noise. */
const MIN_DECORATED = 32

export function Avatar({ name, size = 40, speaking = false, src, status, ring, decoration, decoAnim, pulseId }: AvatarProps) {
  const h = hue(name)
  const self = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => (pulseId ? onCameOnline(pulseId, () => ringPulse(self.current?.firstElementChild)) : undefined), [pulseId])
  const [broken, setBroken] = useState<string | null>(null)
  const url = mediaUrl(src ?? null)
  const dot = Math.max(8, Math.round(size * 0.28))
  const deco = decoration && size >= MIN_DECORATED ? decoration : null
  return (
    <div ref={self} className="relative shrink-0" style={{ width: size, height: size }} data-decorated={deco ? '' : undefined}>
      {url && broken !== url ? (
        <img
          src={url}
          alt=""
          onError={() => setBroken(url)}
          className={`h-full w-full rounded-full object-cover transition-shadow ${speaking ? 'ring-2 ring-success ring-offset-2 ring-offset-transparent' : ''}`}
          draggable={false}
        />
      ) : (
        <div
          className={`grid h-full w-full place-items-center rounded-full font-semibold text-white transition-shadow select-none ${
            speaking ? 'ring-2 ring-success ring-offset-2 ring-offset-transparent' : ''
          }`}
          style={{
            fontSize: size * 0.4,
            background: `linear-gradient(135deg, hsl(${h} 70% 62%), hsl(${h + 25} 65% 42%))`,
          }}
          aria-hidden
        >
          {name.slice(0, 1).toUpperCase()}
        </div>
      )}
      {deco && <AvatarDecoration id={deco} anim={decoAnim} />}
      {status && <StatusDot status={status} size={dot - 4} ring={ring} className="absolute -right-0.5 -bottom-0.5 z-[2]" />}
    </div>
  )
}

/** Avatar for a known user id, with live presence from the store. */
export function UserAvatar({
  user,
  size = 40,
  showStatus = false,
  ring,
  speaking,
  decoAnim,
}: {
  user: PublicUser
  size?: number
  showStatus?: boolean
  ring?: string
  speaking?: boolean
  decoAnim?: 'loop' | 'hover'
}) {
  const status = useStore((s) => (showStatus ? (s.presences[user.id]?.status ?? 'offline') : undefined))
  const live = useStore((s) => s.users[user.id]) ?? user
  return (
    <Avatar
      name={displayName(live)}
      src={live.avatar_url}
      size={size}
      status={status}
      ring={ring}
      speaking={speaking}
      decoration={decorationOf(live)}
      decoAnim={decoAnim}
      pulseId={showStatus ? user.id : undefined}
    />
  )
}
