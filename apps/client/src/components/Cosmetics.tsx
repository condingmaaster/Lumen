// Small render helpers for profile cosmetics (lib/cosmetics.ts): styled names, nameplates and frames.

import type { CSSProperties } from 'react'
import { frameOf, nameStyleProps, nameplateOf, useLiveUser } from '../lib/cosmetics'
import type { PublicUser } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import './cosmetics.css'

/**
 * A display name in the user's name style (font, effect, colors). `anim`: 'loop' in profiles,
 * 'hover' in lists and messages. `live={false}` uses `user` as given (settings preview).
 */
export function StyledName({
  user,
  anim = 'hover',
  live = true,
  className = '',
  style,
}: {
  user: PublicUser
  anim?: 'loop' | 'hover'
  live?: boolean
  className?: string
  style?: CSSProperties
}) {
  const stored = useLiveUser(user)
  const u = live ? stored : user
  const { style: own, ...data } = nameStyleProps(u)
  return (
    <span className={`cz-name ${className}`} data-anim={anim} {...data} style={{ ...style, ...own }}>
      {displayName(u)}
    </span>
  )
}

/** Animated background behind a list row (the row needs the `cz-plated` class). */
export function Nameplate({ user }: { user: PublicUser }) {
  const id = nameplateOf(useLiveUser(user))
  return id ? <span className="cz-plate" data-plate={id} aria-hidden /> : null
}

/** Frame around a whole profile card (the card must be `relative`). */
export function ProfileFrame({ user }: { user: Partial<PublicUser> }) {
  const id = frameOf(user)
  return id ? <span className="cz-frame" data-frame={id} aria-hidden /> : null
}
