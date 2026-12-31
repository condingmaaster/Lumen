// Small render helpers for profile cosmetics (lib/cosmetics.ts): styled names, nameplates and frames.

import type { CSSProperties } from 'react'
import { frameOf, nameStyleProps, nameTextFx, nameplateOf, useLiveUser } from '../lib/cosmetics'
import type { PublicUser } from '../lib/protocol'
import { useMemberName } from '../lib/nicknames'
import { useReading } from '../lib/reading'
import { fxById } from '../lib/textfx'
import { TextFxRun } from './TextFx'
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
  spaceId,
  preview,
}: {
  user: PublicUser
  /** Show the member's nickname in this space (if any) instead of the display name. */
  spaceId?: string | null
  anim?: 'loop' | 'hover'
  live?: boolean
  /** The settings preview of my own style: shown even with name styles switched off. */
  preview?: boolean
  className?: string
  style?: CSSProperties
}) {
  const stored = useLiveUser(user)
  const u = live ? stored : user
  // Switched off on this device: plain names (the settings preview still shows the style being picked).
  const plain = !useReading((s) => s.nameStyles) && !preview
  const { style: own, ...data } = plain ? {} : nameStyleProps(u)
  const name = useMemberName(spaceId, u)!
  const fx = plain ? undefined : fxById(nameTextFx(u.name_effect) ?? '')
  return (
    <span className={`cz-name ${className}`} data-anim={anim} {...data} style={{ ...style, ...own }}>
      {fx ? (
        <TextFxRun fx={fx} text={name}>
          {name}
        </TextFxRun>
      ) : (
        name
      )}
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
