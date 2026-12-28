// Profile effects: Lumen's own particle overlays for a whole profile card, drawn on one canvas.
// Each plays a dense intro for INTRO ms when the card opens, then keeps a sparse, slow loop (like
// Discord). Nothing is drawn with the animation setting off or the saver on.

import { useEffect, useRef } from 'react'
import { useReducedMotion } from '../lib/motion'
import { useSaverOn } from '../lib/saver'

const INTRO = 3600
/** Share of the intro's particle rate kept for the idle loop. */
const IDLE = 0.18

interface P {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  rot: number
  vr: number
  age: number
  life: number
  color: string
  seed: number
  text?: string
}

interface Fx {
  /** Particles per second during the intro. */
  rate: number
  spawn(w: number, h: number, intro: boolean): P
  draw(c: CanvasRenderingContext2D, p: P, t: number): void
  /** Extra per-frame motion (gravity, sway…). */
  step?(p: P, dt: number, t: number): void
  /** Drawn under the particles every frame (`k` = 1 in the intro, fading to IDLE). */
  backdrop?(c: CanvasRenderingContext2D, w: number, h: number, t: number, k: number): void
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a)
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]
const base = (over: Partial<P>): P => ({ x: 0, y: 0, vx: 0, vy: 0, size: 2, rot: 0, vr: 0, age: 0, life: 6, color: '#fff', seed: Math.random() * 1000, ...over })
/** 0 → 1 → 0 over a particle's life, for soft fade in and out. */
const fade = (p: P) => Math.min(1, p.age * 3, (p.life - p.age) * 2)
const sway = (amount: number) => (p: P, dt: number, t: number) => (p.x += Math.sin(t * 0.0015 + p.seed) * amount * dt)

/** Standard Galactic Alphabet, the enchanting-table script. */
const GLYPHS = 'ᔑʖᓵ↸ᒷ⎓⊣⍑╎ꖌꖎᒲリᑑ∷ᓭℸ⚍⍊∴'

