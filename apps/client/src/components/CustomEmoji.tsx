import { useEffect, useRef, useState } from 'react'
import { customIdOf, customToken, useEmojiIndex } from '../lib/customEmoji'
import { mediaUrl } from '../lib/connection'
import { useReading } from '../lib/reading'
import type { CustomEmoji } from '../lib/protocol'

/** One custom emoji as an inline image; unknown (deleted) ones stay as `:name:` text. */
export function CustomEmojiImg({ id, name, big }: { id: string; name: string; big?: boolean }) {
  const emoji = useEmojiIndex().emojiById.get(id)
  if (!emoji) return <span className="text-faint">:{name}:</span>
  return <EmojiImage emoji={emoji} big={big} />
}

export function EmojiImage({ emoji, big, className = '' }: { emoji: CustomEmoji; big?: boolean; className?: string }) {
  const play = useReading((s) => s.animEmoji)
  if (emoji.animated && !play) return <StillEmoji emoji={emoji} big={big} className={className} />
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

function StillEmoji({ emoji, big, className }: { emoji: CustomEmoji; big?: boolean; className: string }) {
  return <StillImage src={mediaUrl(emoji.url) ?? ''} label={`:${emoji.name}:`} className={`lm-cemoji ${big ? 'lm-cemoji-big' : ''} ${className}`} />
}

// An animated picture (emoji, sticker) held on its first frame: drawn once into a canvas (showing a cross-origin
// picture there is fine, only reading it back would not be), the moving picture while pointed at. Loaded once it
// comes into view, as the lazy <img> of a playing one.
export function StillImage({ src, label, className }: { src: string; label: string; className: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [hover, setHover] = useState(false)
  // The canvas stays mounted (hidden while the moving picture shows), so leaving brings the still frame back at once.
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    // Blank until the (new) picture is there, never the one before.
    c.width = c.height = 1
    const img = new Image()
    img.onload = () => {
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      c.getContext('2d')?.drawImage(img, 0, 0)
    }
    const seen = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return
      seen.disconnect()
      if (src) img.src = src
    })
    seen.observe(c)
    return () => {
      seen.disconnect()
      img.onload = null
    }
  }, [src])
  return (
    <>
      {hover && <img src={src} alt={label} title={label} draggable={false} className={className} onMouseLeave={() => setHover(false)} />}
      <canvas
        ref={canvas}
        width={1}
        height={1}
        role="img"
        aria-label={label}
        title={label}
        className={className}
        hidden={hover}
        style={hover ? { display: 'none' } : undefined}
        onMouseEnter={() => setHover(true)}
      />
    </>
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
