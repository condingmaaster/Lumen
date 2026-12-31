// Custom emoji and stickers of all spaces (everyone may use all of them, in every space and in DMs).
// Text syntax: `<:name:id>` / `<a:name:id>` for emoji (animated), `<sticker:id>` as the whole content of a sticker message.
// Reaction key: `c:<id>`.

import { emojiByCode, emojiOnlyCount, withTone } from './emoji'
import type { CustomEmoji, Space, Sticker } from './protocol'
import { useReading } from './reading'
import { useStore } from './store'
import { TIME_TOKEN, formatTime, parseTimeToken } from './timestamps'

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const TOKEN_SRC = `<a?:[a-z0-9_]{2,32}:${UUID}>`
/** Fresh regex (global, stateful) matching one `<:name:id>` token: groups animated, name, id. */
export const customToken = () => new RegExp(`<(a?):([a-z0-9_]{2,32}):(${UUID})>`, 'g')
const STICKER = new RegExp(`^<sticker:(${UUID})>$`)

export const stickerIdOf = (content: string): string | null => STICKER.exec(content.trim())?.[1] ?? null
export const stickerMarker = (id: string) => `<sticker:${id}>`

export const reactionKey = (e: CustomEmoji) => `c:${e.id}`
export const customIdOf = (reaction: string): string | null => (reaction.startsWith('c:') ? reaction.slice(2) : null)

export interface EmojiIndex {
  emojis: CustomEmoji[]
  emojiById: Map<string, CustomEmoji>
  /** First emoji per name in space order, for `:name:`. */
  emojiByName: Map<string, CustomEmoji>
  stickers: Sticker[]
  stickerById: Map<string, Sticker>
}

let cache: { spaces: Space[]; index: EmojiIndex } | null = null

/** Everything custom across all spaces; recomputed only when the spaces array changes. */
export function emojiIndex(spaces: Space[] = useStore.getState().spaces): EmojiIndex {
  if (cache?.spaces === spaces) return cache.index
  const emojis = spaces.flatMap((s) => s.emojis ?? [])
  const stickers = spaces.flatMap((s) => s.stickers ?? [])
  const emojiByName = new Map<string, CustomEmoji>()
  for (const e of emojis) if (!emojiByName.has(e.name)) emojiByName.set(e.name, e)
  const index = {
    emojis,
    emojiById: new Map(emojis.map((e) => [e.id, e])),
    emojiByName,
    stickers,
    stickerById: new Map(stickers.map((x) => [x.id, x])),
  }
  cache = { spaces, index }
  return index
}

export const useEmojiIndex = () => emojiIndex(useStore((s) => s.spaces))

/** `:name:` → `<:name:id>` for custom emoji, unicode shortcodes → emoji; existing tokens stay untouched. */
export function resolveShortcodes(text: string): string {
  const { emojiByName } = emojiIndex()
  // "\:smile:" stays written out (the message shows ":smile:").
  return text.replace(new RegExp(`${TOKEN_SRC}|\\\\:[a-z0-9_+-]{2,}:|:([a-z0-9_+-]{2,}):`, 'gi'), (m, code?: string) => {
    if (!code) return m
    const custom = emojiByName.get(code.toLowerCase())
    if (custom) return `<${custom.animated ? 'a' : ''}:${custom.name}:${custom.id}>`
    const e = emojiByCode(code)
    return e ? withTone(e.char) : m
  })
}

/** Readable one-line form for quotes and notifications: `:name:` instead of tokens, "Sticker" for sticker messages. */
// Spoilers (`||…||`) come out as ▒▒▒ (reply quotes, notifications, thread names …), as in Discord, unless
// "Spoiler immer zeigen" is on here; `spoilers: false` covers them regardless (text others will see).
export function plainText(content: string, spoilers = useReading.getState().spoilers): string {
  const sticker = stickerIdOf(content)
  if (sticker) return `Sticker ${emojiIndex().stickerById.get(sticker)?.name ?? ''}`.trim()
  return (spoilers ? content : coverSpoilers(content))
    .replace(customToken(), (_m, _a, name: string) => `:${name}:`)
    .replace(new RegExp(TIME_TOKEN, 'g'), (t) => {
      const ts = parseTimeToken(t)
      return ts ? formatTime(ts.at, ts.style === 'R' ? 'f' : ts.style) : t
    })
}

// Same spoiler shape and order as the renderer (Markdown): left to right, code first where it starts first, so
// `||a `b` c||` is one spoiler and `a || b` in code none.
// Code spans stay on one line: the renderer pairs backticks only within one block (list item, quote …),
// and covering a bit too much is better than showing a spoiler.
const coverSpoilers = (text: string) => text.replace(/```[\s\S]*?```|`[^`\n]+`|\|\|[^|]+\|\|/g, (m) => (m.startsWith('|') ? '▒▒▒' : m))

/** Number of emoji (unicode and custom) when the text is nothing but those, otherwise 0. */
export function jumboCount(text: string): number {
  let custom = 0
  const rest = text.replace(customToken(), () => {
    custom++
    return ' '
  })
  const unicode = rest.trim() ? emojiOnlyCount(rest) : 0
  if (rest.trim() && !unicode) return 0
  const total = custom + unicode
  return total > 0 && total <= 27 ? total : 0
}
