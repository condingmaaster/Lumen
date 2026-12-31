import { Apple, Car, Clock, Flag, Gamepad2, Heart, Lightbulb, PawPrint, Search, Smile, Star, User, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { EASE, motionOk, play, springFrames } from '../lib/anim'
import { reactionKey, useEmojiIndex } from '../lib/customEmoji'
import { CATEGORIES, FAV_MAX, TONES, dropFavorites, findEmoji, fold, getFavorites, getRecent, getTone, pushRecent, searchEmojis, setTone, shortName, subscribeFavorites, subscribeTone, toggleFavorite, withTone } from '../lib/emoji'
import type { Emoji } from '../lib/emoji'
import type { CustomEmoji } from '../lib/protocol'
import { useStore } from '../lib/store'
import { EmojiImage } from './CustomEmoji'
import './stagger.css'

const ICONS: Record<string, LucideIcon> = {
  favorites: Star,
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

/** A picked emoji hops out of the grid and flies into the message field (text mode only). */
function fly(from: Element | undefined | null) {
  if (!from || !motionOk()) return
  const field = [...document.querySelectorAll('textarea')].find((t) => t.getClientRects().length && !t.closest('[role="dialog"]'))
  if (!field) return
  const r = from.getBoundingClientRect()
  const t = field.getBoundingClientRect()
  const g = document.createElement('div')
  g.className = 'lm-ghost'
  g.setAttribute('aria-hidden', 'true')
  g.style.cssText = `position:fixed;z-index:130;pointer-events:none;display:grid;place-items:center;line-height:1;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;font-size:${getComputedStyle(from).fontSize}`
  g.innerHTML = from.innerHTML
  document.body.appendChild(g)
  const dx = t.left + Math.min(40, t.width / 2) - (r.left + r.width / 2)
  const dy = t.top + t.height / 2 - (r.top + r.height / 2)
  const done = () => g.remove()
  const a = play(
    g,
    [
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 46}px) scale(1.35)`, opacity: 1, offset: 0.42 },
      { transform: `translate(${dx}px, ${dy}px) scale(.55)`, opacity: 0.1 },
    ],
    { duration: 520, easing: EASE.out },
  )
  if (!a) return done()
  a.addEventListener('finish', done)
  a.addEventListener('cancel', done)
  setTimeout(done, 1200)
}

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
  const { emojis: customAll, emojiByName } = useEmojiIndex()
  // Every server's custom emoji are loaded (a server without its list yet would make its favourites look gone).
  const spacesReady = spaces.length > 0 && spaces.every((sp) => Array.isArray(sp.emojis))
  const [hoverCustom, setHoverCustom] = useState<CustomEmoji | null>(null)
  const [query, setQuery] = useState('')
  const [hover, setHover] = useState<Emoji | null>(null)
  // A tile that vanished under the mouse (search typed) never fires mouseleave: its preview goes with it.
  useEffect(() => setHoverCustom(null), [query])
  const [pickedCat, setPickedCat] = useState('')
  const [recent] = useState(() => getRecent())
  const tone = useSyncExternalStore(subscribeTone, getTone)
  const favKeys = useSyncExternalStore(subscribeFavorites, getFavorites)
  // Right click (a long press on touch, where the browser turns it into one) adds or removes a favourite; the footer says which it became.
  const [favNote, setFavNote] = useState<string | null>(null)
  const favTimer = useRef(0)
  useEffect(() => () => clearTimeout(favTimer.current), [])
  const flipFavorite = (key: string, name: string) => {
    const before = favKeys.includes(key)
    // Ones that cannot show any more (a server left, an emoji deleted) would fill the list unseen: they go first.
    // Custom ones only once every server's emoji are known (right after connecting some may still be missing).
    if (!before && favKeys.length >= FAV_MAX) dropFavorites(favKeys.filter((k) => (!k.startsWith('c:') || spacesReady) && !favorites.some((f) => ('char' in f ? f.char : reactionKey(f)) === k)))
    const on = toggleFavorite(key)
    setFavNote(on ? `${name} ist jetzt ein Favorit.` : before ? `${name} ist kein Favorit mehr.` : 'Mehr Favoriten gehen nicht – entferne erst einen.')
    clearTimeout(favTimer.current)
    favTimer.current = window.setTimeout(() => setFavNote(null), 2500)
  }
  const onMenu = (e: Emoji) => flipFavorite(e.char, `:${shortName(e)}:`)
  const onMenuCustom = (e: CustomEmoji) => flipFavorite(reactionKey(e), `:${e.name}:`)
  const [toneOpen, setToneOpen] = useState(false)
  const chooseTone = (t: number) => {
    setTone(t)
    setToneOpen(false)
    input.current?.focus({ preventScroll: true })
  }
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({})

  useEffect(() => {
    input.current?.focus({ preventScroll: true })
  }, [])

  const results = useMemo(() => (query.trim() ? searchEmojis(query, 200) : null), [query])
  const q = fold(query.trim()).replace(/^:|:$/g, '')
  const customResults = useMemo(() => (q ? customAll.filter((e) => e.name.includes(q)) : null), [q, customAll])

  const sections = useMemo(() => {
    const recentEmojis = recent.map((c) => findEmoji(c)).filter((e): e is Emoji => !!e)
    return [{ id: 'recent', label: 'Häufig verwendet', emojis: recentEmojis }, ...CATEGORIES]
  }, [recent])
  const spaceSections = useMemo(
    () => spaces.filter((sp) => sp.emojis?.length).map((sp) => ({ id: `space:${sp.id}`, label: sp.name, emojis: sp.emojis ?? [] })),
    [spaces],
  )
  // Favourites as tiles of both kinds, in the order they were added; a custom one from a server I left drops out.
  const favorites = useMemo(
    () =>
      favKeys
        .map((k) => (k.startsWith('c:') ? customAll.find((c) => reactionKey(c) === k) : findEmoji(k)))
        .filter((x): x is Emoji | CustomEmoji => !!x),
    [favKeys, customAll],
  )
  const favSection = favorites.length ? [{ id: 'favorites', label: 'Favoriten' }] : []
  const navSections = [...favSection, sections[0], ...spaceSections, ...sections.slice(1)]
  // Until a scroll says otherwise, and when its section went away (the last favourite removed): the top one.
  const activeCat = navSections.some((s) => s.id === pickedCat) ? pickedCat : navSections[0].id

  const pick = (e: Emoji, keepOpen: boolean, el?: Element) => {
    // A reaction counts once: the message's own react() remembers it.
    if (mode !== 'reaction') pushRecent(e.char)
    if (mode === 'text') fly(el)
    onPick(withTone(e.char, tone))
    if (!keepOpen) onClose?.()
  }
  const hoverUnicode = (e: Emoji | null) => {
    setHoverCustom(null)
    setHover(e)
  }
  const pickCustom = (e: CustomEmoji, keepOpen: boolean, el?: Element) => {
    if (mode === 'text') fly(el)
    // `:name:` resolves to the first server's emoji of that name: another server's one goes in as its token.
    const text = emojiByName.get(e.name)?.id === e.id ? `:${e.name}:` : `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`
    onPick(mode === 'reaction' ? reactionKey(e) : text)
    if (!keepOpen) onClose?.()
  }

  // Arrow keys through the tiles: a row is COLS wide, and the step crosses into the section above or below.
  const walkGrid = (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
    const tile = e.target as HTMLElement
    const grid = tile.parentElement
    if (tile.tagName !== 'BUTTON' || !grid?.hasAttribute('data-emoji-grid') || !scroller.current) return
    const grids = [...scroller.current.querySelectorAll<HTMLElement>('[data-emoji-grid]')].filter((g) => g.children.length)
    const g = grids.indexOf(grid)
    const tiles = [...grid.children] as HTMLElement[]
    const i = tiles.indexOf(tile)
    const col = i % COLS
    const at = (el: HTMLElement | undefined, n: number) => (el ? (el.children[Math.min(n, el.children.length - 1)] as HTMLElement) : undefined)
    let next: HTMLElement | undefined
    if (e.key === 'ArrowRight') next = tiles[i + 1] ?? at(grids[g + 1], 0)
    else if (e.key === 'ArrowLeft') next = tiles[i - 1] ?? at(grids[g - 1], Infinity)
    else if (e.key === 'ArrowDown') {
      const lastRow = Math.floor((tiles.length - 1) / COLS)
      next = Math.floor(i / COLS) < lastRow ? tiles[Math.min(i + COLS, tiles.length - 1)] : at(grids[g + 1], col)
    } else if (i >= COLS) next = tiles[i - COLS]
    else if (grids[g - 1]) {
      const above = grids[g - 1]
      next = at(above, Math.floor((above.children.length - 1) / COLS) * COLS + col)
    } else {
      // Up out of the first row: back to the search.
      e.preventDefault()
      input.current?.focus()
      return
    }
    if (!next) return
    e.preventDefault()
    next.focus()
    next.scrollIntoView({ block: 'nearest' })
  }

  // Category jumps scroll softly; the target is re-read every frame, since lazy sections change size on the way.
  const tween = useRef(0)
  const gliding = useRef(false)
  const glideTo = (target: () => number) => {
    const sc = scroller.current
    if (!sc) return
    cancelAnimationFrame(tween.current)
    if (!motionOk()) {
      sc.scrollTop = target()
      return
    }
    const from = sc.scrollTop
    const t0 = performance.now()
    gliding.current = true
    const stop = () => {
      gliding.current = false
      cancelAnimationFrame(tween.current)
      sc.removeEventListener('wheel', stop)
      sc.removeEventListener('touchstart', stop)
    }
    sc.addEventListener('wheel', stop, { passive: true })
    sc.addEventListener('touchstart', stop, { passive: true })
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / 440)
      sc.scrollTop = from + (target() - from) * (1 - Math.pow(1 - p, 4))
      if (p < 1) tween.current = requestAnimationFrame(step)
      else stop()
    }
    tween.current = requestAnimationFrame(step)
  }
  useEffect(() => () => cancelAnimationFrame(tween.current), [])

  const jump = (id: string) => {
    setQuery('')
    setPickedCat(id)
    requestAnimationFrame(() => {
      if (sectionRefs.current[id]) glideTo(() => (sectionRefs.current[id]?.offsetTop ?? 4) - 4)
    })
  }

  // The category marker is one element that glides to the active button.
  const nav = useRef<HTMLElement>(null)
  const marker = useRef<HTMLSpanElement>(null)
  const markerAt = useRef<number | null>(null)
  const onScroll = () => {
    if (results || gliding.current || !scroller.current) return
    const top = scroller.current.scrollTop + 24
    let current = navSections[0].id
    for (const s of navSections) {
      const el = sectionRefs.current[s.id]
      if (el && el.offsetTop <= top) current = s.id
    }
    if (current !== activeCat) setPickedCat(current)
  }

  const showMarker = !results
  useLayoutEffect(() => {
    const m = marker.current
    const btn = nav.current?.querySelector<HTMLElement>(`[data-cat="${activeCat}"]`)
    if (!m) return
    if (!showMarker || !btn) {
      m.style.opacity = '0'
      markerAt.current = null
      return
    }
    const y = btn.offsetTop
    const prev = markerAt.current
    markerAt.current = y
    m.style.opacity = '1'
    m.style.transform = `translateY(${y}px)`
    if (prev !== null && prev !== y) {
      const { frames, duration } = springFrames((t) => ({ transform: `translateY(${prev + (y - prev) * t}px)` }), { stiffness: 480, damping: 28 })
      play(m, frames, { duration, easing: 'linear', key: 'marker' })
    }
  }, [activeCat, showMarker, spaceSections.length, navSections.length])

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
              // Enter takes the first tile shown: the server's own emojis come before the standard ones.
              // Down into the grid, like Discord: arrows walk it, Enter picks the focused one.
              if (e.key === 'ArrowDown' && !e.altKey && !e.ctrlKey && !e.metaKey) {
                // The first tile in view, so a list scrolled down to some category stays there.
                const box = scroller.current
                const tiles = box ? [...box.querySelectorAll<HTMLElement>('[data-emoji-grid] > button')] : []
                const top = box?.getBoundingClientRect().top ?? 0
                const first = tiles.find((t) => t.getBoundingClientRect().top >= top + 30) ?? tiles[0]
                if (first) {
                  e.preventDefault()
                  first.focus()
                }
                return
              }
              if (e.key !== 'Enter') return
              if (customResults?.[0]) {
                e.preventDefault()
                pickCustom(customResults[0], e.shiftKey)
              } else if (results?.[0]) {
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
        <ToneChooser tone={tone} open={toneOpen} onOpen={setToneOpen} onChoose={chooseTone} />
      </div>

      <div className="flex min-h-0 flex-1">
        <nav ref={nav} className="relative flex w-11 shrink-0 flex-col items-center gap-0.5 overflow-y-auto border-r border-line py-2">
          <span ref={marker} aria-hidden className="pointer-events-none absolute top-0 left-1.5 h-8 w-8 rounded-lg bg-accent-soft opacity-0" />
          {navSections.map((s) => {
            const Icon = ICONS[s.id] ?? Smile
            const active = !results && activeCat === s.id
            const custom = s.id.startsWith('space:')
            return (
              <button
                key={s.id}
                data-cat={s.id}
                title={s.label}
                onClick={() => jump(s.id)}
                className={`relative grid h-8 w-8 place-items-center rounded-lg transition-colors ${
                  active ? 'text-accent' : 'text-faint hover:bg-surface-2 hover:text-fg'
                }`}
              >
                {custom ? <span className="text-sm font-bold">{s.label.slice(0, 1).toUpperCase()}</span> : <Icon size={17} />}
              </button>
            )
          })}
        </nav>

        <div ref={scroller} onScroll={onScroll} onKeyDown={walkGrid} className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {results ? (
            results.length || customResults?.length ? (
              <>
                {!!customResults?.length && <CustomSection label="Eigene Emojis" emojis={customResults} onPick={pickCustom} onHover={setHoverCustom} onMenu={onMenuCustom} />}
                {!!results.length && <Section label={`Suchergebnisse – ${results.length}`} emojis={results} onPick={pick} onHover={hoverUnicode} onMenu={onMenu} tone={tone} />}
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
              {!!favorites.length && (
                <div ref={(el) => void (sectionRefs.current.favorites = el)}>
                  <FavoriteSection
                    items={favorites}
                    tone={tone}
                    onPick={pick}
                    onPickCustom={pickCustom}
                    onHover={hoverUnicode}
                    onHoverCustom={setHoverCustom}
                    onMenu={onMenu}
                    onMenuCustom={onMenuCustom}
                  />
                </div>
              )}
              <div ref={(el) => void (sectionRefs.current.recent = el)}>
                <Section label={sections[0].label} emojis={sections[0].emojis} onPick={pick} onHover={hoverUnicode} onMenu={onMenu} tone={tone} />
              </div>
              {spaceSections.map((s) => (
                <div key={s.id} ref={(el) => void (sectionRefs.current[s.id] = el)}>
                  <CustomSection label={s.label} emojis={s.emojis} onPick={pickCustom} onHover={setHoverCustom} onMenu={onMenuCustom} />
                </div>
              ))}
              {sections.slice(1).map((s) => (
                <div key={s.id} ref={(el) => void (sectionRefs.current[s.id] = el)}>
                  <Section label={s.label} emojis={s.emojis} onPick={pick} onHover={hoverUnicode} onMenu={onMenu} tone={tone} lazy={s.id !== 'smileys'} />
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      <div className="flex h-12 shrink-0 items-center gap-3 border-t border-line bg-surface px-3">
        {favNote ? (
          <span role="status" className="flex items-center gap-2 text-sm text-fg">
            <Star size={15} className="shrink-0 text-accent" /> {favNote}
          </span>
        ) : hoverCustom ? (
          <>
            <EmojiImage emoji={hoverCustom} big />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-semibold">:{hoverCustom.name}:</div>
              <div className="truncate text-xs text-muted">{spaces.find((sp) => sp.id === hoverCustom.space_id)?.name}</div>
            </div>
          </>
        ) : preview ? (
          <>
            <span className="text-[28px] leading-none">{withTone(preview.char, tone)}</span>
            <div className="min-w-0 leading-tight">
              <div className="truncate text-sm font-semibold">:{shortName(preview)}:</div>
              <div className="truncate text-xs text-muted">{preview.name}</div>
            </div>
          </>
        ) : (
          <span className="text-xs text-faint">Shift + Klick wählt mehrere aus · Rechtsklick: Favorit</span>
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
  onMenu,
}: {
  label: string
  emojis: CustomEmoji[]
  onPick: (e: CustomEmoji, keepOpen: boolean, el?: Element) => void
  onHover: (e: CustomEmoji | null) => void
  onMenu: (e: CustomEmoji) => void
}) {
  return (
    <section>
      <h4 className="sticky top-0 z-10 -mx-2 bg-elevated px-3 pt-2.5 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-faint">{label}</h4>
      <div data-emoji-grid className="grid gap-0.5 [&>button]:scroll-mt-9" style={{ gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))` }}>
        {emojis.map((e) => (
          <button
            key={e.id}
            onClick={(ev) => onPick(e, ev.shiftKey, ev.currentTarget)}
            onContextMenu={(ev) => (ev.preventDefault(), onMenu(e))}
            onMouseEnter={() => onHover(e)}
            onFocus={() => onHover(e)}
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
  onMenu,
  lazy,
  tone,
}: {
  label: string
  emojis: Emoji[]
  onPick: (e: Emoji, keepOpen: boolean, el?: Element) => void
  onHover: (e: Emoji | null) => void
  onMenu: (e: Emoji) => void
  lazy?: boolean
  tone: number
}) {
  const rows = Math.ceil(emojis.length / COLS)
  return (
    <section>
      <h4 className="sticky top-0 z-10 -mx-2 bg-elevated px-3 pt-2.5 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-faint">{label}</h4>
      <div
        data-emoji-grid
        className="grid gap-0.5 [&>button]:scroll-mt-9"
        style={{
          gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))`,
          // Skip layout/paint of off-screen categories.
          ...(lazy ? { contentVisibility: 'auto', containIntrinsicSize: `auto ${rows * 38}px` } : {}),
        }}
      >
        {emojis.map((e, i) => (
          <button
            key={e.char}
            onClick={(ev) => onPick(e, ev.shiftKey, ev.currentTarget)}
            onContextMenu={(ev) => (ev.preventDefault(), onMenu(e))}
            onMouseEnter={() => onHover(e)}
            onFocus={() => onHover(e)}
            // The rows on screen at opening unfold diagonally; later ones just appear.
            style={!lazy && i < COLS * 6 ? ({ '--lm-d': Math.floor(i / COLS) + (i % COLS) } as React.CSSProperties) : undefined}
            className={`${!lazy && i < COLS * 6 ? 'lm-emoji-in ' : ''}grid aspect-square place-items-center rounded-lg text-[26px] leading-none transition-transform hover:scale-110 hover:bg-surface-2`}
            title={`:${shortName(e)}:`}
          >
            {withTone(e.char, tone)}
          </button>
        ))}
      </div>
    </section>
  )
})


/** Favourites on top: unicode and custom emoji mixed, as added. */
function FavoriteSection({
  items,
  tone,
  onPick,
  onPickCustom,
  onHover,
  onHoverCustom,
  onMenu,
  onMenuCustom,
}: {
  items: (Emoji | CustomEmoji)[]
  tone: number
  onPick: (e: Emoji, keepOpen: boolean, el?: Element) => void
  onPickCustom: (e: CustomEmoji, keepOpen: boolean, el?: Element) => void
  onHover: (e: Emoji | null) => void
  onHoverCustom: (e: CustomEmoji | null) => void
  onMenu: (e: Emoji) => void
  onMenuCustom: (e: CustomEmoji) => void
}) {
  return (
    <section>
      <h4 className="sticky top-0 z-10 -mx-2 bg-elevated px-3 pt-2.5 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-faint">Favoriten</h4>
      <div data-emoji-grid className="grid gap-0.5 [&>button]:scroll-mt-9" style={{ gridTemplateColumns: `repeat(${COLS}, minmax(0, 1fr))` }}>
        {items.map((e) =>
          'char' in e ? (
            <button
              key={e.char}
              onClick={(ev) => onPick(e, ev.shiftKey, ev.currentTarget)}
              onContextMenu={(ev) => (ev.preventDefault(), onMenu(e))}
              onMouseEnter={() => onHover(e)}
            onFocus={() => onHover(e)}
              className="grid aspect-square place-items-center rounded-lg text-[26px] leading-none transition-transform hover:scale-110 hover:bg-surface-2"
              title={`:${shortName(e)}: · Rechtsklick entfernt`}
            >
              {withTone(e.char, tone)}
            </button>
          ) : (
            <button
              key={e.id}
              onClick={(ev) => onPickCustom(e, ev.shiftKey, ev.currentTarget)}
              onContextMenu={(ev) => (ev.preventDefault(), onMenuCustom(e))}
              onMouseEnter={() => onHoverCustom(e)}
              onFocus={() => onHoverCustom(e)}
              onMouseLeave={() => onHoverCustom(null)}
              className="grid aspect-square place-items-center rounded-lg p-1 transition-transform hover:scale-110 hover:bg-surface-2"
              title={`:${e.name}: · Rechtsklick entfernt`}
            >
              <EmojiImage emoji={e} big className="!h-full !w-full" />
            </button>
          ),
        )}
      </div>
    </section>
  )
}

// The hand in the header shows the skin tone; open, the six tones fan out beside it, as in Discord.
function ToneChooser({ tone, open, onOpen, onChoose }: { tone: number; open: boolean; onOpen: (open: boolean) => void; onChoose: (t: number) => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onOpen(false)
    }
    document.addEventListener('pointerdown', away, true)
    return () => document.removeEventListener('pointerdown', away, true)
  }, [open, onOpen])
  const hand = (t: number) => `\u{1F44F}${TONES[t]}`
  // Closed by keyboard (Escape, a pick): the focus goes back to the hand, not lost to the page.
  const toggle = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  useLayoutEffect(() => {
    if (open || !refocus.current) return
    refocus.current = false
    toggle.current?.focus({ preventScroll: true })
  }, [open])
  if (!open)
    return (
      <button
        ref={toggle}
        onClick={() => onOpen(true)}
        title="Hautfarbe wählen"
        aria-label="Hautfarbe wählen"
        aria-expanded={false}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[20px] leading-none transition-transform hover:scale-110 hover:bg-surface-2"
      >
        {hand(tone)}
      </button>
    )
  return (
    <div
      ref={box}
      role="radiogroup"
      aria-label="Hautfarbe"
      data-own-escape
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          refocus.current = true
          onOpen(false)
          return
        }
        // One tab stop, arrows move between the tones (radio group).
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')]
        const i = radios.indexOf(document.activeElement as HTMLElement)
        radios[(i + step + radios.length) % radios.length]?.focus()
      }}
      className="flex shrink-0 items-center gap-0.5 rounded-lg bg-surface-2 p-0.5"
    >
      {TONES.map((_, t) => (
        <button
          key={t}
          role="radio"
          aria-checked={t === tone}
          aria-label={t ? `Hautfarbe ${t}` : 'Standard (gelb)'}
          title={t ? `Hautfarbe ${t}` : 'Standard'}
          autoFocus={t === tone}
          tabIndex={t === tone ? 0 : -1}
          onClick={() => onChoose(t)}
          className={`grid h-7 w-7 place-items-center rounded-md text-[18px] leading-none transition-transform hover:scale-110 ${t === tone ? 'bg-accent-soft' : 'hover:bg-elevated'}`}
        >
          {hand(t)}
        </button>
      ))}
    </div>
  )
}