const EFFECTS: Record<string, Fx> = {
  schneefall: {
    rate: 40,
    spawn: (w) => base({ x: rnd(0, w), y: -6, vy: rnd(18, 42), size: rnd(1, 3.2), life: 14, color: '#ffffff' }),
    step: sway(14),
    draw: (c, p) => {
      c.globalAlpha = fade(p) * 0.9
      c.fillStyle = p.color
      c.beginPath()
      c.arc(p.x, p.y, p.size, 0, Math.PI * 2)
      c.fill()
    },
  },
  gluehwuermchen: {
    rate: 14,
    spawn: (w, h) => base({ x: rnd(0, w), y: rnd(h * 0.2, h), vx: rnd(-10, 10), vy: rnd(-12, 4), size: rnd(1.5, 3), life: rnd(3, 6), color: pick(['#d9f99d', '#fde68a', '#bef264']) }),
    step: (p, dt, t) => {
      p.vx += Math.sin(t * 0.002 + p.seed) * 12 * dt
      p.vy += Math.cos(t * 0.0017 + p.seed) * 12 * dt
    },
    draw: (c, p, t) => {
      const a = fade(p) * (0.6 + 0.4 * Math.sin(t * 0.006 + p.seed))
      c.globalAlpha = a * 0.35
      c.fillStyle = p.color
      c.beginPath()
      c.arc(p.x, p.y, p.size * 3.2, 0, Math.PI * 2)
      c.fill()
      c.globalAlpha = a
      c.beginPath()
      c.arc(p.x, p.y, p.size, 0, Math.PI * 2)
      c.fill()
    },
  },
  sternschnuppen: {
    rate: 4,
    spawn: (w, h) => base({ x: rnd(w * 0.2, w * 1.1), y: rnd(-10, h * 0.4), vx: rnd(-260, -180), vy: rnd(90, 140), size: rnd(1.2, 2), life: rnd(0.9, 1.5), color: '#fef9c3' }),
    draw: (c, p) => {
      const tail = 0.16
      const g = c.createLinearGradient(p.x, p.y, p.x - p.vx * tail, p.y - p.vy * tail)
      g.addColorStop(0, p.color)
      g.addColorStop(1, 'transparent')
      c.globalAlpha = fade(p)
      c.strokeStyle = g
      c.lineWidth = p.size
      c.lineCap = 'round'
      c.beginPath()
      c.moveTo(p.x, p.y)
      c.lineTo(p.x - p.vx * tail, p.y - p.vy * tail)
      c.stroke()
      c.fillStyle = '#ffffff'
      c.beginPath()
      c.arc(p.x, p.y, p.size * 0.9, 0, Math.PI * 2)
      c.fill()
    },
  },
  bluetenregen: {
    rate: 18,
    spawn: (w) => base({ x: rnd(-20, w), y: -8, vx: rnd(8, 22), vy: rnd(26, 48), size: rnd(3, 5.5), vr: rnd(-2, 2), rot: rnd(0, 6), life: 12, color: pick(['#fbcfe8', '#f9a8d4', '#fce7f3']) }),
    step: sway(18),
    draw: (c, p) => {
      c.globalAlpha = fade(p) * 0.95
      c.fillStyle = p.color
      c.save()
      c.translate(p.x, p.y)
      c.rotate(p.rot)
      c.beginPath()
      c.ellipse(0, 0, p.size, p.size * 0.55, 0, 0, Math.PI * 2)
      c.fill()
      c.restore()
    },
  },
  pixelkonfetti: {
    rate: 46,
    // The intro shoots squares up from the bottom; the loop lets a few drift down.
    spawn: (w, h, intro) =>
      intro
        ? base({ x: rnd(w * 0.1, w * 0.9), y: h + 4, vx: rnd(-70, 70), vy: rnd(-330, -200), size: rnd(3, 5), life: 3.2, color: pick(['#5fbf3a', '#f5b301', '#38bdf8', '#ef4444', '#a855f7', '#f472b6']) })
        : base({ x: rnd(0, w), y: -6, vy: rnd(30, 50), size: rnd(2.5, 4), life: 12, color: pick(['#5fbf3a', '#f5b301', '#38bdf8', '#ef4444', '#a855f7']) }),
    step: (p, dt) => {
      if (p.vy < 60 || p.life < 4) p.vy += 220 * dt
      p.vx *= 1 - dt
    },
    draw: (c, p) => {
      c.globalAlpha = fade(p)
      c.fillStyle = p.color
      const s = Math.round(p.size)
      c.fillRect(Math.round(p.x), Math.round(p.y), s, s)
    },
  },
  polarlicht: {
    rate: 0,
    spawn: () => base({}),
    draw: () => {},
    backdrop: (c, w, h, t, k) => {
      const bands = [
        { color: '74, 222, 128', y: 0.2, amp: 10, speed: 0.0006 },
        { color: '45, 212, 191', y: 0.3, amp: 14, speed: 0.0004 },
        { color: '192, 132, 252', y: 0.38, amp: 9, speed: 0.0008 },
      ]
      c.globalCompositeOperation = 'lighter'
      for (const [i, b] of bands.entries()) {
        const g = c.createLinearGradient(0, 0, 0, h * (b.y + 0.3))
        g.addColorStop(0, `rgba(${b.color}, 0)`)
        g.addColorStop(0.55, `rgba(${b.color}, ${0.22 * (0.45 + 0.55 * k)})`)
        g.addColorStop(1, `rgba(${b.color}, 0)`)
        c.fillStyle = g
        c.beginPath()
        c.moveTo(0, 0)
        for (let x = 0; x <= w; x += 8) c.lineTo(x, h * b.y + Math.sin(x * 0.02 + t * b.speed + i * 2) * b.amp + Math.sin(x * 0.051 + t * b.speed * 1.7) * b.amp * 0.5)
        c.lineTo(w, 0)
        c.closePath()
        c.fill()
      }
      c.globalCompositeOperation = 'source-over'
    },
  },
  funkenregen: {
    rate: 36,
    spawn: (w, h) => base({ x: rnd(w * 0.05, w * 0.95), y: h + 2, vx: rnd(-40, 40), vy: rnd(-260, -140), size: rnd(1, 2), life: rnd(1.1, 2), color: pick(['#fdba74', '#fb923c', '#fde047', '#f97316']) }),
    step: (p, dt) => (p.vy += 160 * dt),
    draw: (c, p) => {
      c.globalAlpha = fade(p)
      c.strokeStyle = p.color
      c.lineWidth = p.size
      c.lineCap = 'round'
      c.beginPath()
      c.moveTo(p.x, p.y)
      c.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03)
      c.stroke()
    },
  },
  blasen: {
    rate: 14,
    spawn: (w, h) => base({ x: rnd(0, w), y: h + 10, vy: rnd(-50, -26), size: rnd(3, 9), life: 10, color: '#bae6fd' }),
    step: sway(16),
    draw: (c, p) => {
      c.globalAlpha = fade(p) * 0.8
      c.strokeStyle = p.color
      c.lineWidth = 1
      c.beginPath()
      c.arc(p.x, p.y, p.size, 0, Math.PI * 2)
      c.stroke()
      c.fillStyle = '#ffffff'
      c.beginPath()
      c.arc(p.x - p.size * 0.35, p.y - p.size * 0.35, p.size * 0.22, 0, Math.PI * 2)
      c.fill()
    },
  },
  herbstlaub: {
    rate: 14,
    spawn: (w) => base({ x: rnd(-10, w), y: -10, vx: rnd(4, 20), vy: rnd(28, 46), size: rnd(4, 6.5), vr: rnd(-2.5, 2.5), rot: rnd(0, 6), life: 12, color: pick(['#ea580c', '#b45309', '#dc2626', '#ca8a04']) }),
    step: sway(26),
    draw: (c, p) => {
      c.globalAlpha = fade(p)
      c.save()
      c.translate(p.x, p.y)
      c.rotate(p.rot)
      c.fillStyle = p.color
      c.beginPath()
      c.moveTo(0, -p.size)
      c.quadraticCurveTo(p.size * 0.8, 0, 0, p.size)
      c.quadraticCurveTo(-p.size * 0.8, 0, 0, -p.size)
      c.fill()
      c.strokeStyle = 'rgba(0,0,0,0.25)'
      c.lineWidth = 0.7
      c.beginPath()
      c.moveTo(0, -p.size)
      c.lineTo(0, p.size)
      c.stroke()
      c.restore()
    },
  },
  matrixregen: {
    rate: 10,
    spawn: (w) => base({ x: Math.round(rnd(0, w) / 12) * 12 + 6, y: -10, vy: rnd(60, 120), size: 11, life: 6, text: [...GLYPHS].sort(() => Math.random() - 0.5).join(''), color: '#4ade80' }),
    draw: (c, p) => {
      const glyphs = [...(p.text ?? '')]
      c.font = `${p.size}px "Hack", ui-monospace, monospace`
      c.textAlign = 'center'
      for (let i = 0; i < 9; i++) {
        c.globalAlpha = fade(p) * (i === 0 ? 1 : 0.7 * (1 - i / 9))
        c.fillStyle = i === 0 ? '#dcfce7' : p.color
        // The glyphs change as they fall, like an enchanting table.
        c.fillText(glyphs[(i + Math.floor(p.y / 14)) % glyphs.length], p.x, p.y - i * (p.size + 2))
      }
    },
  },
}

