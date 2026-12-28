import type { ReactNode } from 'react'

// Small, safe subset: ```code blocks```, **bold**, *italic*, __underline__, ~~strike~~, `code`, ||spoiler||,
// links and @mentions. Builds React nodes, never HTML strings.
const TOKEN =
  /(\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*\s][^*]*\*|`[^`]+`|\|\|[^|]+\|\||https?:\/\/[^\s<]+|@[a-zA-Z0-9_.-]{2,32})/g

interface Props {
  text: string
  /** My username (lowercase), mentions of it are highlighted stronger. */
  self?: string
  onMention?: (username: string, el: HTMLElement) => void
  /** Whether an @name belongs to a known user; unknown names stay plain text. Default: all known. */
  known?: (username: string) => boolean
  /** Bigger glyphs for emoji-only messages. */
  jumbo?: boolean
}

export function Markdown({ text, self, onMention, known, jumbo }: Props) {
  if (jumbo) return <span className="text-[44px] leading-[1.2]">{text}</span>
  const parts = text.split(/```(?:[a-z0-9]+\n)?([\s\S]*?)```/g)
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <pre key={i} className="my-1 max-w-full overflow-x-auto rounded-lg border border-line bg-surface-2 p-2.5 font-mono text-[0.85em] leading-relaxed whitespace-pre-wrap">
            {p.replace(/^\n|\n$/g, '')}
          </pre>
        ) : (
          quoteBlocks(p).map((b, j) =>
            b.quote ? (
              <blockquote key={`${i}.${j}`} className="lm-blockquote">
                <Inline text={b.text} self={self} onMention={onMention} known={known} />
              </blockquote>
            ) : (
              <Inline key={`${i}.${j}`} text={b.text} self={self} onMention={onMention} known={known} />
            ),
          )
        ),
      )}
    </>
  )
}

/** Splits text into plain runs and "> quote" blocks (consecutive quoted lines). Block boundaries swallow their newline. */
function quoteBlocks(text: string): { quote: boolean; text: string }[] {
  if (!text.includes('>')) return [{ quote: false, text }]
  const out: { quote: boolean; text: string }[] = []
  for (const line of text.split('\n')) {
    const q = /^> ?(.*)$/.exec(line)
    const prev = out[out.length - 1]
    if (prev && prev.quote === !!q) prev.text += `\n${q ? q[1] : line}`
    else out.push({ quote: !!q, text: q ? q[1] : line })
  }
  return out
}

function Inline({ text, self, onMention, known }: Omit<Props, 'jumbo'>) {
  const out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(TOKEN)) {
    const t = m[0]
    const i = m.index ?? 0
    if (i > last) out.push(text.slice(last, i))
    if (t.startsWith('**')) out.push(<strong key={i}>{t.slice(2, -2)}</strong>)
    else if (t.startsWith('__')) out.push(<u key={i}>{t.slice(2, -2)}</u>)
    else if (t.startsWith('~~')) out.push(<s key={i}>{t.slice(2, -2)}</s>)
    else if (t.startsWith('`'))
      out.push(
        <code key={i} className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[0.88em]">
          {t.slice(1, -1)}
        </code>,
      )
    else if (t.startsWith('||')) out.push(<Spoiler key={i}>{t.slice(2, -2)}</Spoiler>)
    else if (t.startsWith('http'))
      out.push(
        <a key={i} href={t} target="_blank" rel="noreferrer" className="text-accent hover:underline">
          {t}
        </a>,
      )
    else if (t.startsWith('@')) {
      // Only treat as a mention at a word boundary (not inside e-mail addresses).
      const before = text[i - 1]
      if (before && /[\w.]/.test(before)) out.push(t)
      else {
        const name = t.slice(1).replace(/[.]+$/, '')
        const isSelf = !!self && name.toLowerCase() === self
        if (!isSelf && known && !known(name)) out.push(t)
        else {
          out.push(
            <span
              key={i}
              role="button"
              tabIndex={0}
              onClick={(e) => onMention?.(name, e.currentTarget)}
              className={`cursor-pointer rounded px-0.5 font-medium transition-colors ${
                isSelf ? 'bg-warning/25 text-warning hover:bg-warning/35' : 'bg-accent-soft text-accent hover:bg-accent hover:text-on-accent'
              }`}
            >
              @{name}
            </span>,
          )
          if (name.length + 1 < t.length) out.push(t.slice(name.length + 1))
        }
      }
    } else out.push(<em key={i}>{t.slice(1, -1)}</em>)
    last = i + t.length
  }
  if (last < text.length) out.push(text.slice(last))
  return <>{out}</>
}

function Spoiler({ children }: { children: ReactNode }) {
  return (
    <span
      tabIndex={0}
      className="lm-spoiler cursor-pointer rounded bg-fg/80 px-1 text-transparent transition-colors hover:bg-surface-2 hover:text-fg focus:bg-surface-2 focus:text-fg"
    >
      {children}
    </span>
  )
}

/** True if the text mentions the given username as a standalone @mention. */
export function mentions(text: string, username: string | undefined): boolean {
  if (!username) return false
  const esc = username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^\\w.])@${esc}(?![\\w-])`, 'i').test(text)
}
