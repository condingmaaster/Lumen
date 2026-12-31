// A click on a normal (Unicode) emoji in a message shows its name and shortcode, as in Discord, with
// "Zu Favoriten" for the emoji picker. Text without emoji stays a plain string.

import { Fragment, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { FAV_MAX, findEmoji, isFavorite, shortName, subscribeFavorites, toggleFavorite } from '../lib/emoji'
import type { Emoji } from '../lib/emoji'
import { toast } from '../lib/toast'
import { Floating, copyText, useAnchor, useMenuNav } from './Overlay'

const PICTO = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u
// © ™ ↔ without U+FE0F are text, not emoji.
const SHOWN = /\uFE0F|\u20E3|\p{Emoji_Presentation}|\p{Regional_Indicator}/u
const graphemes = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null

/** The text with each known emoji as a clickable one. */
export function emojify(text: string, key: string | number): ReactNode {
  if (!graphemes || !PICTO.test(text)) return text
  const out: ReactNode[] = []
  let plain = ''
  for (const { segment, index } of graphemes.segment(text)) {
    const emoji = PICTO.test(segment) && SHOWN.test(segment) ? findEmoji(segment) : undefined
    if (!emoji) {
      plain += segment
      continue
    }
    if (plain) out.push(plain)
    plain = ''
    out.push(<UnicodeEmoji key={index} char={segment} emoji={emoji} />)
  }
  if (plain) out.push(plain)
  // Its own key space: siblings are keyed by text offset.
  return <Fragment key={`e${key}`}>{out}</Fragment>
}

function UnicodeEmoji({ char, emoji }: { char: string; emoji: Emoji }) {
  const card = useAnchor()
  return (
    <>
      <span
        role="button"
        tabIndex={0}
        aria-label={`:${shortName(emoji)}:`}
        // Hover shows the shortcode, as in Discord (not while its card is open).
        title={card.anchor ? undefined : `:${shortName(emoji)}:`}
        className="lm-uemoji cursor-pointer"
        onClick={(e) => (e.stopPropagation(), card.toggle(e.currentTarget))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return
          e.preventDefault()
          if (e.repeat) return
          card.toggle(e.currentTarget)
        }}
      >
        {char}
      </span>
      {card.anchor && (
        <Floating anchor={card.anchor} side="top" align="center" onClose={card.close}>
          <UnicodeCard char={char} emoji={emoji} />
        </Floating>
      )}
    </>
  )
}

function UnicodeCard({ char, emoji }: { char: string; emoji: Emoji }) {
  const nav = useMenuNav()
  // Favourites hold the untoned character (lib/emoji).
  const key = emoji.char
  const fav = useSyncExternalStore(subscribeFavorites, () => isFavorite(key))
  const code = `:${shortName(emoji)}:`
  const flip = () => {
    if (!toggleFavorite(key) && !fav) toast(`Höchstens ${FAV_MAX} Favoriten – nimm erst einen raus.`, { kind: 'error' })
  }
  return (
    <div {...nav} className="lm-menu glass flex w-64 items-center gap-3 rounded-card border border-line bg-elevated p-3 shadow-2xl outline-none">
      <span className="shrink-0 text-[44px] leading-none">{char}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-fg">{code}</p>
        <p className="truncate text-xs text-muted">Standard-Emoji · {emoji.name}</p>
        <div className="mt-2 flex gap-1.5">
          <button onClick={flip} className={`rounded-full border px-2 py-0.5 text-xs transition-colors ${fav ? 'border-warning/60 text-warning' : 'border-line text-muted hover:text-fg'}`}>
            {fav ? '★ Favorit' : '☆ Zu Favoriten'}
          </button>
          <button onClick={() => void copyText(code, true).then((ok) => ok || toast('Kopieren ging nicht.', { kind: 'error' }))} className="rounded-full border border-line px-2 py-0.5 text-xs text-muted hover:text-fg">
            Kürzel kopieren
          </button>
        </div>
      </div>
    </div>
  )
}
