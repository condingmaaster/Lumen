import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { customIdOf, customToken, useEmojiIndex } from '../lib/customEmoji'
import { mediaUrl } from '../lib/connection'
import { useReading } from '../lib/reading'
import type { CustomEmoji } from '../lib/protocol'
import { FAV_MAX, isFavorite, subscribeFavorites, toggleFavorite } from '../lib/emoji'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { Floating, copyText, useAnchor, useMenuNav } from './Overlay'
import { emojify } from './UnicodeEmoji'

/** One custom emoji as an inline image; unknown (deleted) ones stay as `:name:` text. */
export function CustomEmojiImg({ id, name, big }: { id: string; name: string; big?: boolean }) {
  const emoji = useEmojiIndex().emojiById.get(id)
  // A click shows where it comes from, as in Discord (with "Zu Favoriten" for the picker).
  const card = useAnchor()
  if (!emoji) return <span className="text-faint">:{name}:</span>
  const open = card.toggle
  return (
    <>
      <span
        role="button"
        tabIndex={0}
        aria-label={`:${emoji.name}: – Emoji-Infos`}
        className="cursor-pointer"
        onClick={(e) => (e.stopPropagation(), open(e.currentTarget))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return
          e.preventDefault()
          e.stopPropagation()
          open(e.currentTarget)
        }}
      >
        <EmojiImage emoji={emoji} big={big} />
      </span>
      {card.anchor && (
        <Floating anchor={card.anchor} side="top" align="center" onClose={card.close}>
          <EmojiCard emoji={emoji} />
        </Floating>
      )}
    </>
  )
}

function EmojiCard({ emoji }: { emoji: CustomEmoji }) {
  const nav = useMenuNav()
  const key = `c:${emoji.id}`
  const fav = useSyncExternalStore(subscribeFavorites, () => isFavorite(key))
  const space = useStore((s) => s.spaces.find((sp) => sp.id === emoji.space_id)?.name)
  const flip = () => {
    if (!fav && !toggleFavorite(key)) toast(`Höchstens ${FAV_MAX} Favoriten – nimm erst einen raus.`, { kind: 'error' })
    else if (fav) toggleFavorite(key)
  }
  return (
    <div {...nav} className="lm-menu glass flex w-64 outline-none items-center gap-3 rounded-card border border-line bg-elevated p-3 shadow-2xl">
      <EmojiImage emoji={emoji} big className="!h-12 !w-12 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-fg">:{emoji.name}:</p>
        <p className="truncate text-xs text-muted">{space ? `Eigenes Emoji von ${space}` : 'Eigenes Emoji'}</p>
        <div className="mt-2 flex gap-1.5">
          <button onClick={flip} className={`rounded-full border px-2 py-0.5 text-xs transition-colors ${fav ? 'border-warning/60 text-warning' : 'border-line text-muted hover:text-fg'}`}>
            {fav ? '★ Favorit' : '☆ Zu Favoriten'}
          </button>
          <button onClick={() => void copyText(`:${emoji.name}:`, true).then((ok) => ok || toast('Kopieren ging nicht.', { kind: 'error' }))} className="rounded-full border border-line px-2 py-0.5 text-xs text-muted hover:text-fg">
            Kürzel kopieren
          </button>
        </div>
      </div>
    </div>
  )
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
  return <span className="text-[44px] leading-[1.2]">{out.map((n, k) => (typeof n === 'string' ? emojify(n, k) : n))}</span>
}
