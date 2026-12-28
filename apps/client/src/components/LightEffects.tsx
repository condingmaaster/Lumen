// Effect picker of the "Licht" page: one card per Lumen effect, each with a small live preview
// on the user's keyboard layout (or a stand-in 96 % board) with fake key presses, music and CPU
// load. All cards share one animation loop that only draws the visible ones.

import { ChevronRight } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { reducedMotion } from '../lib/motion'
import { demoInputs, demoLayout } from '../lib/rgb/demo'
import { EFFECTS, GROUPS, newEffectState, pressLamp, render } from '../lib/rgb/effects'
import type { EffectId, EffectInfo, EffectSettings, EffectState } from '../lib/rgb/effects'
import { chooseEffect, useLight } from '../lib/rgb/engine'
import type { Layout } from '../lib/rgb/layout'
import { saverOn } from '../lib/saver'

interface Thumb {
  canvas: HTMLCanvasElement
  id: EffectId
  layout: Layout
  state: EffectState
  out: Float32Array
  visible: boolean
  nextPress: number
}

const thumbs = new Set<Thumb>()
let raf = 0
let last = 0

function thumbSettings(s: EffectSettings, id: EffectId): EffectSettings {
  // The paint card shows a painted rainbow rather than the (mostly empty) paint of the stand-in board.
  if (id === 'paint') return { ...s, effect: 'gradient', colors: ['#ff2040', '#ffd000', '#20ff80', '#2080ff', '#c040ff'], speed: 1, direction: 'left' }
  return { ...s, effect: id }
}

function draw(th: Thumb, s: EffectSettings, t: number) {
  const { canvas, layout, out } = th
  const settings = thumbSettings(s, th.id)
  if (settings.effect === 'typewave' || settings.effect === 'reactive' || settings.effect === 'heatmap') {
    if (t >= th.nextPress) {
      // Keys near the home row are pressed more often, like real typing.
      const n = layout.lamps.length
      const i = Math.min(n - 1, Math.floor(n * (0.3 + 0.4 * Math.random())))
      pressLamp(th.state, layout, i, t, settings)
      th.nextPress = t + 0.15 + Math.random() * 0.35
    }
  }
  render(settings, layout, th.state, t, out, demoInputs(t))
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const dpr = devicePixelRatio || 1
  const w = Math.round(canvas.clientWidth * dpr)
  const h = Math.round(canvas.clientHeight * dpr)
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  ctx.fillStyle = '#0d0b14'
  ctx.fillRect(0, 0, w, h)
  const pad = layout.pitch * 0.3
  const scale = Math.min(w / (layout.width + 2 * pad), h / (layout.height + 2 * pad))
  const ox = (w - layout.width * scale) / 2
  const oy = (h - layout.height * scale) / 2
  for (const { lamp, w: kw, h: kh } of layout.rects) {
    const i = lamp.index * 3
    ctx.fillStyle = `rgb(${out[i] | 0},${out[i + 1] | 0},${out[i + 2] | 0})`
    ctx.fillRect(ox + (lamp.x - kw / 2) * scale, oy + (lamp.y - kh / 2) * scale, Math.max(1, kw * scale), Math.max(1, kh * scale))
  }
}

function loop(now: number) {
  raf = thumbs.size ? requestAnimationFrame(loop) : 0
  // ~15 fps is plenty for a thumbnail; saver mode and reduced motion: one picture per second.
  if (now - last < (reducedMotion() || saverOn() ? 1000 : 66)) return
  last = now
  const s = useLight.getState().settings
  const t = now / 1000
  for (const th of thumbs) if (th.visible) draw(th, s, t)
}

function EffectThumb({ id, layout }: { id: EffectId; layout: Layout }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const th: Thumb = { canvas, id, layout, state: newEffectState(), out: new Float32Array(layout.lamps.length * 3), visible: false, nextPress: 0 }
    thumbs.add(th)
    const io = new IntersectionObserver(([e]) => (th.visible = e.isIntersecting))
    io.observe(canvas)
    if (!raf) raf = requestAnimationFrame(loop)
    return () => {
      io.disconnect()
      thumbs.delete(th)
    }
  }, [id, layout])
  return <canvas ref={ref} className="block aspect-[3/1] w-full rounded-md" aria-hidden />
}

function EffectCard({ fx, layout, selected }: { fx: EffectInfo; layout: Layout; selected: boolean }) {
  return (
    <button
      onClick={() => void chooseEffect(fx.id).catch(() => {})}
      aria-pressed={selected}
      title={fx.hint}
      className={`group flex flex-col gap-1.5 rounded-xl border p-1.5 text-left transition-colors ${
        selected ? 'border-accent bg-accent-soft ring-1 ring-accent' : 'border-line bg-surface-2 hover:border-accent/50'
      }`}
    >
      <EffectThumb id={fx.id} layout={layout} />
      <span className={`px-1 text-sm leading-tight ${selected ? 'font-semibold text-fg' : 'font-medium text-fg/90'}`}>{fx.label}</span>
      <span className="line-clamp-2 px-1 pb-0.5 text-[11px] leading-snug text-muted">{fx.hint}</span>
    </button>
  )
}

/** All Lumen effects by group; the plain classics sit folded at the end. */
export function EffectGrid({ layout }: { layout: Layout | null }) {
  const effect = useLight((s) => s.settings.effect)
  const board = layout ?? demoLayout()
  return (
    <div className="space-y-5">
      {GROUPS.map(([group, label]) => {
        const list = EFFECTS.filter((e) => e.group === group)
        const grid = (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {list.map((fx) => (
              <EffectCard key={fx.id} fx={fx} layout={board} selected={effect === fx.id} />
            ))}
          </div>
        )
        if (group === 'klassisch')
          return (
            <details key={group} className="group/d" open={list.some((e) => e.id === effect)}>
              <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-bold uppercase tracking-wider text-muted hover:text-fg">
                <ChevronRight size={14} className="transition-transform group-open/d:rotate-90" />
                {label} <span className="font-normal normal-case tracking-normal text-faint">– Statisch, Atmen, Regenbogenwelle …</span>
              </summary>
              <div className="mt-2">{grid}</div>
            </details>
          )
        return (
          <section key={group}>
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted">{label}</h4>
            {grid}
          </section>
        )
      })}
    </div>
  )
}
