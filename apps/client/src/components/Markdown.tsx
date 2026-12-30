import { Check, Copy, Hash, MessageCircle, MessagesSquare } from 'lucide-react'
import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { checkBurst } from '../lib/fx'
import { XYZ, startsWord } from '../lib/search'
import { fenceParts, taskDone, taskKey, taskOf, toggleTask, useTasks } from '../lib/tasks'
import { linkTarget, openMessageLink, parseMessageLink } from '../lib/links'
import { useStore } from '../lib/store'
import { copyText } from './Overlay'
import { CustomEmojiImg, JumboText } from './CustomEmoji'
import { TextFxRun } from './TextFx'
import { FX_TOKEN, parseFx } from '../lib/textfx'

// Small, safe subset: ```code blocks```, **bold**, *italic*, __underline__, ~~strike~~, `code`, ||spoiler||,
// links, @mentions, <:name:id> custom emoji, {effect:text} text effects (lib/textfx.ts), "XYZ 80 64 -30" coordinates and "[ ] task" lines. Builds React nodes, never HTML strings.
// The coordinate alternative has to stay in step with XYZ in lib/search.ts.
const BASE_TOKEN =
  /([xX][yY][zZ](?:\s*:)?\s+-?\d{1,8}[,\s]+-?\d{1,4}[,\s]+-?\d{1,8}(?=\s|$)|<a?:[a-z0-9_]{2,32}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}>|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|\*[^*\s][^*]*\*|`[^`]+`|\|\|[^|]+\|\||https?:\/\/[^\s<]+|@[a-zA-Z0-9_.-]{2,32})/
const TOKEN = new RegExp(`(${FX_TOKEN}|${BASE_TOKEN.source.slice(1)}`, 'g')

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
          <pre key={i} className="my-1 max-w-full overflow-x-auto rounded-lg border border-line bg-surface-2 p-2.5 font-mono text-[0.85em] leading-relaxed whitespace-pre-wrap">
            {part.text.replace(/^\n|\n$/g, '')}
          </pre>
        ) : (
          quoteBlocks(part.text, part.line).map((b, j) =>
            b.task ? (
              <TaskLine key={`${i}.${j}`} id={taskId} line={b.line} text={b.task.text} checked={b.task.checked}>
                <Inline text={b.task.text} self={self} onMention={onMention} known={known} />
              </TaskLine>
            ) : b.quote ? (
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

interface Block {
  quote: boolean
  text: string
  /** A "[ ] task" line (alone in its block) and its line index within the message. */
  task?: { text: string; checked: boolean }
  line: number
}

/** Splits text into plain runs, "> quote" blocks (consecutive quoted lines) and task lines. Block boundaries swallow their newline. */
function quoteBlocks(text: string, firstLine: number): Block[] {
  if (!text.includes('>') && !text.includes('[')) return [{ quote: false, text, line: firstLine }]
  const out: Block[] = []
  text.split('\n').forEach((line, n) => {
    const q = /^> (.*)$/.exec(line)
    const task = q ? null : taskOf(line)
    const prev = out[out.length - 1]
    if (task) out.push({ quote: false, text: line, task, line: firstLine + n })
    else if (prev && !prev.task && prev.quote === !!q) prev.text += `\n${q ? q[1] : line}`
    else out.push({ quote: !!q, text: q ? q[1] : line, line: firstLine + n })
  })
  return out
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
        // Links and mentions keep their own behaviour, a text selection is not a tick.
        if ((e.target as HTMLElement).closest('a, [role="button"]') || getSelection()?.toString()) return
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
  for (const m of text.matchAll(TOKEN)) {
    const t = m[0]
    const i = m.index ?? 0
    // "xyz 1 2 3" glued to a word (no lookbehind in the pattern, see search.ts) stays plain text.
    if ((t[0] === 'x' || t[0] === 'X') && !startsWord(text, i)) continue
    if (i > last) out.push(text.slice(last, i))
    const xyz = XYZ.exec(t)
    const fx = t.startsWith('{') ? parseFx(t) : null
    if (fx)
      out.push(
        <TextFxRun key={i} fx={fx.fx} text={fx.text}>
          <Inline text={fx.text} self={self} onMention={onMention} known={known} />
        </TextFxRun>,
      )
    else if (t.startsWith('<')) {
      const [, name, id] = t.slice(1, -1).split(':')
      out.push(<CustomEmojiImg key={i} id={id} name={name} />)
    } else if (xyz) out.push(<Coords key={i} x={Number(xyz[1])} y={Number(xyz[2])} z={Number(xyz[3])} />)
    else if (t.startsWith('**')) out.push(<strong key={i}>{t.slice(2, -2)}</strong>)
    else if (t.startsWith('__')) out.push(<u key={i}>{t.slice(2, -2)}</u>)
    else if (t.startsWith('~~')) out.push(<s key={i}>{t.slice(2, -2)}</s>)
    else if (t.startsWith('`'))
      out.push(
        <code key={i} className="rounded bg-surface-2 px-1 py-0.5 font-mono text-[0.88em]">
          {t.slice(1, -1)}
        </code>,
      )
    else if (t.startsWith('||')) out.push(<Spoiler key={i}>{t.slice(2, -2)}</Spoiler>)
    else if (t.startsWith('http') && parseMessageLink(t)) out.push(<MessageLink key={i} url={t} />)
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
function MessageLink({ url }: { url: string }) {
  const { channelId, messageId } = parseMessageLink(url)!
  const target = useStore(useShallow((s) => linkTarget(s, channelId)))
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
      title="Zur Nachricht springen"
      className="lm-msglink inline-flex items-center gap-1 rounded-md bg-accent-soft px-1.5 py-px align-baseline text-[0.92em] font-medium text-accent no-underline hover:underline"
    >
      <Icon size={13} className="shrink-0" />
      {target.name}
      <span className="text-faint">›</span>
      Nachricht
    </a>
  )
}

/** Hidden until clicked; another click hides it again. */
function Spoiler({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false)
  return (
    <span
      role="button"
      tabIndex={0}
      aria-expanded={shown}
      onClick={() => setShown((v) => !v)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        setShown((v) => !v)
      }}
      className={`lm-spoiler cursor-pointer rounded px-1 transition-colors ${shown ? 'bg-surface-2 text-fg' : 'bg-fg/80 text-transparent'}`}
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
