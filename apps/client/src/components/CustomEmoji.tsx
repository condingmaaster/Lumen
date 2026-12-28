import { customIdOf, customToken, useEmojiIndex } from '../lib/customEmoji'
import { mediaUrl } from '../lib/connection'
import type { CustomEmoji } from '../lib/protocol'

/** One custom emoji as an inline image; unknown (deleted) ones stay as `:name:` text. */
export function CustomEmojiImg({ id, name, big }: { id: string; name: string; big?: boolean }) {
  const emoji = useEmojiIndex().emojiById.get(id)
  if (!emoji) return <span className="text-faint">:{name}:</span>
  return <EmojiImage emoji={emoji} big={big} />
}

export function EmojiImage({ emoji, big, className = '' }: { emoji: CustomEmoji; big?: boolean; className?: string }) {
  return (
    <img
      src={mediaUrl(emoji.url) ?? ''}
      alt={`:${emoji.name}:`}
      title={`:${emoji.name}:`}
      draggable={false}
      loading="lazy"
      className={`lm-cemoji ${big ? 'lm-cemoji-big' : ''} ${className}`}
    />
  )
}

/** The glyph of a reaction: unicode text, or the image of a custom emoji (nothing once it was deleted). */
export function ReactionGlyph({ emoji }: { emoji: string }) {
  const id = customIdOf(emoji)
  const found = useEmojiIndex().emojiById.get(id ?? '')
  if (id === null) return <span className="text-[16px] leading-none">{emoji}</span>
  return found ? <EmojiImage emoji={found} /> : <span className="text-[16px] leading-none">❔</span>
}

/** Emoji-only text at jumbo size: unicode as big glyphs, custom emoji as big images. */
export function JumboText({ text }: { text: string }) {
  const out: React.ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(customToken())) {
    const i = m.index ?? 0
    if (i > last) out.push(text.slice(last, i))
    out.push(<CustomEmojiImg key={i} id={m[3]} name={m[2]} big />)
    last = i + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return <span className="text-[44px] leading-[1.2]">{out}</span>
}
