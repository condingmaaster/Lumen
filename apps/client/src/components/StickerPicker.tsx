import { PictureInPicture2, Search, Smile, Sticker as StickerIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useEmojiIndex } from '../lib/customEmoji'
import { fold } from '../lib/emoji'
import { firstTileInView, walkTiles } from '../lib/gridNav'
import { mediaUrl } from '../lib/connection'
import type { Sticker } from '../lib/protocol'
import { useStore } from '../lib/store'
import { EmojiPicker } from './EmojiPicker'
import { EMOJI_PANEL, popChat } from '../lib/dock'
import { isMobile } from '../lib/mobile'
import { insertIntoComposer } from './UserMenu'
import { dockable } from './dockParts'
import { StillImage } from './CustomEmoji'
import { useReading } from '../lib/reading'
import { getStickerLists, subscribeStickerLists, toggleStickerFavorite } from '../lib/stickerLists'
import { toast } from '../lib/toast'
import { Floating, useAnchor, useMenuNav } from './Overlay'

/** Emoji and sticker tabs in one panel (composer). */
export function ExpressionPicker({ onPickEmoji, onPickSticker, onClose, initialTab = 'emoji' }: { onPickEmoji: (e: string) => void; onPickSticker: (s: Sticker) => void; onClose: () => void; initialTab?: 'emoji' | 'sticker' }) {
  const [tab, setTab] = useState<'emoji' | 'sticker'>(initialTab)
  const tabClass = (on: boolean) =>
    `flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-sm font-medium transition-colors ${on ? 'bg-accent-soft text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg'}`
  return (
    <div
      onKeyDown={(e) => {
        // Ctrl+E / Ctrl+S switch tabs here too (the search field has the cursor once it is open).
        const k = e.key.toLowerCase()
        if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || (k !== 'e' && k !== 's')) return
        e.preventDefault()
        setTab(k === 'e' ? 'emoji' : 'sticker')
        // The emoji search field goes away with its tab: the picker keeps the keys instead.
        if (k === 's') e.currentTarget.focus({ preventScroll: true })
      }}
      tabIndex={-1}
      className="outline-none glass flex h-[440px] w-[384px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-card border border-line bg-elevated shadow-2xl"
    >
      <div className="flex gap-1 border-b border-line p-1.5">
        <button onClick={() => setTab('emoji')} className={tabClass(tab === 'emoji')}>
          <Smile size={16} /> Emojis
        </button>
        <button onClick={() => setTab('sticker')} className={tabClass(tab === 'sticker')}>
          <StickerIcon size={16} /> Sticker
        </button>
        {!isMobile() && (
          <button
            {...dockable(EMOJI_PANEL, { after: onClose })}
            onClick={() => (onClose(), popChat(EMOJI_PANEL))}
            title="Emojis als Fenster anheften (bleibt offen, ein Klick fügt ins Eingabefeld ein)"
            aria-label="Emojis als Fenster anheften"
            className="grid w-9 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <PictureInPicture2 size={16} />
          </button>
        )}
      </div>
      {tab === 'emoji' ? (
        <EmojiPicker bare onPick={onPickEmoji} onClose={onClose} />
      ) : (
        <StickerPanel
          onPick={(s) => {
            onPickSticker(s)
            onClose()
          }}
        />
      )}
    </div>
  )
}

/** "emoji:pinned": the emoji picker as a window that stays open; a click inserts into the composer used last. */
export function EmojiWindow() {
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-elevated">
      <EmojiPicker bare onPick={insertIntoComposer} />
    </div>
  )
}

