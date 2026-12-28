// First-run tour: a welcome card, then a spotlight that glides over the real app (server rail, lists,
// chat, composer, members, own bar), a step to pick the first profile effect, and a card with tips.
// Steps whose spot is not on screen (phone layout, hidden column, no chat open) are left out.
// Shown once per account (lib/tour.ts); Settings → Darstellung starts it again.

import { ArrowLeft, ArrowRight, Check, Settings2, Sparkles, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { updateProfile } from '../lib/actions'
import { EASE, play, settled, springFrames } from '../lib/anim'
import { setAreaFx } from '../lib/areaFx'
import { EFFECTS, effectOf } from '../lib/cosmetics'
import { isMobile, useIsMobile } from '../lib/mobile'
import { useReducedMotion } from '../lib/motion'
import type { Me } from '../lib/protocol'
import { displayName } from '../lib/protocol'
import { useSaverOn } from '../lib/saver'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { closeTour, markTour, openTour, tourMark, useTour } from '../lib/tour'
import type { TourMark } from '../lib/tour'
import { useUi } from '../lib/ui'
import { Avatar } from './Avatar'
import { Portal, useLayer } from './Overlay'
import { ProfileEffect } from './ProfileEffect'
import { ToggleRow } from './Toggle'
import './tour.css'

type Box = { left: number; top: number; width: number; height: number }

interface Spot {
  kind: 'spot'
  id: string
  /** Title and text, read when the step shows (they can depend on the open view). */
  copy: () => [string, string]
  find: () => Element | null
}
type Step = { kind: 'welcome' | 'effect' | 'finish'; id: string } | Spot

const mac = navigator.platform.toLowerCase().includes('mac')
const MOD = mac ? '⌘' : 'Strg'

/** The part of an element that is on screen, or null when it is hidden, collapsed or off screen. */
function onScreen(el: Element | null): Box | null {
  if (!el) return null
  const r = el.getBoundingClientRect()
  const left = Math.max(r.left, 0)
  const top = Math.max(r.top, 0)
  const right = Math.min(r.right, innerWidth)
  const bottom = Math.min(r.bottom, innerHeight)
  if (right - left < 12 || bottom - top < 12) return null
  if (getComputedStyle(el).visibility === 'hidden') return null
  return { left, top, width: right - left, height: bottom - top }
}

/** First match of `sel` that is on screen. */
const first = (sel: string) => [...document.querySelectorAll(sel)].find((el) => onScreen(el)) ?? null

const inSpace = () => useUi.getState().view.kind === 'space'

function voiceRow() {
  const ids = new Set(
    useStore
      .getState()
      .spaces.flatMap((s) => s.categories ?? [])
      .flatMap((c) => c.channels ?? [])
      .filter((c) => c.kind === 'voice')
      .map((c) => c.id),
  )
  for (const el of document.querySelectorAll<HTMLElement>('.lm-sidebar [data-channel-row]')) if (ids.has(el.dataset.channelRow ?? '') && onScreen(el)) return el
  return null
}

const STEPS: Step[] = [
  { kind: 'welcome', id: 'welcome' },
  {
    kind: 'spot',
    id: 'rail',
    copy: () => ['Deine Server', 'Hier wechselst du zwischen deinen Direktnachrichten (ganz oben) und den Servern, zum Beispiel CousinSMP.'],
    find: () => first('.lm-rail'),
  },
  {
    kind: 'spot',
    id: 'sidebar',
    copy: () =>
      inSpace()
        ? ['Kanäle', 'Das sind die Kanäle des Servers. Tipp einen an und du bist drin.']
        : ['Freunde & Chats', 'Hier findest du deine Freunde und alle Direktnachrichten.'],
    find: () => first('.lm-sidebar'),
  },
  {
    kind: 'spot',
    id: 'voice',
    copy: () => ['Sprachkanäle', 'Kanäle mit Lautsprecher sind zum Reden. Ein Tipp und du bist im Sprachchat. Dort gibt’s auch das Soundboard.'],
    find: voiceRow,
  },
  {
    kind: 'spot',
    id: 'chat',
    copy: () => ['Der Chat', 'Hier laufen die Nachrichten. Ein Rechtsklick auf eine Nachricht zeigt alles, was du damit machen kannst.'],
    find: () => first('.lm-msgs'),
  },
  {
    kind: 'spot',
    id: 'composer',
    copy: () => ['Schreiben', 'Hier tippst du deine Nachricht, Enter schickt sie ab. Mit dem Plus links schickst du Bilder und Dateien.'],
    find: () => first('.lm-composer'),
  },
  {
    kind: 'spot',
    id: 'textfx',
    copy: () => ['Texteffekte', 'Markier ein Wort und tipp hier: Regenbogen, Welle, Feuer und mehr.'],
    find: () => first('.lm-composer button[title^="Texteffekt"]'),
  },
  {
    kind: 'spot',
    id: 'members',
    copy: () => ['Wer ist da?', 'Hier siehst du, wer gerade online ist. Tipp auf jemanden, um sein Profil zu sehen.'],
    find: () => first('.lm-members'),
  },
  {
    kind: 'spot',
    id: 'self',
    copy: () => ['Das bist du', 'Tipp auf dich, um deinen Status zu ändern. Das Zahnrad daneben öffnet die Einstellungen.'],
    find: () => first('.lm-self'),
  },
  { kind: 'effect', id: 'effect' },
  { kind: 'finish', id: 'finish' },
]

const available = (s: Step) => s.kind !== 'spot' || !!onScreen(s.find())

/** Striking effects first; ids missing from this build are left out and the classics fill up. */
const PREFERRED = [
  'portalwirbel',
  'schwarzes-loch',
  'endtor-sterne',
  'xp-orbs',
  'feuerwerk-finale',
  'mc-amethystgeode',
  'gewitter',
  'discokugel',
  'riesenqualle',
  'pixel-sakura',
  'beacon-strahl',
  'supernova',
  'polarlicht',
  'sternschnuppen',
  'gluehwuermchen',
  'funkenregen',
  'pixelkonfetti',
  'bluetenregen',
  'matrixregen',
  'schneefall',
  'blasen',
  'herbstlaub',
]

function curated(current: string | null) {
  const ids = [...(current ? [current] : []), ...PREFERRED, ...EFFECTS.map((e) => e.id)]
  const out: typeof EFFECTS = []
  for (const id of ids) {
    const e = EFFECTS.find((x) => x.id === id)
    if (e && !out.includes(e)) out.push(e)
    if (out.length === 12) break
  }
  return out
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/** The hole around a spot: a bit of air, kept inside the screen. */
function holeOf(r: Box): Box {
  const pad = Math.min(r.width, r.height) < 60 ? 5 : 3
  const left = Math.max(3, r.left - pad)
  const top = Math.max(3, r.top - pad)
  const right = Math.min(innerWidth - 3, r.left + r.width + pad)
  const bottom = Math.min(innerHeight - 3, r.top + r.height + pad)
  return { left, top, width: right - left, height: bottom - top }
}

const centre = (): Box => ({ left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 })

function setBox(el: HTMLElement, b: Box) {
  el.style.left = `${b.left}px`
  el.style.top = `${b.top}px`
  el.style.width = `${b.width}px`
  el.style.height = `${b.height}px`
}

/** Where the card goes on wide screens: beside the spot where there is room, else below, above, centred. */
function cardSpot(card: HTMLElement, hole: Box | null) {
  const w = card.offsetWidth
  const h = card.offsetHeight
  const m = 12
  const gap = 16
  const vw = innerWidth
  const vh = innerHeight
  let left = (vw - w) / 2
  let top = (vh - h) / 2
  if (hole) {
    const midY = hole.top + hole.height / 2 - h / 2
    const midX = hole.left + hole.width / 2 - w / 2
    if (hole.left + hole.width + gap + w <= vw - m) [left, top] = [hole.left + hole.width + gap, midY]
    else if (hole.left - gap - w >= m) [left, top] = [hole.left - gap - w, midY]
    else if (hole.top + hole.height + gap + h <= vh - m) [left, top] = [midX, hole.top + hole.height + gap]
    else if (hole.top - gap - h >= m) [left, top] = [midX, hole.top - gap - h]
    else [left, top] = [midX, hole.top + hole.height - h - gap] // a huge spot (the chat): inside, at its foot
  }
  return { left: clamp(left, m, vw - w - m), top: clamp(top, m, vh - h - m) }
}

export function TourHost() {
  const open = useTour((s) => s.open)
  const me = useStore((s) => s.me)
  const id = me?.id
  useEffect(() => {
    if (!id || tourMark(id)) return
    // Let the columns finish their entrance first, and never start over the settings.
    const t = setTimeout(() => {
      if (!useUi.getState().settings) openTour()
    }, 1400)
    return () => clearTimeout(t)
  }, [id])
  if (!open || !me) return null
  return <Tour me={me} />
}

/**
 * On the friends page there is no chat to show: open the community's server (CousinSMP if it is
 * there) with its first text channel, so the tour can point at chat and composer. Phones get the list.
 */
function openCommunity(mobile: boolean) {
  const ui = useUi.getState()
  if (ui.view.kind !== 'home' || ui.view.dmId) return
  const spaces = useStore.getState().spaces
  const space = spaces.find((s) => /cousin/i.test(s.name)) ?? spaces[0]
  if (!space) return
  const text = (space.categories ?? []).flatMap((c) => c.channels ?? []).find((c) => c.kind === 'text')
  ui.openSpace(space.id, mobile ? undefined : (text?.id ?? undefined))
}

function Tour({ me }: { me: Me }) {
  const mobile = useIsMobile()
  useEffect(() => openCommunity(isMobile()), [])
  const [at, setAt] = useState(0)
  const [tick, setTick] = useState(0)
  const [fx, setFx] = useState<string | null>(() => effectOf(me))
  const [appFx, setAppFx] = useState(false)
  const [busy, setBusy] = useState(false)
  const dir = useRef<1 | -1>(1)
  const root = useRef<HTMLDivElement>(null)
  const hole = useRef<HTMLDivElement>(null)
  const ring = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const shown = useRef<{ at: number; hole: Box } | null>(null)
  const ending = useRef(false)

  const step = STEPS[at]
  const list = STEPS.filter(available)
  const pos = list.indexOf(step)

  const finish = (mark: TourMark) => {
    if (ending.current) return
    ending.current = true
    markTour(me.id, mark)
    const fade = settled(play(root.current, [{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: EASE.in, fill: 'forwards', key: 'tour' }))
    // Never wait on a stalled animation (throttled background tab): close after 320 ms at the latest.
    void Promise.race([fade, new Promise((r) => setTimeout(r, 320))]).then(closeTour)
  }

  const go = (d: 1 | -1) => {
    dir.current = d
    for (let j = at + d; j >= 0 && j < STEPS.length; j += d) {
      if (available(STEPS[j])) {
        setAt(j)
        return
      }
    }
    if (d > 0) finish('done')
  }

  /** Saves the picked effect (the same PATCH /me as the profile settings); false when it failed. */
  const saveEffect = async () => {
    if (fx !== (me.profile_effect ?? null)) {
      setBusy(true)
      try {
        await updateProfile({ profile_effect: fx })
        toast(fx ? 'Effekt gespeichert – alle sehen ihn jetzt auf deiner Profilkarte.' : 'Effekt entfernt.', { kind: 'ok' })
      } catch (e) {
        toast(e instanceof Error && e.message ? e.message : 'Speichern hat nicht geklappt. Versuch es nochmal.', { kind: 'error' })
        return false
      } finally {
        setBusy(false)
      }
    }
    if (appFx && fx) setAreaFx('app', { fx, strength: 50 })
    return true
  }

  const next = async () => {
    if (busy) return
    if (step.kind === 'effect' && !(await saveEffect())) return
    go(1)
  }
  const back = () => go(-1)
  const moreInSettings = async () => {
    if (busy || !(await saveEffect())) return
    finish('done')
    setTimeout(() => useUi.getState().openSettings('profile'), 240)
  }

  // Latest handlers for the key listener, which is installed once.
  const keys = useRef({ next, back })
  useEffect(() => {
    keys.current = { next, back }
  })

  // Esc goes through the shared layer stack (topmost layer only); it skips the tour.
  useLayer(root, () => finish('skipped'), false)

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') return
      // Nothing behind the tour reacts to keys while it is open (no ↑ editing a message, no shortcuts).
      e.stopPropagation()
      if (e.altKey || e.ctrlKey || e.metaKey) return
      const t = e.target instanceof HTMLElement ? e.target : null
      const tile = t?.closest<HTMLElement>('[data-tour-tile]')
      if (tile && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        e.preventDefault()
        const tiles = [...(tile.parentElement?.querySelectorAll<HTMLElement>('[data-tour-tile]') ?? [])]
        tiles[(tiles.indexOf(tile) + (e.key === 'ArrowRight' ? 1 : -1) + tiles.length) % tiles.length]?.focus()
        return
      }
      const onControl = !!t?.closest('button, input, select, textarea, a')
      if (e.key === 'ArrowRight' || (e.key === 'Enter' && !onControl)) {
        e.preventDefault()
        void keys.current.next()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        keys.current.back()
      }
    }
    addEventListener('keydown', onKey, true)
    return () => {
      removeEventListener('keydown', onKey, true)
      if (before?.isConnected) before.focus({ preventScroll: true })
    }
  }, [])

  // A spot that went away (window narrowed, column hidden): move on in the same direction.
  useLayoutEffect(() => {
    if (!available(step)) go(dir.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, tick, mobile])

  // Scroll a spot inside its list into view (a voice channel further down).
  useEffect(() => {
    if (step.kind === 'spot') step.find()?.scrollIntoView?.({ block: 'nearest' })
  }, [step])

  // Follow the spot when columns move, resize or scroll.
  useEffect(() => {
    let last = ''
    const check = () => {
      const r = step.kind === 'spot' ? onScreen(step.find()) : null
      const sig = `${innerWidth}x${innerHeight}:${r ? [r.left, r.top, r.width, r.height].map(Math.round).join(',') : '-'}`
      if (last && sig !== last) setTick((n) => n + 1)
      last = sig
    }
    check()
    const id = setInterval(check, 300)
    addEventListener('resize', check)
    addEventListener('scroll', check, true)
    return () => {
      clearInterval(id)
      removeEventListener('resize', check)
      removeEventListener('scroll', check, true)
    }
  }, [step])

  // Place hole and card; on a new step the hole glides over and the card springs to its new place.
  useLayoutEffect(() => {
    const h = hole.current
    const c = card.current
    if (!h || !c) return
    const target = step.kind === 'spot' ? onScreen(step.find()) : null
    if (step.kind === 'spot' && !target) return
    const box = target ? holeOf(target) : centre()
    const prev = shown.current
    const fresh = !prev || prev.at !== at
    const before = c.getBoundingClientRect()

    setBox(h, box)
    h.style.borderRadius = `${target ? Math.min(16, box.height / 2, box.width / 2) : 999}px`
    if (ring.current) {
      ring.current.style.opacity = target ? '1' : '0'
      if (target) ring.current.dataset.on = ''
      else delete ring.current.dataset.on
    }

    if (mobile) {
      const low = !!target && target.top + target.height / 2 > innerHeight * 0.55 && target.height < innerHeight * 0.7
      c.dataset.sheet = low ? 'top' : 'bottom'
      c.style.left = '0px'
      c.style.width = '100%'
      c.style.top = low ? '0px' : ''
      c.style.bottom = low ? '' : '0px'
    } else {
      delete c.dataset.sheet
      c.style.width = ''
      c.style.bottom = ''
      const p = cardSpot(c, target ? box : null)
      c.style.left = `${p.left}px`
      c.style.top = `${p.top}px`
    }
    shown.current = { at, hole: box }
    if (!fresh) return

    if (!prev) {
      // Opening: the screen dims, the card springs in (a sheet rises on phones).
      play(root.current, [{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: EASE.appear, key: 'tour' })
      const { frames, duration } = springFrames(
        (t) => ({ opacity: Math.min(1, t * 2.2), transform: mobile ? `translateY(${(1 - t) * 60}%)` : `translateY(${(1 - t) * 24}px) scale(${0.92 + 0.08 * t})` }),
        { stiffness: 300, damping: 24 },
      )
      play(c, frames, { duration, easing: 'linear', key: 'card' })
      return
    }

    // The hole glides from the last spot to this one.
    const a = prev.hole
    const lerp = (x: number, y: number, t: number) => x + (y - x) * t
    const glide = springFrames(
      (t) => ({
        left: `${lerp(a.left, box.left, t)}px`,
        top: `${lerp(a.top, box.top, t)}px`,
        width: `${Math.max(0, lerp(a.width, box.width, t))}px`,
        height: `${Math.max(0, lerp(a.height, box.height, t))}px`,
      }),
      { stiffness: 190, damping: 23 },
    )
    play(h, glide.frames, { duration: glide.duration, easing: 'linear', key: 'glide' })

    // The card follows (FLIP), and its content slides in from the side we are heading to.
    const after = c.getBoundingClientRect()
    const dx = before.left - after.left
    const dy = before.top - after.top
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
      const move = springFrames((t) => ({ transform: `translate(${dx * (1 - t)}px, ${dy * (1 - t)}px)` }), { stiffness: 260, damping: 24 })
      play(c, move.frames, { duration: move.duration, easing: 'linear', key: 'card' })
    }
    play(body.current, [{ opacity: 0, transform: `translateX(${dir.current * 22}px)` }, { opacity: 1, transform: 'none' }], { duration: 340, easing: EASE.out, key: 'step' })
  }, [at, tick, mobile, step])

  // Focus the main button of each step, so Enter goes on and keys never land in the app behind.
  useEffect(() => {
    card.current?.querySelector<HTMLElement>('[data-tour-primary]')?.focus({ preventScroll: true })
  }, [at])

  const width = step.kind === 'effect' ? 'w-[min(540px,calc(100vw-24px))]' : step.kind === 'finish' ? 'w-[min(440px,calc(100vw-24px))]' : 'w-[min(360px,calc(100vw-24px))]'
  const nav = (primary: string, opts: { back?: boolean } = {}) => (
    <div className="mt-4 flex items-center gap-2">
      {opts.back !== false && pos > 0 && (
        <button type="button" onClick={back} disabled={busy} className="flex items-center gap-1 rounded-lg px-2.5 py-2 text-sm text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-50">
          <ArrowLeft size={15} /> Zurück
        </button>
      )}
      <button
        type="button"
        data-tour-primary=""
        onClick={() => void next()}
        disabled={busy}
        className="ml-auto flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-60"
      >
        {busy ? 'Speichere …' : primary} {step.kind === 'finish' ? <Check size={16} /> : <ArrowRight size={16} />}
      </button>
    </div>
  )

  let content: ReactNode
  if (step.kind === 'welcome')
    content = (
      <>
        <div className="pf-card relative -mx-5 -mt-5 mb-4 h-28 overflow-hidden bg-gradient-to-br from-accent/35 via-accent/10 to-transparent">
          <ProfileEffect id="gluehwuermchen" />
          <div className="absolute inset-0 grid place-items-center">
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-accent text-on-accent shadow-lg">
              <Sparkles size={28} />
            </span>
          </div>
        </div>
        <h2 className="font-display text-xl font-bold">Willkommen bei Lumen!</h2>
        <p className="mt-1 text-sm text-muted">Dem Treffpunkt für CousinSMP. Ich zeig dir kurz, wo alles ist, dauert nur eine Minute.</p>
        {nav("Los geht's", { back: false })}
      </>
    )
  else if (step.kind === 'spot') {
    const [title, text] = step.copy()
    content = (
      <>
        <h2 className="pr-6 font-display text-lg font-bold">{title}</h2>
        <p className="mt-1 text-sm text-muted">{text}</p>
        {nav('Weiter')}
      </>
    )
  } else if (step.kind === 'effect')
    content = (
      <>
        <EffectStep me={me} fx={fx} setFx={setFx} appFx={appFx} setAppFx={setAppFx} onMore={() => void moreInSettings()} busy={busy} />
        {nav('Übernehmen')}
      </>
    )
  else
    content = (
      <>
        <h2 className="font-display text-xl font-bold">Du bist startklar!</h2>
        <p className="mt-1 text-sm text-muted">Noch ein paar Tipps für unterwegs:</p>
        <ul className="mt-3 space-y-2 text-sm">
          {!mobile && (
            <Tip keys={[MOD, 'K']}>Schnell zu jedem Kanal oder Chat springen.</Tip>
          )}
          {!mobile && <Tip keys={['Alt', 'L']}>Lesemodus: nur noch der Chat, alles andere blendet sich aus.</Tip>}
          <Tip keys={['XYZ 80 64 -30']}>wird zur Koordinate zum Kopieren, samt Nether-Umrechnung.</Tip>
          {!mobile && <Tip keys={['Rechtsklick']}>auf Nachrichten, Kanäle und Leute zeigt alle Aktionen.</Tip>}
          <li className="flex items-start gap-2 text-muted">
            <span className="flex w-[6.5rem] shrink-0 justify-center">
              <Settings2 size={16} className="mt-0.5 text-accent" />
            </span>
            <span>Designs, Farben und Effekte findest du in den Einstellungen unter „Darstellung“. Dort kannst du diese Einführung auch nochmal ansehen.</span>
          </li>
        </ul>
        {nav("Los geht's")}
      </>
    )

  return (
    <Portal>
      <div ref={root} className="lm-tour" role="presentation">
        <div ref={hole} className="lm-tour-hole" aria-hidden>
          <div ref={ring} className="lm-tour-ring" style={{ opacity: 0 }} />
        </div>
        <div
          ref={card}
          role="dialog"
          aria-modal="true"
          aria-label="Einführung in Lumen"
          className={`lm-tour-card glass rounded-card border border-line bg-elevated p-5 shadow-2xl ${width}`}
        >
          <button type="button" onClick={() => finish('skipped')} title="Überspringen" aria-label="Einführung überspringen" className="absolute top-3 right-3 z-10 rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg">
            <X size={18} />
          </button>
          <div ref={body}>{content}</div>
          <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3">
            <div className="flex items-center gap-1.5" aria-label={`Schritt ${pos + 1} von ${list.length}`}>
              {list.map((s) => (
                <span key={s.id} className="lm-tour-dot" data-on={s === step || undefined} />
              ))}
            </div>
            {step.kind !== 'finish' && (
              <button type="button" onClick={() => finish('skipped')} className="text-xs text-muted hover:text-fg">
                Überspringen
              </button>
            )}
          </div>
        </div>
      </div>
    </Portal>
  )
}

function Tip({ keys, children }: { keys: string[]; children: ReactNode }) {
  return (
    <li className="flex items-start gap-3 text-muted">
      <span className="flex w-[6.5rem] shrink-0 flex-wrap items-center gap-1">
        {keys.map((k) => (
          <span key={k} className="lm-kbd">
            {k}
          </span>
        ))}
      </span>
      <span className="min-w-0 flex-1">{children}</span>
    </li>
  )
}

function EffectStep({
  me,
  fx,
  setFx,
  appFx,
  setAppFx,
  onMore,
  busy,
}: {
  me: Me
  fx: string | null
  setFx: (id: string | null) => void
  appFx: boolean
  setAppFx: (v: boolean) => void
  onMore: () => void
  busy: boolean
}) {
  const still = useReducedMotion()
  const saver = useSaverOn()
  // The list stays put while picking (the saved effect leads it once).
  const [choices] = useState(() => curated(effectOf(me)))
  const picked = EFFECTS.find((e) => e.id === fx)
  return (
    <>
      <h2 className="pr-6 font-display text-lg font-bold">Wähl deinen ersten Effekt</h2>
      <p className="mt-1 text-sm text-muted">Er läuft über deine Profilkarte. Alle sehen ihn, wenn sie dein Profil öffnen.</p>
      <div className="pf-card relative mt-3 h-32 overflow-hidden rounded-card border border-line bg-surface-2/60">
        {/* A new pick plays its intro again (a new id restarts the canvas). */}
        {fx && <ProfileEffect key={fx} id={fx} />}
        <div className="absolute inset-x-0 top-0 h-12 bg-gradient-to-r from-accent/30 to-accent/5" />
        <div className="absolute top-6 left-4 flex items-end gap-2.5">
          <div className="rounded-full border-4 border-elevated bg-elevated">
            <Avatar name={displayName(me)} src={me.avatar_url} size={56} />
          </div>
          <div className="mb-1 min-w-0 leading-tight">
            <div className="truncate font-display font-bold">{displayName(me)}</div>
            <div className="truncate text-xs text-muted">@{me.username}</div>
          </div>
        </div>
        <div className="absolute top-2 right-2 z-[5] rounded-full bg-black/45 px-2.5 py-1 text-xs text-white">{picked ? `${picked.icon} ${picked.label}` : 'Noch kein Effekt'}</div>
        {(still || saver) && fx && (
          <div className="absolute inset-x-3 bottom-2 z-[5] text-[11px] text-muted">Animationen sind auf diesem Gerät aus, die Vorschau bleibt still. Die anderen sehen den Effekt trotzdem.</div>
        )}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Profil-Effekt">
        {choices.map((e) => (
          <button
            key={e.id}
            type="button"
            role="radio"
            aria-checked={fx === e.id}
            data-tour-tile=""
            disabled={busy}
            onClick={() => setFx(fx === e.id ? null : e.id)}
            className={`flex flex-col items-center gap-1 rounded-card border px-1 py-2 text-center text-xs transition-colors ${
              fx === e.id ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted hover:text-fg'
            }`}
          >
            <span className="text-2xl leading-none" aria-hidden>
              {e.icon}
            </span>
            <span className="w-full truncate">{e.label}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <button type="button" onClick={() => setFx(null)} disabled={busy || !fx} className="text-muted hover:text-fg disabled:opacity-40">
          Lieber ohne Effekt
        </button>
        <button type="button" onClick={onMore} disabled={busy} className="font-medium text-accent hover:underline">
          Mehr in den Einstellungen ({EFFECTS.length})
        </button>
      </div>
      <ToggleRow
        title="Effekt für die ganze App?"
        desc="Läuft dann auch hinter der ganzen App. Nachrichten und Eingabefeld bleiben frei. Nur auf diesem Gerät."
        on={appFx && !!fx}
        disabled={!fx || busy}
        onChange={setAppFx}
      />
    </>
  )
}