/** The overlay of profile effect `id` over its (relative) parent. */
export function ProfileEffect({ id }: { id: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const still = useReducedMotion()
  const saver = useSaverOn()
  const fx = EFFECTS[id]
  useEffect(() => {
    const el = canvas.current
    const c = el?.getContext('2d')
    if (!el || !c || !fx || still || saver) return
    let w = 0
    let h = 0
    const fit = () => {
      const r = el.getBoundingClientRect()
      const dpr = Math.min(2, devicePixelRatio || 1)
      w = r.width
      h = r.height
      el.width = Math.round(w * dpr)
      el.height = Math.round(h * dpr)
      c.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    const parts: P[] = []
    const start = performance.now()
    let last = start
    let due = 0
    let frame = 0
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const t = now - start
      const intro = t < INTRO
      // Full rate in the intro, then easing down to the idle loop over one second.
      const k = intro ? 1 : Math.max(IDLE, 1 - (t - INTRO) / 1000)
      due += fx.rate * k * dt
      while (due >= 1 && parts.length < 220) {
        parts.push(fx.spawn(w, h, intro))
        due -= 1
      }
      c.clearRect(0, 0, w, h)
      fx.backdrop?.(c, w, h, t, k)
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i]
        p.age += dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.rot += p.vr * dt
        fx.step?.(p, dt, t)
        if (p.age >= p.life || p.y > h + 40 || p.y < -60 || p.x < -60 || p.x > w + 60) parts.splice(i, 1)
        else fx.draw(c, p, t)
      }
      c.globalAlpha = 1
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
    }
  }, [fx, still, saver])
  if (!fx || still || saver) return null
  return <canvas ref={canvas} className="cz-effect" aria-hidden />
}