function StickerPanel({ onPick }: { onPick: (s: Sticker) => void }) {
  const spaces = useStore((s) => s.spaces)
  const { stickers, stickerById } = useEmojiIndex()
  const lists = useSyncExternalStore(subscribeStickerLists, getStickerLists)
  const [query, setQuery] = useState('')
  const q = fold(query.trim())
  const box = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const groups = useMemo(() => {
    const match = (s: Sticker) => !q || fold(s.name).includes(q) || (s.emoji ?? '').includes(q)
    const own = (key: string, name: string, ids: string[]) => ({
      key,
      name,
      list: ids.map((id) => stickerById.get(id)).filter((s): s is Sticker => !!s && match(s)),
    })
    // While searching, the hits show once, under their server: no repeats from the own lists.
    const mine = q ? [] : [own('fav', 'Favoriten', lists.fav), own('recent', 'Zuletzt verwendet', lists.recent)]
    return [...mine, ...spaces.map((sp) => ({ key: sp.id, name: sp.name, list: (sp.stickers ?? []).filter(match) }))].filter((g) => g.list.length)
  }, [spaces, q, lists, stickerById])
  // A right click says for a moment what it did, in place of the search hint.
  const [note, setNote] = useState<string | null>(null)
  const noteTimer = useRef(0)
  useEffect(() => () => clearTimeout(noteTimer.current), [])
  const flip = (s: Sticker) => {
    const was = lists.fav.includes(s.id)
    const on = toggleStickerFavorite(s.id, (id) => stickerById.has(id))
    setNote(on ? `„${s.name}“ ist jetzt ein Favorit.` : was ? `„${s.name}“ ist kein Favorit mehr.` : 'Mehr Favoriten gehen nicht – entferne erst einen.')
    clearTimeout(noteTimer.current)
    noteTimer.current = window.setTimeout(() => setNote(null), 2500)
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="p-2.5">
        <div className="flex items-center gap-2 rounded-lg bg-surface-2 px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-accent/50">
          <Search size={15} className="shrink-0 text-faint" />
          <input
            ref={search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends the first hit; Down goes into the tiles (arrows walk them, Enter picks).
              if (e.key === 'Enter' && q && !e.nativeEvent.isComposing && groups[0]?.list[0]) {
                e.preventDefault()
                onPick(groups[0].list[0])
              } else if (e.key === 'ArrowDown' && !e.altKey && !e.ctrlKey && !e.metaKey) {
                const first = firstTileInView(box.current)
                if (first) {
                  e.preventDefault()
                  first.focus()
                }
              }
            }}
            placeholder="Sticker suchen"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint"
          />
        </div>
      </div>
      <div ref={box} onKeyDown={(e) => walkTiles(e, box.current, 3, () => search.current?.focus())} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {groups.length === 0 && (
          <div className="grid h-full place-items-center px-6 text-center text-sm text-muted">
            {stickers.length ? 'Kein Sticker gefunden.' : 'Noch keine Sticker. Der Space-Besitzer kann sie in den Einstellungen hochladen.'}
          </div>
        )}
        {groups.map((g) => (
          <section key={g.key}>
            <h4 className="sticky top-0 z-10 -mx-2 bg-elevated px-3 pt-1.5 pb-1.5 text-[11px] font-bold uppercase tracking-wider text-faint">{g.name}</h4>
            <div data-tile-grid className="grid grid-cols-3 gap-1.5 [&>button]:scroll-mt-9">
              {g.list.map((s) => (
                <button
                  key={s.id}
                  onClick={() => onPick(s)}
                  onContextMenu={(e) => (e.preventDefault(), flip(s))}
                  title={`${s.name}${lists.fav.includes(s.id) ? ' · Favorit' : ''} · Rechtsklick: Favorit`}
                  className="grid aspect-square place-items-center rounded-lg p-1.5 transition-transform hover:scale-105 hover:bg-surface-2">
                  <img src={mediaUrl(s.url) ?? ''} alt={s.name} loading="lazy" draggable={false} className="max-h-full max-w-full object-contain" />
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
      {!!stickers.length && (
        <div role="status" className="border-t border-line px-3 py-1.5 text-xs text-faint">
          {note ?? 'Rechtsklick auf einen Sticker: als Favorit merken'}
        </div>
      )}
    </div>
  )
}

/** A sticker inside a message. */
export function StickerView({ id }: { id: string }) {
  const { stickerById } = useEmojiIndex()
  const sticker = stickerById.get(id)
  const play = useReading((s) => s.animEmoji)
  // A click shows its name and server, as in Discord, with "Zu Favoriten" for the sticker picker.
  const card = useAnchor()
  if (!sticker) return <span className="text-sm text-faint italic">Sticker nicht mehr verfügbar</span>
  const open = card.toggle
  return (
    <>
      <span
        role="button"
        tabIndex={0}
        aria-label={`Sticker „${sticker.name}“ – Infos`}
        className="inline-block cursor-pointer"
        onClick={(e) => (e.stopPropagation(), open(e.currentTarget))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return
          e.preventDefault()
          e.stopPropagation()
          open(e.currentTarget)
        }}
      >
        {sticker.animated && !play ? (
          <StillImage src={mediaUrl(sticker.url) ?? ''} label={sticker.name} className="lm-sticker object-contain" />
        ) : (
          <img src={mediaUrl(sticker.url) ?? ''} alt={sticker.name} title={sticker.name} draggable={false} className="lm-sticker" />
        )}
      </span>
      {card.anchor && (
        <Floating anchor={card.anchor} side="top" align="start" onClose={card.close}>
          <StickerCard sticker={sticker} exists={(x) => stickerById.has(x)} />
        </Floating>
      )}
    </>
  )
}

function StickerCard({ sticker, exists }: { sticker: Sticker; exists: (id: string) => boolean }) {
  const nav = useMenuNav()
  const fav = useSyncExternalStore(subscribeStickerLists, () => getStickerLists().fav.includes(sticker.id))
  const space = useStore((s) => s.spaces.find((sp) => sp.id === sticker.space_id)?.name)
  const flip = () => {
    if (!toggleStickerFavorite(sticker.id, exists) && !fav) toast('Mehr Favoriten gehen nicht – entferne erst einen.', { kind: 'error' })
  }
  return (
    <div {...nav} className="lm-menu glass w-60 outline-none rounded-card border border-line bg-elevated p-3 shadow-2xl">
      <p className="truncate font-semibold text-fg">
        {sticker.emoji && <span className="mr-1">{sticker.emoji}</span>}
        {sticker.name}
      </p>
      <p className="truncate text-xs text-muted">{space ? `Sticker von ${space}` : 'Sticker'}</p>
      <button onClick={flip} className={`mt-2 rounded-full border px-2 py-0.5 text-xs transition-colors ${fav ? 'border-warning/60 text-warning' : 'border-line text-muted hover:text-fg'}`}>
        {fav ? '★ Favorit' : '☆ Zu Favoriten'}
      </button>
    </div>
  )
}
