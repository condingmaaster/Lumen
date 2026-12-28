import { Apple, Car, Clock, Flag, Gamepad2, Heart, Lightbulb, PawPrint, Search, Smile, User, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { reactionKey, useEmojiIndex } from '../lib/customEmoji'
import { CATEGORIES, findEmoji, getRecent, pushRecent, searchEmojis, shortName } from '../lib/emoji'
import type { Emoji } from '../lib/emoji'
import type { CustomEmoji } from '../lib/protocol'
import { useStore } from '../lib/store'
import { EmojiImage } from './CustomEmoji'
import './stagger.css'

const ICONS: Record<string, LucideIcon> = {
  recent: Clock,
  smileys: Smile,
  people: User,
  nature: PawPrint,
  food: Apple,
  activities: Gamepad2,
  travel: Car,
  objects: Lightbulb,
  symbols: Heart,
  flags: Flag,
}

const COLS = 9

interface Props {
  /** A unicode emoji; a custom one as `:name:` (text, resolved when sending) or as the reaction key `c:<id>` (mode "reaction"). */
  onPick: (emoji: string) => void
  onClose?: () => void
  mode?: 'text' | 'reaction'
  /** Without its own frame and size, for use inside another panel. */
  bare?: boolean
  className?: string
}

export function EmojiPicker({ onPick, onClose, mode = 'text', bare, className = '' }: Props) {
  const spaces = useStore((s) => s.spaces)
  const { emojis: customAll } = useEmojiIndex()
  const [hoverCustom, setHoverCustom] = useState<CustomEmoji | null>(null)
  const [query, setQuery] = useState('')
  const [hover, setHover] = useState<Emoji | null>(null)
  const [activeCat, setActiveCat] = useState('recent')
  const [recent] = useState(() => getRecent())
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({})

  useEffect(() => {
    input.current?.focus({ preventScroll: true })
  }, [])

  const results = useMemo(() => (query.trim() ? searchEmojis(query, 200) : null), [query])
  const q = query.trim().toLowerCase().replace(/^:|:$/g, '')
  const customResults = useMemo(() => (q ? customAll.filter((e) => e.name.includes(q)) : null), [q, customAll])

  const sections = useMemo(() => {
    const recentEmojis = recent.map((c) => findEmoji(c)).filter((e): e is Emoji => !!e)
    return [{ id: 'recent', label: 'Zuletzt verwendet', emojis: recentEmojis }, ...CATEGORIES]
  }, [recent])
  const spaceSections = useMemo(
    () => spaces.filter((sp) => sp.emojis?.length).map((sp) => ({ id: `space:${sp.id}`, label: sp.name, emojis: sp.emojis ?? [] })),
    [spaces],
  )
  const navSections = [sections[0], ...spaceSections, ...sections.slice(1)]

  const pick = (e: Emoji, keepOpen: boolean) => {
    pushRecent(e.char)
    onPick(e.char)
    if (!keepOpen) onClose?.()
  }
  const hoverUnicode = (e: Emoji | null) => {
    setHoverCustom(null)
    setHover(e)
  }
  const pickCustom = (e: CustomEmoji, keepOpen: boolean) => {
    onPick(mode === 'reaction' ? reactionKey(e) : `:${e.name}:`)
    if (!keepOpen) onClose?.()
  }

  const jump = (id: string) => {
    setQuery('')
    setActiveCat(id)
    requestAnimationFrame(() => {
      const el = sectionRefs.current[id]
      if (el && scroller.current) scroller.current.scrollTop = el.offsetTop - 4
    })
  }

  const onScroll = () => {
    if (results || !scroller.current) return
    const top = scroller.current.scrollTop + 24
    let current = sections[0].id
    for (const s of navSections) {
      const el = sectionRefs.current[s.id]
      if (el && el.offsetTop <= top) current = s.id
    }
    if (current !== activeCat) setActiveCat(current)
  }

  const preview = hoverCustom ? null : (hover ?? (results?.[0] || null))

  return (
    <div
      className={
        bare
          ? `flex min-h-0 flex-1 flex-col overflow-hidden ${className}`
          : `glass flex h-[440px] w-[384px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-card border border-line bg-elevated shadow-2xl ${className}`
      }
    >
      <div className="flex items-center gap-2 border-b border-line p-2.5">
        <div className="flex flex-1 items-center gap-2 rounded-lg bg-surface-2 px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-accent/50">
          <Search size={15} className="shrink-0 text-faint" />
          <input
            ref={input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results?.[0]) {
                e.preventDefault()
                pick(results[0], e.shiftKey)
              }
            }}
            placeholder="Emoji suchen (z. B. herz, lachen, fire)"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
          />
          {query && (
            <button onClick={() => setQuery('')} className="text-faint hover:text-fg" title="Suche leeren">
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <nav className="flex w-11 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-line py-2">
          {navSections.map((s) => {
            const Icon = ICONS[s.id] ?? Smile
            const active = !results && activeCat === s.id
            const custom = s.id.startsWith('space:')
            return (
              <button
                key={s.id}
                title={s.label}
                onClick={() => jump(s.id)}
                className={`grid h-8 w-8 place-items-center rounded-lg transition-colors ${
                  active ? 'bg-accent-soft text-accent' : 'text-faint hover:bg-surface-2 hover:text-fg'
                }`}
              >
                {custom ? <span className="text-sm font-bold">{s.label.slice(0, 1).toUpperCase()}</span> : <Icon size={17} />}
              </button>
            )
          })}
        </nav>

        <div ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {results ? (
            results.length || customResults?.length ? (
              <>
                {!!customResults?.length && <CustomSection label="Eigene Emojis" emojis={customResults} onPick={pickCustom} onHover={setHoverCustom} />}
                {!!results.length && <Section label={`Suchergebnisse – ${results.length}`} emojis={results} onPick={pick} onHover={hoverUnicode} />}
              </>
            ) : (
              <div className="grid h-full place-items-center text-center text-sm text-muted">
                <div>
                  <div className="mb-2 text-4xl">🔍</div>
                  Kein Emoji für „{query}“ gefunden.
                </div>
              </div>
            )
          ) : (
            <>
              <div ref={(el) => void (sectionRefs.current.recent = el)}>
                <Section label={sections[0].label} emojis={sections[0].emojis} onPick={pick} onHover={hoverUnicode} />
              </div>
              {spaceSections.map((s) => (
                <div key={s.id} ref={(el) => void (sectionRefs.current[s.id] = el)}>
                  <CustomSection label={s.label} emojis={s.emojis} onPick={pickCustom} onHover={setHoverCustom} />
                </div>
              ))}
              {sections.slice(1).map((s) => (
                <div key={s.id} ref={(el) => void (sectionRefs.current[s.id] = el)}>
                  <Section label={s.label} emojis={s.emojis} onPick={pick} onHover={hoverUnicode} lazy={s.id !== 'smileys'} />
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      <div className="flex h-12 shrink-0 items-center gap-3 border-t border-line bg-surface px-3">
        {hoverCustom ? (
          <>
            <EmojiImage emoji={hoverCustom} big />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-semibold">:{hoverCustom.name}:</div>
              <div className="truncate text-xs text-muted">{spaces.find((sp) => sp.id === hoverCustom.space_id)?.name}</div>
            </div>
          </>
        ) : preview ? (
          <>
            <span className="text-[28px] leading-none">{preview.char}</span>
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-semibold">:{shortName(preview)}:</div>
              <div className="truncate text-xs text-muted">{preview.name}</div>
            </div>
          </>
        ) : (
          <span className="text-xs text-faint">Shift + Klick wählt mehrere Emojis aus</span>
        )}
      </div>
    </div>
  )
}

const CustomSection = memo(function CustomSection({
  label,
  emojis,
  onPick,
  onHover,
}: {
  label: string
  emojis: CustomEmoji[]
  onPick: (e: CustomEmoji, keepOpen: boolean) => void
  onHover: (e: CustomEmoji | null) => void
}) {
  return (
    <section>
      <h4 className="sticky top-0 z-10 -mx-2 bg-elevated px-3 pt-2.5 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-faint">{label}</h4>
      <div className="grid gap-0.5" style={{ gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))` }}>
        {emojis.map((e) => (
          <button
            key={e.id}
            onClick={(ev) => onPick(e, ev.shiftKey)}
            onMouseEnter={() => onHover(e)}
            onMouseLeave={() => onHover(null)}
            className="grid aspect-square place-items-center rounded-lg p-1 transition-transform hover:scale-110 hover:bg-surface-2"
            title={`:${e.name}:`}
          >
            <EmojiImage emoji={e} big className="!h-full !w-full" />
          </button>
        ))}
      </div>
    </section>
  )
})

const Section = memo(function Section({
  label,
  emojis,
  onPick,
  onHover,
  lazy,
}: {
  label: string
  emojis: Emoji[]
  onPick: (e: Emoji, keepOpen: boolean) => void
  onHover: (e: Emoji | null) => void
  lazy?: boolean
}) {
  const rows = Math.ceil(emojis.length / COLS)
  return (
    <section>
      <h4 className="sticky top-0 z-10 -mx-2 bg-elevated px-3 pt-2.5 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-faint">{label}</h4>
      <div
        className="grid gap-0.5"
        style={{
          gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))`,
          // Skip layout/paint of off-screen categories.
          ...(lazy ? { contentVisibility: 'auto', containIntrinsicSize: `auto ${rows * 38}px` } : {}),
        }}
      >
        {emojis.map((e, i) => (
          <button
            key={e.char}
            onClick={(ev) => onPick(e, ev.shiftKey)}
            onMouseEnter={() => onHover(e)}
            // The rows on screen at opening unfold diagonally; later ones just appear.
            style={!lazy && i < COLS * 6 ? ({ '--lm-d': Math.floor(i / COLS) + (i % COLS) } as React.CSSProperties) : undefined}
            className={`${!lazy && i < COLS * 6 ? 'lm-emoji-in ' : ''}grid aspect-square place-items-center rounded-lg text-[26px] leading-none transition-transform hover:scale-110 hover:bg-surface-2`}
            title={`:${shortName(e)}:`}
          >
            {e.char}
          </button>
        ))}
      </div>
    </section>
  )
})
