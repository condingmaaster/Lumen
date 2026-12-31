import { Check, Copy, Hash, MessageCircle, MessagesSquare, PictureInPicture2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { checkBurst } from '../lib/fx'
import { XYZ, startsWord } from '../lib/search'
import { fenceParts, taskDone, taskKey, taskOf, toggleTask, useTasks } from '../lib/tasks'
import { linkTarget, openMessageLink, parseMessageLink } from '../lib/links'
import { useStore } from '../lib/store'
import { plainText } from '../lib/customEmoji'
import { useUi } from '../lib/ui'
import { useReading } from '../lib/reading'
import { toast } from '../lib/toast'
import { ConfirmDialog, copyText } from './Overlay'
import { load, save } from '../lib/storage'
import { CustomEmojiImg, JumboText } from './CustomEmoji'
import { emojify } from './UnicodeEmoji'
import { TextFxRun } from './TextFx'
import { FX_TOKEN, parseFx } from '../lib/textfx'
import { TIME_TOKEN, formatTime, parseTimeToken, useNow } from '../lib/timestamps'
import type { TimeStyle } from '../lib/timestamps'
import { dockable } from './dockParts'
import { codeOf, popCode, rememberCode } from '../lib/codeWindows'
import { highlight } from '../lib/highlight'
import { isMobile } from '../lib/mobile'

/** Things inside a message that do their own thing on click (a task line or spoiler around them stays as it is). */
const OWN_CLICK = 'a, button, [role="button"], [role="link"]'
// Only between the click and the element listening: a message shown inside a button (a preview) still ticks.
const ownClick = (e: { target: EventTarget; currentTarget: Element }) => {
  const hit = (e.target as Element).closest?.(OWN_CLICK)
  return !!hit && hit !== e.currentTarget && e.currentTarget.contains(hit)
}

// Small, safe subset: ```code blocks```, **bold**, *italic* and _italic_, __underline__, ~~strike~~, `code`, ||spoiler||,
// links and [masked](https://…) links, "# / ## / ###" headings, "-# " small text, "- " and "1. " lists, @mentions, #channel links, <:name:id> custom emoji, {effect:text} text effects (lib/textfx.ts), "XYZ 80 64 -30" coordinates and "[ ] task" lines. Builds React nodes, never HTML strings.
// The coordinate alternative has to stay in step with XYZ in lib/search.ts.
const BASE_TOKEN =
  /(\\[*_~`|<>#@[\]():\\-]|[xX][yY][zZ](?:\s*:)?\s+-?\d{1,8}[,\s]+-?\d{1,4}[,\s]+-?\d{1,8}(?=\s|$)|<a?:[a-z0-9_]{2,32}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}>|\*\*\*[^*]+\*\*\*|\*\*(?:`[^`]+`|`(?![^`]*`)|[^*`]|\*(?!\*))+\*\*|__(?:[^_]|_(?!_))+__|_[^_\s][^_\n]*_(?!\w)|~~[^~]+~~|\*(?=[^*\s])(?:`[^`]+`|`(?![^`]*`)|\*\*[^*]+\*\*|[^*`])+\*|`[^`]+`|\|\|(?:[^|]|\|(?!\|))+\|\||\[[^\]\n]{1,200}\]\((?:<https?:\/\/[^\s<>]+>|https?:\/\/(?:[^\s()<]|\([^\s()<]*\))+)\)|<https?:\/\/[^\s<>]+>|https?:\/\/[^\s<]+|@[a-zA-Z0-9_.-]{2,32}|#[\wäöüÄÖÜß-]{1,32})/
const TOKEN = new RegExp(`(${FX_TOKEN}|${TIME_TOKEN}|${BASE_TOKEN.source.slice(1)}`, 'g')

/** A bare link ends before trailing punctuation and an unmatched ")" or "]": in "(siehe https://x.de/a)." only https://x.de/a is the link. */
function trimUrl(t: string): [string, string] {
  let end = t.length
  const count = (ch: string) => t.slice(0, end).split(ch).length - 1
  while (end > 0) {
    const c = t[end - 1]
    if (/[.,;:!?'"]/.test(c) || (c === ')' && count(')') > count('(')) || (c === ']' && count(']') > count('['))) end--
    else break
  }
  return [t.slice(0, end), t.slice(end)]
}

interface Props {
  text: string
  /** My username (lowercase), mentions of it are highlighted stronger. */
  self?: string
  onMention?: (username: string, el: HTMLElement) => void
  /** Whether an @name belongs to a known user; unknown names stay plain text. Default: all known. */
  known?: (username: string) => boolean
  /** Bigger glyphs for emoji-only messages. */
  jumbo?: boolean
  /** The message this text belongs to: its task lines can be ticked (kept on this device). Without it they are read-only. */
  taskId?: string
}

export function Markdown({ text, self, onMention, known, jumbo, taskId }: Props) {
  if (jumbo) return <JumboText text={text} />
  return (
    <>
      {fenceParts(text).map((part, i) =>
        part.code ? (
          <CodeBlock key={i} text={part.text} lang={part.lang} />
        ) : (
          quoteBlocks(part.text, part.line).map((b, j) =>
            b.heading ? (
              <div key={`${i}.${j}`} role="heading" aria-level={b.heading} className={`lm-h lm-h${b.heading}`}>
                <Inline text={b.text} self={self} onMention={onMention} known={known} />
              </div>
            ) : b.sub ? (
              <div key={`${i}.${j}`} className="lm-subtext">
                <Inline text={b.text} self={self} onMention={onMention} known={known} />
              </div>
            ) : b.list ? (
              <List key={`${i}.${j}`} list={b.list} self={self} onMention={onMention} known={known} />
            ) : b.task ? (
              <TaskLine key={`${i}.${j}`} id={taskId} line={b.line} text={b.task.text} checked={b.task.checked}>
                <Inline text={b.task.text} self={self} onMention={onMention} known={known} />
              </TaskLine>
            ) : b.quote ? (
              <blockquote key={`${i}.${j}`} className="lm-blockquote">
                <QuoteBody text={b.text} self={self} onMention={onMention} known={known} />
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

interface ListItem {
  text: string
  /** Indented by two or more spaces: one level deeper. */
  deep: boolean
}

interface Block {
  quote: boolean
  text: string
  /** "# ", "## ", "### " line. */
  heading?: 1 | 2 | 3
  /** "-# " small, muted line. */
  sub?: boolean
  /** Consecutive "- " / "* " or "1. " lines; `start` is the first number of a numbered list. */
  list?: { ordered: boolean; start: number; items: ListItem[] }
  /** A "[ ] task" line (alone in its block) and its line index within the message. */
  task?: { text: string; checked: boolean }
  line: number
}

const BLOCK_START = /^(?:> |>>> |#{1,3} |-# |\s*[-*] |\s*\d{1,3}\. )|\[/m

/** Splits text into plain runs, "> quote" blocks (consecutive quoted lines), headings, small text, lists and task
 *  lines. Block boundaries swallow their newline. */
function quoteBlocks(text: string, firstLine: number, inQuote = false): Block[] {
  if (!BLOCK_START.test(text)) return [{ quote: false, text, line: firstLine }]
  const out: Block[] = []
  // ">>> " quotes everything from there to the end of the message, as in Discord.
  let rest = false
  text.split('\n').forEach((line, n) => {
    if (rest) {
      out[out.length - 1].text += `\n${line}`
      return
    }
    const all = inQuote ? null : /^>>> (.*)$/.exec(line)
    if (all) {
      rest = true
      out.push({ quote: true, text: all[1], line: firstLine + n })
      return
    }
    // Inside a quote: no nested quotes and no task boxes (a tick there would belong to someone else's list).
    const q = inQuote ? null : /^> (.*)$/.exec(line)
    const task = q || inQuote ? null : taskOf(line)
    const h = q || task ? null : /^(#{1,3}) (.*\S.*)$/.exec(line)
    const sub = q || task || h ? null : /^-# (.*\S.*)$/.exec(line)
    const li = q || task || h || sub ? null : /^( *)(?:([-*])|(\d{1,3})\.) (.*\S.*)$/.exec(line)
    const prev = out[out.length - 1]
    if (task) out.push({ quote: false, text: line, task, line: firstLine + n })
    else if (h) out.push({ quote: false, text: h[2], heading: h[1].length as 1 | 2 | 3, line: firstLine + n })
    else if (sub) out.push({ quote: false, text: sub[1], sub: true, line: firstLine + n })
    else if (li) {
      const ordered = !li[2]
      const item = { text: li[4], deep: li[1].length >= 2 }
      // A deeper item continues the list above whatever its marker; a top-level one only a list of its own kind.
      if (prev?.list && (item.deep || prev.list.ordered === ordered)) prev.list.items.push(item)
      else out.push({ quote: false, text: '', list: { ordered, start: ordered ? Number(li[3]) : 1, items: [item] }, line: firstLine + n })
    } else if (prev && !prev.task && !prev.heading && !prev.sub && !prev.list && prev.quote === !!q) prev.text += `\n${q ? q[1] : line}`
    else out.push({ quote: !!q, text: q ? q[1] : line, line: firstLine + n })
  })
  return out
}

/** A quote's text: headings, small text and lists work inside it too. */
function QuoteBody({ text, ...inline }: Omit<Props, 'jumbo' | 'taskId'>) {
  return (
    <>
      {quoteBlocks(text, 0, true).map((b, k) =>
        b.heading ? (
          <div key={k} role="heading" aria-level={b.heading} className={`lm-h lm-h${b.heading}`}>
            <Inline text={b.text} {...inline} />
          </div>
        ) : b.sub ? (
          <div key={k} className="lm-subtext">
            <Inline text={b.text} {...inline} />
          </div>
        ) : b.list ? (
          <List key={k} list={b.list} {...inline} />
        ) : (
          <Inline key={k} text={b.text} {...inline} />
        ),
      )}
    </>
  )
}

function List({ list, ...inline }: { list: NonNullable<Block['list']> } & Omit<Props, 'text' | 'jumbo' | 'taskId'>) {
  const Tag = list.ordered ? 'ol' : 'ul'
  return (
    <Tag className={`lm-list ${list.ordered ? 'lm-ol' : 'lm-ul'}`} start={list.ordered && list.start !== 1 ? list.start : undefined}>
      {list.items.map((it, k) => (
        <li key={k} data-deep={it.deep || undefined}>
          <Inline text={it.text} {...inline} />
        </li>
      ))}
    </Tag>
  )
}

/** One "[ ] task" line as a checkbox. A tick is local to this device; a message that is not sent yet has no id to keep it under. */
function TaskLine({ id, line, text, checked, children }: { id?: string; line: number; text: string; checked: boolean; children: ReactNode }) {
  const key = id ? taskKey(id, line, text) : null
  const done = useTasks((s) => taskDone(s.done, key ?? '', checked))
  const box = useRef<HTMLSpanElement>(null)
  const toggle = () => {
    if (key && toggleTask(key, checked) && box.current) checkBurst(box.current)
  }
  return (
    <div
      className="lm-task"
      data-done={done || undefined}
      data-static={!key || undefined}
      onClick={(e) => {
        // Links, mentions and chips (coordinates, #channel) keep their own behaviour, a text selection is not a tick.
        if (ownClick(e) || getSelection()?.toString()) return
        toggle()
      }}
    >
      <span
        ref={box}
        role="checkbox"
        aria-checked={done}
        tabIndex={key ? 0 : -1}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return
          e.preventDefault()
          toggle()
        }}
        className="lm-task-box"
      >
        {done ? '✓' : ''}
      </span>
      <span className="min-w-0">{children}</span>
    </div>
  )
}

function Inline({ text, self, onMention, known }: Omit<Props, 'jumbo' | 'taskId'>) {
  const out: ReactNode[] = []
  let last = 0
  const re = new RegExp(TOKEN)
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const t = m[0]
    const i = m.index
    // "xyz 1 2 3" and "_kursiv_" glued to a word (no lookbehind in the pattern, see search.ts) stay plain text;
    // the search goes on right after that character, so a mention or link further on still counts.
    if (((t[0] === 'x' || t[0] === 'X') || (t[0] === '_' && t[1] !== '_')) && !startsWord(text, i)) {
      re.lastIndex = i + 1
      continue
    }
    if (i > last) out.push(text.slice(last, i))
    // "\*" shows a plain "*" (as in Discord): the character after a backslash starts nothing.
    if (t[0] === '\\') {
      out.push(t.slice(1))
      last = i + t.length
      continue
    }
    const xyz = XYZ.exec(t)
    const fx = t.startsWith('{') ? parseFx(t) : null
    if (fx)
      out.push(
        <TextFxRun key={i} fx={fx.fx} text={fx.text}>
          <Inline text={fx.text} self={self} onMention={onMention} known={known} />
        </TextFxRun>,
      )
    else if (t.startsWith('<t:')) {
      const ts = parseTimeToken(t)
      out.push(ts ? <Timestamp key={i} at={ts.at} style={ts.style} /> : t)
    } else if (t.startsWith('<') && !t.startsWith('<http')) {
      const [, name, id] = t.slice(1, -1).split(':')
      out.push(<CustomEmojiImg key={i} id={id} name={name} />)
    } else if (xyz) out.push(<Coords key={i} x={Number(xyz[1])} y={Number(xyz[2])} z={Number(xyz[3])} />)
    // Only a real ***x*** ("***a**" is bold "*a", not an empty bold italic).
    else if (t.startsWith('***') && t.endsWith('***') && t.length > 6)
      out.push(
        <strong key={i}>
          <em><Inline text={t.slice(3, -3)} self={self} onMention={onMention} known={known} /></em>
        </strong>,
      )
    else if (t.startsWith('**')) out.push(<strong key={i}><Inline text={t.slice(2, -2)} self={self} onMention={onMention} known={known} /></strong>)
    else if (t[0] === '_' && t[1] !== '_') out.push(<em key={i}><Inline text={t.slice(1, -1)} self={self} onMention={onMention} known={known} /></em>)
    else if (t.startsWith('__')) out.push(<u key={i}><Inline text={t.slice(2, -2)} self={self} onMention={onMention} known={known} /></u>)
    else if (t.startsWith('~~')) out.push(<s key={i}><Inline text={t.slice(2, -2)} self={self} onMention={onMention} known={known} /></s>)
    else if (t.startsWith('`'))
      out.push(
        <code key={i} className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[0.88em]">
          {t.slice(1, -1)}
        </code>,
      )
    else if (t.startsWith('||')) out.push(<Spoiler key={i}><Inline text={t.slice(2, -2)} self={self} onMention={onMention} known={known} /></Spoiler>)
    else if (t.startsWith('[')) {
      const at = t.indexOf('](')
      // "[text](<url>)": the brackets only ask for no preview (as in Discord).
      const url = t.slice(at + 2, -1).replace(/^<(.*)>$/, '$1')
      // The real address stays visible on hover: the text alone could pretend to be another site.
      out.push(
        <MaskedLink key={i} url={url}>
          {linkText(t.slice(1, at))}
        </MaskedLink>,
      )
    } else if (t.startsWith('<http'))
      // "<link>" is a link without a preview card; the brackets are not shown.
      out.push(
        <a key={i} href={t.slice(1, -1)} target="_blank" rel="noreferrer" className="text-accent hover:underline">
          {t.slice(1, -1)}
        </a>,
      )
    else if (t.startsWith('http')) {
      const [url, after] = trimUrl(t)
      if (parseMessageLink(url)) out.push(<MessageLink key={i} url={url} />)
      else
        out.push(
          <a key={i} href={url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
            {url}
          </a>,
        )
      if (after) out.push(after)
    }
    else if (t.startsWith('#')) out.push(startsWord(text, i) ? <ChannelRef key={i} name={t.slice(1)} /> : t)
    else if (t.startsWith('@')) {
      // Only treat as a mention at a word boundary (not inside e-mail addresses, nor after a "/", as mentions() and the pings count it).
      const before = text[i - 1]
      const name = t.slice(1).replace(/[.]+$/, '')
      // "@..." is punctuation, nobody's name.
      if ((before && /[\w./]/.test(before)) || !name) out.push(t)
      else {
        const isSelf = !!self && name.toLowerCase() === self
        // @everyone / @here: a plain pill, nobody's profile behind it (only where the caller says it pings).
        if (/^(everyone|here)$/i.test(name) && (!known || known(name))) {
          out.push(
            <span key={i} className="rounded bg-accent-soft px-0.5 font-medium text-accent">
              @{name}
            </span>,
          )
          if (name.length + 1 < t.length) out.push(t.slice(name.length + 1))
        } else if (!isSelf && known && !known(name)) out.push(t)
        else {
          out.push(
            <span
              key={i}
              role="button"
              tabIndex={0}
              onClick={(e) => onMention?.(name, e.currentTarget)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return
                e.preventDefault()
                onMention?.(name, e.currentTarget)
              }}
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
    } else out.push(<em key={i}><Inline text={t.slice(1, -1)} self={self} onMention={onMention} known={known} /></em>)
    last = i + t.length
  }
  if (last < text.length) out.push(text.slice(last))
  return <>{out.map((n, k) => (typeof n === 'string' ? emojify(n, k) : n))}</>
}

/** A ```code block```: a language word right after the fence ("```js") becomes a label, a button copies the code,
 * another opens it as a window (lib/codeWindows; also pulled to the edge to dock). In a window it fills the space. */
function CodeBlock({ text, lang, fill }: { text: string; lang?: string; fill?: boolean }) {
  const code = text.replace(/^\n|\n$/g, '')
  const toks = useMemo(() => highlight(code, lang), [code, lang])
  const [done, setDone] = useState(false)
  const btn = `rounded-md border border-line bg-elevated p-1.5 text-muted transition-opacity hover:text-fg focus-visible:opacity-100 group-hover:opacity-100`
  return (
    <div className={`lm-codeblock group relative max-w-full ${fill ? 'flex min-h-0 flex-1 flex-col' : 'my-1'}`}>
      {!fill && !isMobile() && (
        <button
          type="button"
          title="Als Fenster öffnen (an den Rand ziehen = andocken)"
          aria-label="Code als Fenster öffnen"
          {...dockable(() => rememberCode({ text: code, lang }))}
          onClick={() => popCode({ text: code, lang })}
          className={`absolute top-1.5 right-10 ${btn} opacity-0 [@media(hover:none)]:opacity-100`}
        >
          <PictureInPicture2 size={14} />
        </button>
      )}
      <pre className={`max-w-full overflow-x-auto border-line bg-surface-2 p-2.5 font-mono ${fill ? 'min-h-0 flex-1 overflow-y-auto pr-12' : `rounded-lg border ${isMobile() ? 'pr-10' : 'pr-20'}`} text-[0.85em] leading-relaxed whitespace-pre-wrap`}>
        {lang && <span className="mb-1 block font-sans text-[11px] font-semibold tracking-wide text-faint uppercase select-none">{lang}</span>}
        {toks ? toks.map((t, i) => (t.k ? <span key={i} className={`lm-hl-${t.k}`}>{t.t}</span> : t.t)) : code}
      </pre>
      <button
        type="button"
        title="Code kopieren"
        aria-label="Code kopieren"
        onClick={() =>
          void copyText(code).then((ok) => {
            if (!ok) return toast('Kopieren ging nicht – markiere den Code bitte von Hand.', { kind: 'error' })
            setDone(true)
            setTimeout(() => setDone(false), 1600)
          })
        }
        className={`absolute top-1.5 right-1.5 ${btn} ${done || fill ? 'opacity-100' : 'opacity-0 [@media(hover:none)]:opacity-100'}`}
      >
        {done ? <Check size={14} /> : <Copy size={14} />}
      </button>
    </div>
  )
}

/** A code block as a dockable window ("code:<hash>"). */
export function CodeWindow({ id }: { id: string }) {
  const c = codeOf(id)
  if (!c) return <p className="flex-1 bg-surface p-6 text-center text-sm text-muted">Dieser Code ist auf diesem Gerät nicht mehr gespeichert.</p>
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface p-2 text-sm">
      <CodeBlock text={c.text} lang={c.lang} fill />
    </div>
  )
}

/** "<t:…>": that moment in the reader's own time; the relative style ("in 3 Stunden") keeps counting. */
function Timestamp({ at, style }: { at: number; style: TimeStyle }) {
  const now = useNow(style === 'R')
  return (
    <time dateTime={new Date(at).toISOString()} title={formatTime(at, 'F')} className="lm-tstamp">
      {formatTime(at, style, now)}
    </time>
  )
}

/** A coordinate someone shared with "XYZ": one chip copies the world point, one the Nether point (x and z divided by 8). */
function Coords({ x, y, z }: { x: number; y: number; z: number }) {
  const [done, setDone] = useState<string | null>(null)
  // The clipboard can be blocked: then a marked field with the text is shown, to copy by hand.
  const [manual, setManual] = useState<string | null>(null)
  const world = `${x} ${y} ${z}`
  // Floor, not truncate: -9 / 8 lands in the block at -2. The height stays open ("~"), the Nether is not a 1:8 map in Y.
  const nether = `${Math.floor(x / 8)} ~ ${Math.floor(z / 8)}`
  const copy = async (text: string) => {
    if (await copyText(text)) {
      setManual(null)
      setDone(text)
      setTimeout(() => setDone((d) => (d === text ? null : d)), 1600)
    } else setManual(text)
  }
  const chip = (text: string, label: string, kind: 'world' | 'nether') => (
    <button type="button" onClick={() => void copy(text)} title={`${label} kopieren`} className={`lm-coord lm-coord-${kind}`}>
      <span>
        {label} · {text}
      </span>
      {done === text ? <Check size={13} /> : <Copy size={13} />}
    </button>
  )
  return (
    <span className="lm-coords">
      {chip(world, 'Welt', 'world')}
      {chip(nether, 'Nether X/Z', 'nether')}
      {manual && (
        <input
          readOnly
          autoFocus
          value={manual}
          aria-label="Mit Strg+C kopieren"
          onFocus={(e) => e.currentTarget.select()}
          className="w-44 rounded-md border border-line bg-app/60 px-2 py-0.5 font-mono text-xs text-fg outline-none focus:border-accent"
        />
      )}
    </span>
  )
}

/** A link to a message here: a chip with the chat's name that jumps there; an unknown chat keeps the plain link. */
/** "#name": a link to the text channel of that name in the open server; anything else stays plain text. */
function ChannelRef({ name }: { name: string }) {
  const lower = name.toLowerCase()
  const spaceId = useUi((s) => (s.view.kind === 'space' ? s.view.spaceId : null))
  const channelId = useStore(
    (s) =>
      s.spaces
        .find((x) => x.id === spaceId)
        ?.categories.flatMap((c) => c.channels)
        .find((c) => c.kind === 'text' && c.name === lower)?.id ?? null,
  )
  if (!spaceId || !channelId) return <>#{name}</>
  const open = () => useUi.getState().openSpace(spaceId, channelId)
  return (
    <span
      role="link"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => e.key === 'Enter' && open()}
      {...dockable(channelId)}
      title="Kanal öffnen (ziehen zum Andocken)"
      className="lm-msglink inline-flex cursor-pointer items-center gap-0.5 rounded-md bg-accent-soft px-1 py-px align-baseline text-[0.92em] font-medium text-accent hover:underline"
    >
      <Hash size={13} className="shrink-0" />
      {lower}
    </span>
  )
}

function MessageLink({ url }: { url: string }) {
  const { channelId, messageId } = parseMessageLink(url)!
  const target = useStore(useShallow((s) => linkTarget(s, channelId)))
  // Hovering shows who wrote the linked message and how it starts, when it is loaded on this device.
  const m = useStore((s) => (messageId ? s.messages[channelId]?.find((x) => x.id === messageId) : undefined))
  let preview: string | null = null
  if (m) {
    // By code points, so an emoji at the cut stays whole (plainText covers spoilers).
    const text = [...plainText(m.content).replace(/\s+/g, ' ').trim()]
    const body = text.length ? (text.length > 140 ? `${text.slice(0, 140).join('')}…` : text.join('')) : m.attachments?.length ? 'Anhang' : ''
    preview = `${m.author.display_name || m.author.username}: ${body}`
  }
  if (!target)
    return (
      <a href={url} target="_blank" rel="noreferrer" className="text-accent hover:underline">
        {url}
      </a>
    )
  const Icon = target.kind === 'thread' ? MessagesSquare : target.kind === 'dm' ? MessageCircle : Hash
  return (
    <a
      href={url}
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) return
        e.preventDefault()
        openMessageLink(channelId, messageId)
      }}
      {...dockable(channelId, { thread: target.kind === 'thread' })}
      title={messageId ? (preview ? `${preview}\n\nKlicken: zur Nachricht springen` : 'Zur Nachricht springen') : 'Kanal öffnen'}
      className="lm-msglink inline-flex items-center gap-1 rounded-md bg-accent-soft px-1.5 py-px align-baseline text-[0.92em] font-medium text-accent no-underline hover:underline"
    >
      <Icon size={13} className="shrink-0" />
      {target.name}
      {messageId && (
        <>
          <span className="text-faint">›</span>
          Nachricht
        </>
      )}
    </a>
  )
}

// Sites the user said not to ask about again (this device only).
const TRUSTED_KEY = 'lumen.trustedDomains'
const trustedList = () => {
  const v = load<unknown>(TRUSTED_KEY, [])
  return Array.isArray(v) ? v.filter((h): h is string => typeof h === 'string') : []
}
const trusted = (host: string) => !!host && (host === location.hostname || host === 'lumen.cousinsmp.de' || trustedList().includes(host))

/**
 * A [text](address) link: its text can pretend to be anything, so the first click shows where it really goes
 * (as Discord does), unless that site is trusted.
 */
// Inside a [masked link] only text styles count (as in Discord): no mentions, links or clickable emoji in a link.
const LINK_STYLE = /\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|__(?:[^_]|_(?!_))+__|~~[^~]+~~|\*[^*\s][^*]*\*|`[^`]+`/g
function linkText(text: string): ReactNode {
  const out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(LINK_STYLE)) {
    const t = m[0]
    const i = m.index ?? 0
    if (i > last) out.push(text.slice(last, i))
    if (t.startsWith('***'))
      out.push(
        <strong key={i}>
          <em>{t.slice(3, -3)}</em>
        </strong>,
      )
    else if (t.startsWith('**')) out.push(<strong key={i}>{t.slice(2, -2)}</strong>)
    else if (t.startsWith('__')) out.push(<u key={i}>{t.slice(2, -2)}</u>)
    else if (t.startsWith('~~')) out.push(<s key={i}>{t.slice(2, -2)}</s>)
    else if (t.startsWith('`'))
      out.push(
        <code key={i} className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[0.88em]">
          {t.slice(1, -1)}
        </code>,
      )
    else out.push(<em key={i}>{t.slice(1, -1)}</em>)
    last = i + t.length
  }
  if (last === 0) return text
  if (last < text.length) out.push(text.slice(last))
  return out
}

function MaskedLink({ url, children }: { url: string; children: ReactNode }) {
  const [ask, setAsk] = useState(false)
  const [remember, setRemember] = useState(false)
  let host = ''
  try {
    host = new URL(url).hostname
  } catch {
    /* the pattern only lets http(s) addresses through */
  }
  const intercept = (e: React.MouseEvent) => {
    if (trusted(host)) return
    e.preventDefault()
    setAsk(true)
  }
  return (
    <>
      <a href={url} target="_blank" rel="noreferrer" title={url} onClick={intercept} onAuxClick={(e) => e.button === 1 && intercept(e)} className="text-accent hover:underline">
        {children}
      </a>
      {ask && (
        <ConfirmDialog
          title="Link öffnen?"
          confirmLabel="Öffnen"
          danger={false}
          onClose={() => setAsk(false)}
          onConfirm={() => {
            if (remember) save(TRUSTED_KEY, [...new Set([...trustedList(), host])])
            window.open(url, '_blank', 'noreferrer')
          }}
        >
          <p>Dieser Link führt zu:</p>
          {/* The real host on its own (as the browser will see it), then the full address. */}
          <p className="mt-2 rounded-lg bg-surface-2 px-3 py-2 font-mono text-[13px] break-all text-fg">
            <span className="block font-bold">{host || '?'}</span>
            <span className="text-muted">{url}</span>
          </p>
          <p className="mt-2">Öffne ihn nur, wenn du der Seite vertraust.</p>
          <label className="mt-3 flex items-center gap-2 text-fg">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="accent-[var(--color-accent)]" />
            Bei {host} nicht mehr nachfragen
          </label>
        </ConfirmDialog>
      )}
    </>
  )
}

/** Hidden until clicked; another click hides it again. With "Spoiler immer zeigen" it starts open. */
function Spoiler({ children }: { children: ReactNode }) {
  const always = useReading((s) => s.spoilers)
  // A click overrides the setting until the setting itself changes (then it rules again).
  const [flipped, setFlipped] = useState(false)
  const [seen, setSeen] = useState(always)
  if (seen !== always) {
    setSeen(always)
    setFlipped(false)
  }
  const shown = always !== flipped
  // A link, mention or emoji inside an open spoiler does its own thing and leaves the spoiler open.
  const own = (e: { target: EventTarget; currentTarget: Element }) => {
    return !ownClick(e)
  }
  const toggle = () => setFlipped((v) => !v)
  return (
    <span
      role="button"
      tabIndex={0}
      aria-expanded={shown}
      onClick={(e) => own(e) && toggle()}
      onKeyDown={(e) => {
        if ((e.key !== 'Enter' && e.key !== ' ') || !own(e)) return
        e.preventDefault()
        toggle()
      }}
      className={`lm-spoiler cursor-pointer rounded px-1 transition-colors ${shown ? 'bg-surface-2 text-fg' : 'bg-fg/80 text-transparent [&>*]:invisible'}`}
    >
      {children}
    </span>
  )
}

/** True if the text mentions the given username as a standalone @mention. */
export function mentions(text: string, username: string | undefined): boolean {
  if (!username) return false
  const esc = username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // "@jo.na" is someone else than "@jo" (names may hold dots); a dot ending the sentence is fine. "\@jo" is written out.
  // Not after a "/" ("https://x.com/@jo" is a link) and not in ```blocks``` or `code`, which show no mention either.
  if (!text.includes('@')) return false
  return new RegExp(`(^|[^\\w.\\\\/]|\\\\\\\\)@${esc}(?![\\w-]|\\.\\w)`, 'i').test(text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' '))
}
