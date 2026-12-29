// Profile effects, group "technik" (loaded lazily with the first effect shown). See types.ts.
// Machines, circuits, holograms, HUDs, radar, rockets, robots. Roughly half are WebGL 1 shaders built
// on the PRE prelude below (card space `cp` is measured in card heights; the intro choreography runs
// on `ti` = seconds since start, u_k only scales intensity), the other half are closure simulations
// on a 2D canvas, driven by backdrop() through the `sim` wrapper (state lives in the closure).
import { GLSL_NOISE, base } from './types'
import type { Fx } from './types'

// ---------------------------------------------------------------- GLSL prelude

const PRE = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#endif
#define PI 3.14159265
#define TAU 6.28318531
${GLSL_NOISE}
float fbm4(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
float hash1(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }
float hash3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float noise3(vec3 x) {
  vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  float a = hash3(i); float b = hash3(i + vec3(1.0, 0.0, 0.0));
  float c = hash3(i + vec3(0.0, 1.0, 0.0)); float d = hash3(i + vec3(1.0, 1.0, 0.0));
  float e = hash3(i + vec3(0.0, 0.0, 1.0)); float g = hash3(i + vec3(1.0, 0.0, 1.0));
  float h = hash3(i + vec3(0.0, 1.0, 1.0)); float k = hash3(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(a, b, f.x), mix(c, d, f.x), f.y), mix(mix(e, g, f.x), mix(h, k, f.x), f.y), f.z);
}
mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }
vec2 cp(vec2 c) { return (v_uv - c) * vec2(u_res.x / u_res.y, 1.0); }
float aspect() { return u_res.x / u_res.y; }
/** Card space that fits the card width on portrait cards (units: min(width, height)). */
float fitk() { return min(1.0, u_res.x / u_res.y); }
vec2 cpf(vec2 c) { return cp(c) / fitk(); }
/** One pixel in card-height units. */
float pxs() { return 1.0 / u_res.y; }
float sdSeg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a; vec2 ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
float sdBox(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
float line(float d, float w) { return smoothstep(w + pxs() * 1.5, w, d); }
vec3 tmap(vec3 c) { return 1.0 - exp(-max(c, 0.0)); }
// rgb is premultiplied; alpha is raised so emissive light never exceeds it. Dithered.
void outp(vec3 rgb, float a) {
  rgb = max(rgb, 0.0);
  a = clamp(max(a, max(rgb.r, max(rgb.g, rgb.b))), 0.0, 1.0);
  rgb += (hash(gl_FragCoord.xy + fract(u_time * 7.0) * 31.0) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(rgb, 0.0, a), a);
}
`

const T = `float t = mod(u_time, 600.0); float ti = min(u_time, 30.0);`

// ---------------------------------------------------------------- canvas helpers

const TAU = Math.PI * 2
const noop = () => {}
const none = () => base({ life: 0 })
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const rand = (a: number, b: number) => a + Math.random() * (b - a)
const irand = (a: number, b: number) => Math.floor(a + Math.random() * (b - a))
const lerp = (a: number, b: number, f: number) => a + (b - a) * f
const smooth = (a: number, b: number, x: number) => {
  const f = clamp((x - a) / (b - a), 0, 1)
  return f * f * (3 - 2 * f)
}
const INTRO = 3.6

interface Sim {
  layer?: 'over' | 'back'
  heavy?: boolean
  trail?: number
  /** Build or rebuild all state for a card of w × h (also on every new mount: replays the intro). */
  reset(w: number, h: number): void
  /** Advance by dt seconds (s = seconds since the card opened, k = intro intensity). */
  step(dt: number, s: number, k: number): void
  draw(c: CanvasRenderingContext2D, s: number, k: number): void
}

/** Wraps a closure simulation as a canvas Fx driven only by backdrop(); steps at most once per frame. */
/** Marks a simulation definition (its state lives in the closure of the perCard factory). */
const sim = (s: Sim) => s

/**
 * A closure simulation as a canvas Fx driven only by backdrop(). `make` builds a fresh closure per
 * canvas, so a card and a background showing the same effect each keep their own state.
 */
function perCard(make: () => Sim): Fx {
  const proto = make()
  const runs = new WeakMap<CanvasRenderingContext2D, { s: Sim; W: number; H: number; lastT: number; lastNow: number; lastReset: number }>()
  return {
    rate: 0,
    max: 0,
    spawn: none,
    draw: noop,
    layer: proto.layer ?? 'back',
    heavy: proto.heavy,
    trail: proto.trail,
    backdrop: (c, w, h, t, k) => {
      if (w <= 0 || h <= 0) return
      let r = runs.get(c)
      if (!r) {
        r = { s: make(), W: -1, H: -1, lastT: 0, lastNow: 0, lastReset: -1e9 }
        runs.set(c, r)
      }
      const now = performance.now()
      if (w !== r.W || h !== r.H) {
        r.W = w
        r.H = h
        r.s.reset(w, h)
        r.lastReset = now
      }
      // A freshly mounted card (its clock restarted): replay the intro.
      if (t < r.lastT && t < 400 && now - r.lastReset > 1500) {
        r.s.reset(w, h)
        r.lastReset = now
      }
      r.lastT = t
      const dt = Math.min(0.05, (now - r.lastNow) / 1000)
      if (dt > 0.003) {
        r.lastNow = now
        r.s.step(dt, t / 1000, k)
      }
      r.s.draw(c, t / 1000, k)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
      c.setLineDash([])
    },
  }
}

/** Soft round glow sprites, cached per color ("r,g,b"). */
const glowCache = new Map<string, HTMLCanvasElement>()
function glow(rgb: string): HTMLCanvasElement {
  let g = glowCache.get(rgb)
  if (g) return g
  g = document.createElement('canvas')
  g.width = g.height = 64
  const x = g.getContext('2d')!
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32)
  gr.addColorStop(0, `rgba(${rgb},1)`)
  gr.addColorStop(0.25, `rgba(${rgb},0.45)`)
  gr.addColorStop(0.6, `rgba(${rgb},0.1)`)
  gr.addColorStop(1, `rgba(${rgb},0)`)
  x.fillStyle = gr
  x.fillRect(0, 0, 64, 64)
  glowCache.set(rgb, g)
  return g
}
function blob(c: CanvasRenderingContext2D, g: HTMLCanvasElement, x: number, y: number, r: number) {
  c.drawImage(g, x - r, y - r, r * 2, r * 2)
}
function offscreen(w: number, h: number) {
  const cv = document.createElement('canvas')
  const dpr = Math.min(2, devicePixelRatio || 1)
  cv.width = Math.max(1, Math.round(w * dpr))
  cv.height = Math.max(1, Math.round(h * dpr))
  const x = cv.getContext('2d')!
  x.setTransform(dpr, 0, 0, dpr, 0, 0)
  return { cv, x }
}
/** Rounded rectangle path (CanvasRenderingContext2D.roundRect is missing in Safari 15). */
function rrect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.moveTo(x + r, y)
  c.arcTo(x + w, y, x + w, y + h, r)
  c.arcTo(x + w, y + h, x, y + h, r)
  c.arcTo(x, y + h, x, y, r)
  c.arcTo(x, y, x + w, y, r)
  c.closePath()
}
/** Dims a 'back' effect a little once the intro is over, so the card text stays readable. */
function dimIdle(c: CanvasRenderingContext2D, w: number, h: number, s: number, max = 0.3) {
  const a = s < INTRO ? 0 : Math.min(max, (s - INTRO) * max)
  if (a <= 0) return
  c.globalCompositeOperation = 'destination-out'
  c.globalAlpha = a
  c.fillStyle = '#000'
  c.fillRect(0, 0, w, h)
  c.globalCompositeOperation = 'source-over'
  c.globalAlpha = 1
}

// ================================================================ batch 1

// ---- Schweißroboter: two IK arms weld a seam, sparks bounce off the plate ----
function weldBots(): Sim {
  let W = 0
  let H = 0
  const N = 420
  const px = new Float32Array(N)
  const py = new Float32Array(N)
  const vx = new Float32Array(N)
  const vy = new Float32Array(N)
  const life = new Float32Array(N)
  let ni = 0
  const heat = new Float32Array(96)
  const arms = [
    { bx: 0, side: 1, ph: 0, tx: 0, ty: 0, on: false },
    { bx: 0, side: -1, ph: 2.1, tx: 0, ty: 0, on: false },
  ]
  let seamY = 0
  let x0 = 0
  let x1 = 0
  const hot = glow('255,200,120')
  const blue = glow('150,200,255')
  const ik = (bx: number, by: number, tx: number, ty: number, l1: number, l2: number, side: number) => {
    const dx = tx - bx
    const dy = ty - by
    const d = clamp(Math.hypot(dx, dy), Math.abs(l1 - l2) + 1, l1 + l2 - 1)
    const a = Math.atan2(dy, dx)
    const b = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1))
    const a1 = a - side * b
    return [bx + Math.cos(a1) * l1, by + Math.sin(a1) * l1]
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      seamY = h * 0.7
      x0 = w * 0.2
      x1 = w * 0.8
      arms[0].bx = w * 0.1
      arms[1].bx = w * 0.9
      life.fill(0)
      heat.fill(0)
    },
    step(dt, s) {
      const intro = s < INTRO
      for (let i = 0; i < heat.length; i++) heat[i] *= Math.exp(-dt * 0.45)
      for (const a of arms) {
        const sp = intro ? 1.2 : 0.55
        const u = 0.5 - 0.5 * Math.cos(s * sp + a.ph)
        a.tx = a.side > 0 ? lerp(W * 0.24, W * 0.5, u) : lerp(W * 0.76, W * 0.5, u)
        a.ty = seamY - 2
        a.on = intro ? s > 0.5 : Math.sin(s * 0.7 + a.ph * 1.7) > -0.1
        if (a.on) {
          const hb = Math.floor(((a.tx - x0) / (x1 - x0)) * heat.length)
          if (hb >= 0 && hb < heat.length) heat[hb] = Math.min(1.4, heat[hb] + dt * 6)
          const n = Math.round((intro ? 520 : 200) * dt + Math.random())
          for (let j = 0; j < n; j++) {
            const ang = rand(-Math.PI * 0.95, -Math.PI * 0.05)
            const v = rand(60, intro ? 380 : 260)
            px[ni] = a.tx
            py[ni] = a.ty
            vx[ni] = Math.cos(ang) * v
            vy[ni] = Math.sin(ang) * v
            life[ni] = rand(0.5, 1.4)
            ni = (ni + 1) % N
          }
        }
      }
      for (let i = 0; i < N; i++) {
        if (life[i] <= 0) continue
        life[i] -= dt
        vy[i] += 700 * dt
        px[i] += vx[i] * dt
        py[i] += vy[i] * dt
        if (py[i] > seamY && px[i] > x0 && px[i] < x1 && vy[i] > 0) {
          py[i] = seamY
          vy[i] *= -0.35
          vx[i] *= 0.7
        }
        if (py[i] > H + 10) life[i] = 0
      }
    },
    draw(c, s) {
      // workpiece
      const g = c.createLinearGradient(0, seamY, 0, seamY + 22)
      g.addColorStop(0, '#5b6470')
      g.addColorStop(0.2, '#3a4049')
      g.addColorStop(1, '#1d2127')
      c.fillStyle = g
      c.fillRect(x0, seamY, x1 - x0, 22)
      c.fillStyle = '#14171b'
      c.fillRect(x0 + 10, seamY + 22, x1 - x0 - 20, H - seamY)
      // hot seam
      const bw = (x1 - x0) / heat.length
      c.globalCompositeOperation = 'lighter'
      for (let i = 0; i < heat.length; i++) {
        const v = heat[i]
        if (v < 0.03) continue
        const r = Math.round(clamp(v * 400, 60, 255))
        const gg = Math.round(clamp((v - 0.4) * 300, 0, 230))
        const b = Math.round(clamp((v - 0.9) * 400, 0, 200))
        c.fillStyle = `rgb(${r},${gg},${b})`
        c.globalAlpha = Math.min(1, v)
        c.fillRect(x0 + i * bw, seamY - 1, bw + 0.5, 4)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      // arms
      const l1 = H * 0.4
      const l2 = H * 0.33
      const by = H + 4
      for (const a of arms) {
        const tipY = a.ty - 20
        const [ex, ey] = ik(a.bx, by, a.tx, tipY, l1, l2, a.side)
        c.lineCap = 'round'
        c.strokeStyle = '#111'
        c.lineWidth = 19
        c.beginPath()
        c.moveTo(a.bx, by)
        c.lineTo(ex, ey)
        c.lineTo(a.tx, tipY)
        c.stroke()
        c.strokeStyle = '#e48a1c'
        c.lineWidth = 15
        c.beginPath()
        c.moveTo(a.bx, by)
        c.lineTo(ex, ey)
        c.stroke()
        c.strokeStyle = '#f0a43a'
        c.lineWidth = 11
        c.beginPath()
        c.moveTo(ex, ey)
        c.lineTo(a.tx, tipY)
        c.stroke()
        c.strokeStyle = 'rgba(255,255,255,0.25)'
        c.lineWidth = 3
        c.beginPath()
        c.moveTo(a.bx - 4, by)
        c.lineTo(ex - 4, ey)
        c.stroke()
        // hose
        c.strokeStyle = '#2a2a2a'
        c.lineWidth = 2.5
        c.beginPath()
        c.moveTo(a.bx + a.side * 10, by)
        c.quadraticCurveTo(ex + a.side * 22, ey + 10, a.tx + a.side * 4, tipY)
        c.stroke()
        // torch
        c.strokeStyle = '#3c4148'
        c.lineWidth = 6
        c.beginPath()
        c.moveTo(a.tx, tipY)
        c.lineTo(a.tx, a.ty - 4)
        c.stroke()
        for (const [jx, jy, r] of [
          [a.bx, by, 14],
          [ex, ey, 10],
          [a.tx, tipY, 7],
        ]) {
          c.fillStyle = '#26292e'
          c.beginPath()
          c.arc(jx, jy, r, 0, TAU)
          c.fill()
          c.fillStyle = '#8a929c'
          c.beginPath()
          c.arc(jx, jy, r * 0.45, 0, TAU)
          c.fill()
        }
      }
      // sparks
      c.globalCompositeOperation = 'lighter'
      c.lineCap = 'round'
      for (let i = 0; i < N; i++) {
        const l = life[i]
        if (l <= 0) continue
        const f = clamp(l, 0, 1)
        c.strokeStyle = f > 0.7 ? '#fff6d8' : f > 0.35 ? '#ffc24a' : '#ff6a1a'
        c.globalAlpha = f
        c.lineWidth = 1.4
        c.beginPath()
        c.moveTo(px[i], py[i])
        c.lineTo(px[i] - vx[i] * 0.025, py[i] - vy[i] * 0.025)
        c.stroke()
      }
      // arcs
      for (const a of arms) {
        if (!a.on) continue
        const fl = 0.6 + 0.4 * Math.random()
        c.globalAlpha = 0.35 * fl
        blob(c, hot, a.tx, a.ty, 120)
        c.globalAlpha = fl
        blob(c, blue, a.tx, a.ty, 26)
        blob(c, hot, a.tx, a.ty, 12)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      dimIdle(c, W, H, s, 0.2)
    },
  })
}

// ---- Drohnenshow: a swarm of light drones lifts off and flies tech pictograms ----
function droneShow(): Sim {
  const N = 150
  let W = 0
  let H = 0
  const x = new Float32Array(N)
  const y = new Float32Array(N)
  const vx = new Float32Array(N)
  const vy = new Float32Array(N)
  const tx = new Float32Array(N)
  const ty = new Float32Array(N)
  const hue = new Float32Array(N)
  let shapes: number[][] = []
  let cur = -1
  let colors: number[] = []
  /** Distributes N points along polylines (each [x0,y0,x1,y1,…] in -1..1) by arc length. */
  const sample = (lines: number[][]) => {
    let total = 0
    const segs: [number, number, number, number, number][] = []
    for (const l of lines)
      for (let i = 0; i + 3 < l.length; i += 2) {
        const len = Math.hypot(l[i + 2] - l[i], l[i + 3] - l[i + 1])
        segs.push([l[i], l[i + 1], l[i + 2], l[i + 3], len])
        total += len
      }
    const out: number[] = []
    let si = 0
    let acc = 0
    for (let k = 0; k < N; k++) {
      const d = ((k + 0.5) / N) * total
      while (si < segs.length - 1 && acc + segs[si][4] < d) acc += segs[si++][4]
      const sg = segs[si]
      const f = sg[4] > 0 ? (d - acc) / sg[4] : 0
      out.push(lerp(sg[0], sg[2], f), lerp(sg[1], sg[3], f))
    }
    return out
  }
  const circle = (cx: number, cy: number, r: number, n = 40, a0 = 0, a1 = TAU, sx = 1) => {
    const l: number[] = []
    for (let i = 0; i <= n; i++) {
      const a = lerp(a0, a1, i / n)
      l.push(cx + Math.cos(a) * r * sx, cy + Math.sin(a) * r)
    }
    return l
  }
  const build = () => {
    const grid: number[] = []
    for (let i = 0; i < N; i++) grid.push(((i % 15) / 14) * 1.8 - 0.9, (Math.floor(i / 15) / 9) * 0.6 + 0.2)
    const gearL: number[] = []
    for (let i = 0; i <= 160; i++) {
      const a = (i / 160) * TAU
      const r = 0.72 + 0.14 * clamp(Math.cos(a * 10) * 2.5, -1, 1)
      gearL.push(Math.cos(a) * r, Math.sin(a) * r)
    }
    const gear = sample([gearL, gearL, circle(0, 0, 0.3)])
    const rocket = sample([
      [0, -0.95, 0.22, -0.55, 0.24, 0.45, 0.48, 0.75, 0.2, 0.62, 0.14, 0.8, -0.14, 0.8, -0.2, 0.62, -0.48, 0.75, -0.24, 0.45, -0.22, -0.55, 0, -0.95],
      circle(0, -0.2, 0.11, 16),
    ])
    const sat = sample([
      [-0.2, -0.2, 0.2, -0.2, 0.2, 0.2, -0.2, 0.2, -0.2, -0.2],
      [-0.95, -0.16, -0.32, -0.16, -0.32, 0.16, -0.95, 0.16, -0.95, -0.16],
      [0.95, -0.16, 0.32, -0.16, 0.32, 0.16, 0.95, 0.16, 0.95, -0.16],
      [-0.32, 0, -0.2, 0],
      [0.2, 0, 0.32, 0],
      [0, -0.2, 0, -0.45],
      circle(0, -0.55, 0.12, 12, Math.PI * 0.1, Math.PI * 0.9),
    ])
    const planet = sample([circle(0, 0, 0.46, 50), circle(0, 0, 0.92, 50, 0.2, Math.PI - 0.2, 1), circle(0, 0.0, 0.2, 10, Math.PI + 0.25, TAU - 0.25)])
    // planet ring as a flat ellipse
    for (let i = 0; i < N; i += 3) {
      const a = (i / N) * TAU
      planet[i * 2] = Math.cos(a) * 0.95
      planet[i * 2 + 1] = Math.sin(a) * 0.22
    }
    shapes = [grid, gear, rocket, sat, planet]
    colors = [200, 30, 10, 190, 280]
  }
  build()
  const sprites = new Map<number, HTMLCanvasElement>()
  const spr = (h: number) => {
    const key = Math.round(h / 10) * 10
    let g = sprites.get(key)
    if (!g) {
      const r = Math.round(Math.cos((key / 180) * Math.PI) * 60 + 180)
      const gg = Math.round(Math.cos(((key - 120) / 180) * Math.PI) * 60 + 180)
      const b = Math.round(Math.cos(((key - 240) / 180) * Math.PI) * 60 + 180)
      g = glow(`${clamp(r, 40, 255)},${clamp(gg, 40, 255)},${clamp(b, 40, 255)}`)
      sprites.set(key, g)
    }
    return g
  }
  const target = (si: number) => {
    const sh = shapes[si]
    const sc = Math.min(W * 0.4, H * 0.34)
    const cx = W / 2
    const cy = H * 0.44
    // shuffle assignment a little so drones cross paths
    for (let i = 0; i < N; i++) {
      tx[i] = cx + sh[i * 2] * sc
      ty[i] = cy + sh[i * 2 + 1] * sc
    }
    cur = si
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      for (let i = 0; i < N; i++) {
        x[i] = W * 0.1 + ((i % 30) / 29) * W * 0.8
        y[i] = H - 6 - Math.floor(i / 30) * 5
        vx[i] = vy[i] = 0
        hue[i] = 200
      }
      tx.set(x)
      ty.set(y)
      cur = -1
    },
    step(dt, s) {
      const si = s < 0.5 ? -1 : s < 2 ? 0 : s < INTRO + 1 ? 1 : 1 + (Math.floor((s - INTRO - 1) / 5.5) % (shapes.length - 1)) + 0
      const want = si < 0 ? -1 : si === 0 ? 0 : si >= shapes.length ? 1 : si
      if (want >= 0 && want !== cur) target(want)
      const col = cur >= 0 ? colors[cur] : 200
      const kk = 9
      const damp = 4.5
      for (let i = 0; i < N; i++) {
        const ax = (tx[i] - x[i]) * kk - vx[i] * damp + Math.sin(s * 2 + i) * 6
        const ay = (ty[i] - y[i]) * kk - vy[i] * damp + Math.cos(s * 1.7 + i * 1.3) * 6
        vx[i] += ax * dt
        vy[i] += ay * dt
        const v = Math.hypot(vx[i], vy[i])
        const mx = 260
        if (v > mx) {
          vx[i] *= mx / v
          vy[i] *= mx / v
        }
        x[i] += vx[i] * dt
        y[i] += vy[i] * dt
        hue[i] += (col + (i % 5) * 6 - hue[i]) * Math.min(1, dt * 2)
      }
    },
    draw(c, s) {
      c.globalCompositeOperation = 'lighter'
      for (let i = 0; i < N; i++) {
        const tw = 0.75 + 0.25 * Math.sin(s * 6 + i * 2.3)
        const sp = Math.min(1, Math.hypot(vx[i], vy[i]) / 200)
        c.globalAlpha = tw
        blob(c, spr(hue[i]), x[i], y[i], 12 + sp * 4)
        c.globalAlpha = 1
        c.fillStyle = '#fff'
        c.fillRect(x[i] - 1.2, y[i] - 1.2, 2.4, 2.4)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
    },
  })
}

// ---- Nixieröhren: six glowing tubes roll like a slot machine and lock to the clock ----
function nixie(): Sim {
  let W = 0
  let H = 0
  let tw = 0
  let th = 0
  let x0 = 0
  let y0 = 0
  let lit: HTMLCanvasElement[] = []
  let dark: HTMLCanvasElement | null = null
  let tube: HTMLCanvasElement | null = null
  const shown = new Float32Array(6)
  const prev = new Float32Array(6)
  const fadeT = new Float32Array(6)
  const orange = glow('255,120,30')
  const mk = () => {
    const fs = th * 0.62
    lit = []
    for (let d = 0; d < 10; d++) {
      const o = offscreen(tw, th)
      o.x.font = `300 ${fs}px "Courier New", monospace`
      o.x.textAlign = 'center'
      o.x.textBaseline = 'middle'
      o.x.lineWidth = 1.6
      o.x.shadowColor = 'rgba(255,110,20,1)'
      o.x.shadowBlur = 10
      o.x.strokeStyle = 'rgba(255,150,60,0.9)'
      o.x.strokeText(String(d), tw / 2, th * 0.5)
      o.x.shadowBlur = 3
      o.x.strokeStyle = '#ffe3b0'
      o.x.lineWidth = 1
      o.x.strokeText(String(d), tw / 2, th * 0.5)
      lit.push(o.cv)
    }
    const dk = offscreen(tw, th)
    dk.x.font = `300 ${fs}px "Courier New", monospace`
    dk.x.textAlign = 'center'
    dk.x.textBaseline = 'middle'
    dk.x.strokeStyle = 'rgba(150,110,80,0.16)'
    dk.x.lineWidth = 1
    for (let d = 0; d < 10; d++) dk.x.strokeText(String(d), tw / 2, th * 0.5)
    dark = dk.cv
    const tb = offscreen(tw, th)
    const x = tb.x
    const r = tw * 0.42
    x.beginPath()
    x.moveTo(tw * 0.08, th * 0.92)
    x.lineTo(tw * 0.08, r + 2)
    x.arc(tw / 2, r + 2, tw / 2 - tw * 0.08, Math.PI, 0)
    x.lineTo(tw * 0.92, th * 0.92)
    x.closePath()
    const g = x.createLinearGradient(0, 0, tw, 0)
    g.addColorStop(0, 'rgba(180,200,220,0.22)')
    g.addColorStop(0.18, 'rgba(255,255,255,0.08)')
    g.addColorStop(0.5, 'rgba(40,30,30,0.35)')
    g.addColorStop(0.82, 'rgba(255,255,255,0.06)')
    g.addColorStop(1, 'rgba(180,200,220,0.2)')
    x.fillStyle = g
    x.fill()
    x.strokeStyle = 'rgba(200,220,240,0.35)'
    x.lineWidth = 1
    x.stroke()
    // anode mesh
    x.save()
    x.clip()
    x.strokeStyle = 'rgba(160,140,120,0.1)'
    for (let yy = 0; yy < th; yy += 5) {
      x.beginPath()
      x.moveTo(0, yy)
      x.lineTo(tw, yy + 5)
      x.moveTo(tw, yy)
      x.lineTo(0, yy + 5)
      x.stroke()
    }
    x.restore()
    // socket
    x.fillStyle = '#1b1612'
    x.fillRect(tw * 0.04, th * 0.9, tw * 0.92, th * 0.1)
    x.fillStyle = '#4a3b2c'
    x.fillRect(tw * 0.04, th * 0.9, tw * 0.92, 2)
    tube = tb.cv
  }
  const digits = (s: number) => {
    const d = new Date()
    const str = String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0') + String(d.getSeconds()).padStart(2, '0')
    const out: number[] = []
    for (let i = 0; i < 6; i++) {
      let v = str.charCodeAt(i) - 48
      const lock = 1.0 + i * 0.38
      if (s < lock) v = Math.floor(s * 26 + i * 3) % 10
      // anti cathode-poisoning roll every 20 s
      const rp = (s - INTRO) % 20
      if (s > INTRO && rp > 18.6 && rp < 18.6 + 0.4 + i * 0.15) v = Math.floor(s * 30 + i * 7) % 10
      out.push(v)
    }
    return out
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      tw = Math.min(W * 0.12, 46)
      th = tw * 1.7
      const gap = tw * 0.12
      const sep = tw * 0.35
      const total = 6 * tw + 3 * gap + 2 * sep
      x0 = (W - total) / 2
      y0 = H * 0.6
      mk()
      shown.fill(-1)
    },
    step(dt, s) {
      const d = digits(s)
      for (let i = 0; i < 6; i++) {
        if (d[i] !== shown[i]) {
          prev[i] = shown[i]
          shown[i] = d[i]
          fadeT[i] = 0
        }
        fadeT[i] += dt
      }
    },
    draw(c, s) {
      if (!tube || !dark) return
      const gap = tw * 0.12
      const sep = tw * 0.35
      let x = x0
      const flick = 0.94 + 0.06 * Math.sin(s * 53) * Math.sin(s * 31)
      for (let i = 0; i < 6; i++) {
        c.drawImage(dark, x, y0, tw, th)
        c.globalCompositeOperation = 'lighter'
        const f = clamp(fadeT[i] / 0.08, 0, 1)
        if (prev[i] >= 0 && f < 1) {
          c.globalAlpha = (1 - f) * flick
          c.drawImage(lit[prev[i]], x, y0, tw, th)
        }
        if (shown[i] >= 0) {
          c.globalAlpha = f * flick
          c.drawImage(lit[shown[i]], x, y0, tw, th)
        }
        c.globalAlpha = 0.28 * flick * (s < INTRO ? 1.3 : 1)
        blob(c, orange, x + tw / 2, y0 + th * 0.5, tw * 1.1)
        c.globalAlpha = 1
        c.globalCompositeOperation = 'source-over'
        c.drawImage(tube, x, y0, tw, th)
        x += tw
        if (i === 1 || i === 3) {
          // colon bulbs
          const on = new Date().getMilliseconds() < 500 ? 1 : 0.25
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = on
          for (const fy of [0.38, 0.62]) {
            blob(c, orange, x + sep / 2, y0 + th * fy, 6)
            c.fillStyle = '#ffd2a0'
            c.beginPath()
            c.arc(x + sep / 2, y0 + th * fy, 1.6, 0, TAU)
            c.fill()
          }
          c.globalAlpha = 1
          c.globalCompositeOperation = 'source-over'
          x += sep
        } else if (i < 5) x += gap
      }
      // warm light spill onto the card
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = 0.12
      blob(c, orange, W / 2, y0 + th * 0.6, W * 0.45)
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
    },
  })
}

// ---- Vitalmonitor: ECG, pleth and breath sweep across; starts flat, gets a shock, then a rhythm ----
function vitals(): Sim {
  let W = 0
  let H = 0
  let cols = 0
  const bufs: Float32Array[] = []
  let head = 0
  let phase = 0
  let rphase = 0
  let hr = 0
  let shock = -1
  let beatFlash = 0
  const SPEED = 110
  const g = (x: number, m: number, s: number) => Math.exp(-((x - m) * (x - m)) / (2 * s * s))
  const ecg = (p: number) => 0.12 * g(p, 0.12, 0.025) - 0.12 * g(p, 0.21, 0.008) + 1.0 * g(p, 0.235, 0.009) - 0.28 * g(p, 0.26, 0.01) + 0.25 * g(p, 0.46, 0.045)
  const pleth = (p: number) => {
    const q = (p - 0.28 + 1) % 1
    return 0.9 * g(q, 0.12, 0.07) + 0.35 * g(q, 0.36, 0.08) - 0.25
  }
  const chans = [
    { color: '#4dff7a', glowc: '77,255,122', label: '♥', yf: 0.62 },
    { color: '#4de4ff', glowc: '77,228,255', label: 'SpO₂', yf: 0.77 },
    { color: '#ffd84d', glowc: '255,216,77', label: 'RESP', yf: 0.92 },
  ]
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      cols = Math.ceil(w)
      bufs.length = 0
      for (let i = 0; i < 3; i++) bufs.push(new Float32Array(cols).fill(NaN))
      head = 0
      phase = 0
      rphase = 0
      hr = 0
      shock = -1
    },
    step(dt, s) {
      const flat = s < 1.1
      if (!flat && shock < 0) shock = s
      const target = flat ? 0 : lerp(150, 72, smooth(1.2, 5, s))
      hr = flat ? 0 : target
      const p0 = phase
      const r0 = rphase
      phase += (dt * hr) / 60
      rphase += dt * 0.27
      if (Math.floor(phase) > Math.floor(p0)) beatFlash = 1
      beatFlash = Math.max(0, beatFlash - dt * 3)
      const nh = head + dt * SPEED
      const from = Math.floor(head)
      const to = Math.floor(nh)
      for (let cx = from; cx < to; cx++) {
        const f = (cx - head) / (nh - head)
        const p = lerp(p0, phase, clamp(f, 0, 1))
        const r = lerp(r0, rphase, clamp(f, 0, 1))
        const col = ((cx % cols) + cols) % cols
        const sh = shock >= 0 && s - shock < 0.12 ? 1.6 * Math.sin((s - shock) * 80) : 0
        bufs[0][col] = flat ? (Math.random() - 0.5) * 0.02 : ecg(p % 1) + sh
        bufs[1][col] = flat ? -0.25 : pleth(p % 1) * smooth(1.2, 2.2, s)
        bufs[2][col] = Math.sin(r * TAU) * 0.5 + 0.12 * Math.sin(r * TAU * 2)
        for (let b = 0; b < 3; b++) bufs[b][(col + 1) % cols] = NaN
        for (let b = 0; b < 3; b++) for (let gp = 2; gp < 14; gp++) bufs[b][(col + gp) % cols] = NaN
      }
      head = nh
    },
    draw(c, s) {
      const hc = (Math.floor(head) % cols + cols) % cols
      const amp = H * 0.05
      c.lineJoin = 'round'
      c.lineCap = 'round'
      for (let ch = 0; ch < 3; ch++) {
        const b = bufs[ch]
        const yb = H * chans[ch].yf
        // faint baseline grid
        c.strokeStyle = 'rgba(120,255,160,0.06)'
        c.lineWidth = 1
        c.beginPath()
        c.moveTo(0, yb)
        c.lineTo(W, yb)
        c.stroke()
        c.strokeStyle = chans[ch].color
        const CH = 8
        for (let x0 = 0; x0 < cols; x0 += CH) {
          const age = ((hc - x0 + cols) % cols) / cols
          c.globalAlpha = 0.25 + 0.75 * (1 - age)
          c.lineWidth = 1.7
          c.beginPath()
          let pen = false
          for (let x = x0; x <= Math.min(cols - 1, x0 + CH); x++) {
            const v = b[x]
            if (v !== v) {
              pen = false
              continue
            }
            const yy = yb - v * amp * (ch === 0 ? 1.4 : 1)
            if (pen) c.lineTo(x, yy)
            else c.moveTo(x, yy)
            pen = true
          }
          c.stroke()
        }
        c.globalAlpha = 1
        // write head dot
        const hv = b[(hc - 1 + cols) % cols]
        if (hv === hv) {
          c.globalCompositeOperation = 'lighter'
          blob(c, glow(chans[ch].glowc), hc, yb - hv * amp * (ch === 0 ? 1.4 : 1), 9)
          c.globalCompositeOperation = 'source-over'
        }
        // readout
        c.font = '600 12px ui-monospace, monospace'
        c.textAlign = 'right'
        c.fillStyle = chans[ch].color
        c.globalAlpha = 0.85
        const val = ch === 0 ? (hr > 0 ? String(Math.round(hr)) : '---') : ch === 1 ? (s > 2 ? String(97 + Math.round(Math.sin(s * 0.3))) : '--') : '16'
        c.fillText(`${chans[ch].label} ${val}`, W - 8, yb - amp * 1.15)
        c.globalAlpha = 1
      }
      if (beatFlash > 0) {
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = beatFlash * 0.6
        blob(c, glow('77,255,122'), W - 70, H * 0.62 - amp * 1.25, 12)
        c.globalAlpha = 1
        c.globalCompositeOperation = 'source-over'
      }
      if (shock >= 0 && s - shock < 0.5) {
        c.globalAlpha = (0.5 - (s - shock)) * 0.45
        c.fillStyle = '#d8ffe4'
        c.fillRect(0, 0, W, H)
        c.globalAlpha = 1
      }
    },
  })
}

// ---- Blaupause: a drafting machine draws technical drawings on blueprint paper ----
function blueprint(): Sim {
  type Prim = { pts: number[]; dash?: number[]; wd: number; len: number; at: number; text?: string; tx?: number; ty?: number }
  let W = 0
  let H = 0
  let paper: HTMLCanvasElement | null = null
  let prims: Prim[] = []
  let total = 0
  let design = 0
  let cycleStart = 0
  let drawDur = 5
  const pen = glow('200,230,255')
  const circ = (cx: number, cy: number, r: number, n = 48) => {
    const l: number[] = []
    for (let i = 0; i <= n; i++) l.push(cx + Math.cos((i / n) * TAU) * r, cy + Math.sin((i / n) * TAU) * r)
    return l
  }
  const make = (d: number) => {
    const S = Math.min(W, H) * 0.4
    const cx = W / 2
    const cy = H * 0.47
    const P: Prim[] = []
    const add = (pts: number[], wd = 1.3, dash?: number[]) => P.push({ pts: pts.map((v, i) => (i % 2 ? cy + v * S : cx + v * S)), wd, dash, len: 0, at: 0 })
    const txt = (s: string, x: number, y: number) => P.push({ pts: [cx + x * S, cy + y * S, cx + x * S + 0.01, cy + y * S], wd: 1, len: 0, at: 0, text: s, tx: cx + x * S, ty: cy + y * S })
    const dim = (x0: number, y0: number, x1: number, y1: number, s: string, off: number) => {
      const nx = -(y1 - y0)
      const ny = x1 - x0
      const nl = Math.hypot(nx, ny) || 1
      const ox = (nx / nl) * off
      const oy = (ny / nl) * off
      add([x0, y0, x0 + ox * 1.15, y0 + oy * 1.15], 0.7)
      add([x1, y1, x1 + ox * 1.15, y1 + oy * 1.15], 0.7)
      const ax = x0 + ox
      const ay = y0 + oy
      const bx = x1 + ox
      const by = y1 + oy
      add([ax, ay, bx, by], 0.8)
      const dx = (bx - ax) / Math.hypot(bx - ax, by - ay)
      const dy = (by - ay) / Math.hypot(bx - ax, by - ay)
      const a = 0.05
      add([ax + dx * a - dy * a * 0.35, ay + dy * a + dx * a * 0.35, ax, ay, ax + dx * a + dy * a * 0.35, ay + dy * a - dx * a * 0.35], 0.8)
      add([bx - dx * a - dy * a * 0.35, by - dy * a + dx * a * 0.35, bx, by, bx - dx * a + dy * a * 0.35, by - dy * a - dx * a * 0.35], 0.8)
      txt(s, (ax + bx) / 2 + ox * 0.5, (ay + by) / 2 + oy * 0.5)
    }
    const cl = [8, 3, 2, 3]
    if (d === 0) {
      // spur gear, front view
      add([-1.05, 0, 1.05, 0], 0.7, cl)
      add([0, -1.05, 0, 1.05], 0.7, cl)
      const g: number[] = []
      for (let i = 0; i <= 240; i++) {
        const a = (i / 240) * TAU
        const r = 0.78 + 0.1 * clamp(Math.cos(a * 16) * 2.2, -1, 1)
        g.push(Math.cos(a) * r, Math.sin(a) * r)
      }
      add(g, 1.5)
      add(circ(0, 0, 0.78), 0.6, [4, 4])
      add(circ(0, 0, 0.5), 1.2)
      add(circ(0, 0, 0.16), 1.4)
      add([-0.04, -0.16, -0.04, -0.22, 0.04, -0.22, 0.04, -0.16], 1.2)
      for (let i = 0; i < 6; i++) add(circ(Math.cos((i / 6) * TAU + 0.5) * 0.33, Math.sin((i / 6) * TAU + 0.5) * 0.33, 0.07, 20), 1)
      add(circ(0, 0, 0.33), 0.6, cl)
      dim(-0.88, 0.95, 0.88, 0.95, 'Ø 176', 0.04)
      dim(0, 0.16, 0, -0.16, 'Ø 32', 0.6)
      txt('z = 16   m = 5', 0.55, -0.98)
    } else if (d === 1) {
      // rocket, side view
      add([0, -1.05, 0, 1.08], 0.7, cl)
      add([0, -0.95, 0.12, -0.75, 0.18, -0.5, 0.18, 0.55, 0.36, 0.82, 0.36, 0.92, 0.18, 0.8, 0.12, 0.95, -0.12, 0.95, -0.18, 0.8, -0.36, 0.92, -0.36, 0.82, -0.18, 0.55, -0.18, -0.5, -0.12, -0.75, 0, -0.95], 1.5)
      add([-0.18, -0.5, 0.18, -0.5], 0.9)
      add([-0.18, 0.1, 0.18, 0.1], 0.9)
      add(circ(0, -0.28, 0.08, 24), 1.2)
      add([-0.1, 0.95, -0.14, 1.05, 0.14, 1.05, 0.1, 0.95], 1.2)
      for (let i = 0; i < 6; i++) add([-0.18, 0.18 + i * 0.06, -0.18 + 0.36, 0.18 + i * 0.06 - 0.36].map((v, j) => (j % 2 ? clamp(v, 0.12, 0.5) : v)), 0.5)
      dim(0.5, -0.95, 0.5, 1.05, 'H 2400', -0.15)
      dim(-0.36, 1.1, 0.36, 1.1, '720', 0.02)
      txt('STUFE 2', -0.52, -0.2)
      add([-0.42, -0.18, -0.2, -0.18], 0.6)
    } else {
      // flange with bolt circle, plus section view
      add([-1.05, 0, 0.45, 0], 0.7, cl)
      add([-0.3, -0.8, -0.3, 0.8], 0.7, cl)
      add(circ(-0.3, 0, 0.68, 60), 1.5)
      add(circ(-0.3, 0, 0.3, 40), 1.5)
      add(circ(-0.3, 0, 0.5, 50), 0.6, cl)
      for (let i = 0; i < 8; i++) add(circ(-0.3 + Math.cos((i / 8) * TAU) * 0.5, Math.sin((i / 8) * TAU) * 0.5, 0.06, 16), 1.1)
      add([0.6, -0.68, 0.78, -0.68, 0.78, -0.3, 1.0, -0.3, 1.0, 0.3, 0.78, 0.3, 0.78, 0.68, 0.6, 0.68, 0.6, -0.68], 1.5)
      for (let i = 0; i < 9; i++) add([0.6, -0.66 + i * 0.15, 0.78, -0.66 + i * 0.15 - 0.18].map((v, j) => (j % 2 ? clamp(v, -0.68, 0.68) : v)), 0.5)
      add([0.55, 0, 1.05, 0], 0.7, cl)
      dim(-0.98, 0.78, 0.38, 0.78, 'Ø 136', 0.03)
      txt('8× M6', -0.3, -0.8)
      txt('SCHNITT A-A', 0.8, -0.8)
    }
    let acc = 0
    for (const p of P) {
      let l = 0
      for (let i = 0; i + 3 < p.pts.length; i += 2) l += Math.hypot(p.pts[i + 2] - p.pts[i], p.pts[i + 3] - p.pts[i + 1])
      p.len = p.text ? 30 : l
      p.at = acc
      acc += p.len + 12
    }
    prims = P
    total = acc
  }
  const partial = (c: CanvasRenderingContext2D, pts: number[], upto: number) => {
    c.beginPath()
    c.moveTo(pts[0], pts[1])
    let acc = 0
    let ex = pts[0]
    let ey = pts[1]
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const l = Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1])
      if (acc + l >= upto) {
        const f = l > 0 ? (upto - acc) / l : 0
        ex = lerp(pts[i], pts[i + 2], f)
        ey = lerp(pts[i + 1], pts[i + 3], f)
        c.lineTo(ex, ey)
        c.stroke()
        return [ex, ey]
      }
      acc += l
      c.lineTo(pts[i + 2], pts[i + 3])
      ex = pts[i + 2]
      ey = pts[i + 3]
    }
    c.stroke()
    return [ex, ey]
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      const o = offscreen(w, h)
      const x = o.x
      const g = x.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.75)
      g.addColorStop(0, 'rgba(22,70,140,0.92)')
      g.addColorStop(1, 'rgba(8,30,70,0.95)')
      x.fillStyle = g
      x.fillRect(0, 0, w, h)
      x.lineWidth = 1
      for (let gx = 0; gx < w; gx += 10) {
        x.strokeStyle = gx % 50 === 0 ? 'rgba(170,210,255,0.14)' : 'rgba(170,210,255,0.06)'
        x.beginPath()
        x.moveTo(gx + 0.5, 0)
        x.lineTo(gx + 0.5, h)
        x.stroke()
      }
      for (let gy = 0; gy < h; gy += 10) {
        x.strokeStyle = gy % 50 === 0 ? 'rgba(170,210,255,0.14)' : 'rgba(170,210,255,0.06)'
        x.beginPath()
        x.moveTo(0, gy + 0.5)
        x.lineTo(w, gy + 0.5)
        x.stroke()
      }
      x.strokeStyle = 'rgba(200,225,255,0.4)'
      x.strokeRect(6.5, 6.5, w - 13, h - 13)
      x.strokeRect(w - 128.5, h - 34.5, 122, 28)
      x.font = '600 9px ui-monospace, monospace'
      x.fillStyle = 'rgba(210,230,255,0.55)'
      x.fillText('LUMEN-WERK  M 1:2', w - 123, h - 22)
      x.fillText('GEPR. ✓   BL. 1/3', w - 123, h - 11)
      paper = o.cv
      design = irand(0, 3)
      make(design)
      cycleStart = 0
      drawDur = 4.2
    },
    step(_dt, s) {
      const cyc = drawDur + 3.5
      if (s - cycleStart > cyc + 0.8) {
        cycleStart = s
        design = (design + 1) % 3
        drawDur = 8
        make(design)
      }
    },
    draw(c, s) {
      if (!paper) return
      c.globalAlpha = clamp(s * 2.5, 0, 1)
      c.drawImage(paper, 0, 0, W, H)
      const ls = s - cycleStart
      const prog = smooth(0, drawDur, ls) * total
      const fadeOut = 1 - clamp((ls - drawDur - 3.5) / 0.8, 0, 1)
      c.strokeStyle = '#eaf4ff'
      c.fillStyle = '#eaf4ff'
      c.lineCap = 'round'
      c.lineJoin = 'round'
      let tipX = -1
      let tipY = -1
      for (const p of prims) {
        if (prog <= p.at) break
        const u = Math.min(p.len, prog - p.at)
        c.globalAlpha = 0.82 * fadeOut
        c.lineWidth = p.wd
        if (p.text) {
          c.globalAlpha = 0.82 * fadeOut * (u / p.len)
          c.font = '600 10px ui-monospace, monospace'
          c.textAlign = 'center'
          c.fillText(p.text, p.tx!, p.ty! + 3)
          continue
        }
        c.setLineDash(p.dash ?? [])
        const e = partial(c, p.pts, u)
        if (u < p.len) {
          tipX = e[0]
          tipY = e[1]
        }
      }
      c.setLineDash([])
      if (tipX >= 0) {
        // drafting machine arms through the pen
        c.globalAlpha = 0.18
        c.strokeStyle = '#cfe6ff'
        c.lineWidth = 1
        c.beginPath()
        c.moveTo(0, tipY)
        c.lineTo(W, tipY)
        c.moveTo(tipX, 0)
        c.lineTo(tipX, H)
        c.stroke()
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = 0.9
        blob(c, pen, tipX, tipY, 10)
        c.globalCompositeOperation = 'source-over'
      }
      c.globalAlpha = 1
      dimIdle(c, W, H, s, 0.18)
    },
  })
}

// ================================================================ batch 2

// ---- Fließband: boxes ride a conveyor, get stamped by a press and scanned ----
function conveyor(): Sim {
  let W = 0
  let H = 0
  let beltY = 0
  let belt = 0
  type Box = { x: number; w: number; h: number; stamped: number; hue: number; scanned: number }
  let boxes: Box[] = []
  let nextBox = 0
  let pressT = -10
  let pressBox: Box | null = null
  const N = 160
  const sx = new Float32Array(N)
  const sy = new Float32Array(N)
  const svx = new Float32Array(N)
  const svy = new Float32Array(N)
  const sl = new Float32Array(N)
  let si = 0
  const amber = glow('255,190,80')
  const green = glow('80,255,140')
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      beltY = h * 0.84
      boxes = []
      nextBox = 0
      pressT = -10
      sl.fill(0)
    },
    step(dt, s) {
      const intro = s < INTRO
      const v = intro ? 120 : 55
      belt += v * dt
      nextBox -= dt
      if (nextBox <= 0) {
        const bw = rand(30, 44)
        boxes.push({ x: -bw, w: bw, h: bw * rand(0.65, 0.9), stamped: 0, hue: irand(0, 4), scanned: 0 })
        nextBox = (intro ? 0.55 : 1.6) + Math.random() * 0.4
      }
      const px = W * 0.42
      for (const b of boxes) {
        const cx = b.x + b.w / 2
        // pause under the press
        const under = Math.abs(cx - px) < 2 && !b.stamped
        if (under && !pressBox) {
          pressBox = b
          pressT = s
        }
        if (pressBox === b) {
          const ps = s - pressT
          if (ps > 0.22 && !b.stamped) {
            b.stamped = 1
            for (let j = 0; j < 22; j++) {
              sx[si] = cx + rand(-b.w / 2, b.w / 2)
              sy[si] = beltY - b.h
              const a = rand(-Math.PI, 0)
              const sp = rand(60, 220)
              svx[si] = Math.cos(a) * sp
              svy[si] = Math.sin(a) * sp
              sl[si] = rand(0.3, 0.8)
              si = (si + 1) % N
            }
          }
          if (ps > 0.55) pressBox = null
          else continue
        }
        b.x += v * dt
        if (b.stamped && Math.abs(cx - W * 0.75) < 20) b.scanned = Math.min(1, b.scanned + dt * 3)
      }
      boxes = boxes.filter((b) => b.x < W + 10)
      for (let i = 0; i < N; i++) {
        if (sl[i] <= 0) continue
        sl[i] -= dt
        svy[i] += 600 * dt
        sx[i] += svx[i] * dt
        sy[i] += svy[i] * dt
      }
    },
    draw(c, s) {
      const ph = s - pressT
      // frame / legs
      c.fillStyle = '#1b1f26'
      for (let x = 20; x < W; x += 70) c.fillRect(x, beltY + 12, 6, H - beltY)
      // belt
      c.fillStyle = '#23272e'
      c.fillRect(0, beltY, W, 12)
      c.strokeStyle = '#3a404a'
      c.lineWidth = 2
      const off = belt % 14
      c.beginPath()
      for (let x = -off; x < W; x += 14) {
        c.moveTo(x, beltY + 1)
        c.lineTo(x + 6, beltY + 1)
      }
      c.stroke()
      // rollers
      const rr = 5.5
      for (let x = rr; x < W; x += 24) {
        c.fillStyle = '#596270'
        c.beginPath()
        c.arc(x, beltY + 6, rr, 0, TAU)
        c.fill()
        const a = belt / rr
        c.strokeStyle = '#2a2f36'
        c.lineWidth = 1.5
        c.beginPath()
        c.moveTo(x + Math.cos(a) * rr, beltY + 6 + Math.sin(a) * rr)
        c.lineTo(x - Math.cos(a) * rr, beltY + 6 - Math.sin(a) * rr)
        c.stroke()
      }
      // boxes
      const hues = ['#b98a52', '#a67845', '#c29a62', '#9e7448']
      for (const b of boxes) {
        const y = beltY - b.h
        c.fillStyle = hues[b.hue]
        c.fillRect(b.x, y, b.w, b.h)
        c.fillStyle = 'rgba(0,0,0,0.18)'
        c.fillRect(b.x + b.w * 0.7, y, b.w * 0.3, b.h)
        c.fillStyle = 'rgba(255,255,255,0.12)'
        c.fillRect(b.x, y, b.w, 3)
        if (b.stamped) {
          c.fillStyle = '#d9c9a0'
          c.fillRect(b.x + b.w * 0.42, y, b.w * 0.16, b.h)
          c.fillStyle = '#e8ecef'
          c.fillRect(b.x + b.w * 0.12, y + b.h * 0.35, b.w * 0.24, b.h * 0.3)
          c.fillStyle = '#222'
          for (let k = 0; k < 4; k++) c.fillRect(b.x + b.w * 0.14 + k * 2.2, y + b.h * 0.4, 1, b.h * 0.18)
        }
        if (b.scanned > 0) {
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = b.scanned * 0.7
          blob(c, green, b.x + b.w * 0.88, y + 6, 6)
          c.globalAlpha = 1
          c.globalCompositeOperation = 'source-over'
        }
      }
      // press
      const px = W * 0.42
      const ext = ph < 0.22 ? smooth(0, 0.22, ph) : ph < 0.55 ? 1 - smooth(0.3, 0.55, ph) : 0
      const top = beltY - 118
      const headY = top + 34 + ext * 46
      c.fillStyle = '#2a3038'
      c.fillRect(px - 34, top - 6, 68, 22)
      c.fillStyle = '#ffbf3a'
      for (let k = 0; k < 6; k++) {
        c.beginPath()
        c.moveTo(px - 34 + k * 12, top + 16)
        c.lineTo(px - 28 + k * 12, top + 16)
        c.lineTo(px - 34 + k * 12 + 12, top - 6)
        c.lineTo(px - 40 + k * 12 + 12, top - 6)
        c.fill()
      }
      c.fillStyle = '#9aa3ad'
      c.fillRect(px - 5, top + 16, 10, headY - top - 16)
      c.fillStyle = '#4a525c'
      c.fillRect(px - 26, headY, 52, 12)
      c.fillStyle = '#c9d1da'
      c.fillRect(px - 26, headY, 52, 2)
      // scanner arch
      const ax = W * 0.75
      c.strokeStyle = '#2e353f'
      c.lineWidth = 6
      c.beginPath()
      c.moveTo(ax - 28, beltY)
      c.lineTo(ax - 28, beltY - 74)
      c.lineTo(ax + 28, beltY - 74)
      c.lineTo(ax + 28, beltY)
      c.stroke()
      c.globalCompositeOperation = 'lighter'
      const scanY = beltY - 70 + (Math.sin(s * 5) * 0.5 + 0.5) * 66
      c.fillStyle = 'rgba(80,255,140,0.12)'
      c.fillRect(ax - 25, beltY - 70, 50, 70)
      c.strokeStyle = 'rgba(120,255,170,0.9)'
      c.lineWidth = 1.5
      c.beginPath()
      c.moveTo(ax - 25, scanY)
      c.lineTo(ax + 25, scanY)
      c.stroke()
      // stamp flash and sparks
      if (ph > 0.2 && ph < 0.45) {
        c.globalAlpha = 1 - (ph - 0.2) / 0.25
        blob(c, amber, px, headY + 12, 60)
      }
      c.globalAlpha = 1
      for (let i = 0; i < N; i++) {
        if (sl[i] <= 0) continue
        c.globalAlpha = Math.min(1, sl[i] * 2)
        c.fillStyle = '#ffd27a'
        c.fillRect(sx[i] - 1, sy[i] - 1, 2, 2)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
    },
  })
}

// ---- Datenpakete: a server network boots node by node, then packets race along the links ----
function packets(): Sim {
  type Node = { x: number; y: number; d: number; pulse: number; boot: number }
  type Link = { a: number; b: number; len: number; cx: number; cy: number; at: number }
  let nodes: Node[] = []
  let links: Link[] = []
  type Pk = { l: number; f: number; dir: number; v: number; col: string; g: HTMLCanvasElement }
  let pks: Pk[] = []
  const cols: [string, string][] = [
    ['#4de4ff', '77,228,255'],
    ['#ff5ad1', '255,90,209'],
    ['#ffd84d', '255,216,77'],
    ['#7dff6a', '125,255,106'],
  ]
  const ptOn = (l: Link, f: number) => {
    const A = nodes[l.a]
    const B = nodes[l.b]
    const u = 1 - f
    return [u * u * A.x + 2 * u * f * l.cx + f * f * B.x, u * u * A.y + 2 * u * f * l.cy + f * f * B.y]
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      nodes = []
      const n = 16
      let tries = 0
      while (nodes.length < n && tries++ < 800) {
        const x = rand(18, w - 18)
        const y = rand(18, h - 18)
        if (nodes.some((o) => Math.hypot(o.x - x, o.y - y) < Math.min(w, h) * 0.17)) continue
        nodes.push({ x, y, d: 99, pulse: 0, boot: 1e9 })
      }
      links = []
      for (let i = 0; i < nodes.length; i++) {
        const near = nodes
          .map((o, j) => ({ j, d: Math.hypot(o.x - nodes[i].x, o.y - nodes[i].y) }))
          .filter((o) => o.j !== i)
          .sort((a, b) => a.d - b.d)
          .slice(0, 3)
        for (const o of near) {
          if (links.some((l) => (l.a === i && l.b === o.j) || (l.a === o.j && l.b === i))) continue
          const mx = (nodes[i].x + nodes[o.j].x) / 2
          const my = (nodes[i].y + nodes[o.j].y) / 2
          const k = rand(-0.18, 0.18)
          links.push({ a: i, b: o.j, len: o.d, cx: mx - (nodes[o.j].y - nodes[i].y) * k, cy: my + (nodes[o.j].x - nodes[i].x) * k, at: 0 })
        }
      }
      // BFS from the node nearest to the centre: boot order
      let root = 0
      let best = 1e9
      nodes.forEach((o, i) => {
        const d = Math.hypot(o.x - w / 2, o.y - h * 0.6)
        if (d < best) {
          best = d
          root = i
        }
      })
      nodes[root].d = 0
      const q = [root]
      while (q.length) {
        const i = q.shift()!
        for (const l of links) {
          const j = l.a === i ? l.b : l.b === i ? l.a : -1
          if (j >= 0 && nodes[j].d > nodes[i].d + 1) {
            nodes[j].d = nodes[i].d + 1
            q.push(j)
          }
        }
      }
      for (const o of nodes) o.boot = 0.3 + Math.min(o.d, 8) * 0.38
      for (const l of links) l.at = Math.min(nodes[l.a].boot, nodes[l.b].boot)
      pks = []
    },
    step(dt, s) {
      const intro = s < INTRO
      const rate = intro ? 26 : 5
      if (Math.random() < rate * dt) {
        const live = links.filter((l) => s > Math.max(nodes[l.a].boot, nodes[l.b].boot))
        if (live.length) {
          const l = live[irand(0, live.length)]
          const li = links.indexOf(l)
          const cc = cols[irand(0, cols.length)]
          const dir = Math.random() < 0.5 ? 1 : -1
          pks.push({ l: li, f: dir > 0 ? 0 : 1, dir, v: rand(120, 220) / l.len, col: cc[0], g: glow(cc[1]) })
        }
      }
      for (const p of pks) {
        p.f += p.dir * p.v * dt
        if (p.f > 1 || p.f < 0) {
          const l = links[p.l]
          const ni = p.dir > 0 ? l.b : l.a
          nodes[ni].pulse = 1
          // hop on with some probability
          const outs = links.map((o, i) => ({ o, i })).filter(({ o, i }) => i !== p.l && (o.a === ni || o.b === ni))
          if (outs.length && Math.random() < 0.6) {
            const nx = outs[irand(0, outs.length)]
            p.l = nx.i
            p.dir = nx.o.a === ni ? 1 : -1
            p.f = p.dir > 0 ? 0 : 1
            p.v = rand(120, 220) / nx.o.len
          } else p.f = -99
        }
      }
      pks = pks.filter((p) => p.f > -50)
      for (const o of nodes) o.pulse = Math.max(0, o.pulse - dt * 2.5)
    },
    draw(c, s) {
      c.lineWidth = 1
      for (const l of links) {
        const grow = clamp((s - l.at) / 0.45, 0, 1)
        if (grow <= 0) continue
        c.strokeStyle = 'rgba(110,160,255,0.28)'
        c.beginPath()
        const A = nodes[l.a]
        c.moveTo(A.x, A.y)
        const steps = 14
        for (let k = 1; k <= steps * grow; k++) {
          const [x, y] = ptOn(l, k / steps)
          c.lineTo(x, y)
        }
        c.stroke()
      }
      c.globalCompositeOperation = 'lighter'
      for (const p of pks) {
        const l = links[p.l]
        for (let k = 0; k < 6; k++) {
          const f = p.f - p.dir * k * 0.03
          if (f < 0 || f > 1) continue
          const [x, y] = ptOn(l, f)
          c.globalAlpha = (1 - k / 6) * 0.8
          c.fillStyle = p.col
          const sz = 3.2 - k * 0.4
          c.fillRect(x - sz / 2, y - sz / 2, sz, sz)
        }
        const [x, y] = ptOn(l, clamp(p.f, 0, 1))
        c.globalAlpha = 0.8
        blob(c, p.g, x, y, 9)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      for (const o of nodes) {
        const b = clamp((s - o.boot) / 0.3, 0, 1)
        if (b <= 0) continue
        c.globalAlpha = b
        c.fillStyle = '#141a26'
        c.strokeStyle = 'rgba(140,180,255,0.6)'
        c.lineWidth = 1
        c.beginPath()
        rrect(c, o.x - 8, o.y - 6, 16, 12, 2)
        c.fill()
        c.stroke()
        c.fillStyle = Math.sin(s * 9 + o.x) > 0 ? '#7dff6a' : '#2f6b2a'
        c.fillRect(o.x - 5, o.y - 2, 2, 2)
        c.fillStyle = '#4de4ff'
        c.fillRect(o.x - 1, o.y - 2, 6, 1)
        c.fillRect(o.x - 1, o.y + 1, 6, 1)
        if (o.pulse > 0 || b < 1) {
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = Math.max(o.pulse, 1 - b) * 0.8
          blob(c, glow('120,190,255'), o.x, o.y, 22)
          c.strokeStyle = `rgba(150,200,255,${Math.max(o.pulse, 1 - b) * 0.6})`
          c.beginPath()
          c.arc(o.x, o.y, 10 + (1 - o.pulse) * 14, 0, TAU)
          c.stroke()
          c.globalCompositeOperation = 'source-over'
        }
      }
      c.globalAlpha = 1
    },
  })
}

// ---- 3D-Drucker: a printer builds a vase layer by layer, glows, then starts the next one ----
function printer3d(): Sim {
  let W = 0
  let H = 0
  let shape = 0
  let start = 0
  let layers = 0
  const LAYERS = 64
  const fils = [
    ['#ff7a3d', '255,122,61'],
    ['#4de4ff', '77,228,255'],
    ['#b46dff', '180,109,255'],
    ['#7dff6a', '125,255,106'],
  ]
  let fil = 0
  const prof = (f: number) => {
    // radius profile 0..1 of the object at height fraction f
    if (shape === 0) return 0.55 + 0.35 * Math.sin(f * Math.PI * 1.1 + 0.3) - 0.15 * f
    if (shape === 1) return 0.35 + 0.5 * Math.abs(Math.sin(f * Math.PI * 2.2)) * (1 - f * 0.4)
    return 0.8 - 0.6 * f + 0.1 * Math.sin(f * 30)
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      shape = irand(0, 3)
      fil = irand(0, fils.length)
      start = 0
      layers = 0
    },
    step(_dt, s) {
      const dur = s < INTRO ? 3.2 : 9
      const ls = s - start
      layers = Math.min(LAYERS, (ls / dur) * LAYERS)
      if (ls > dur + 3.5) {
        start = s
        shape = (shape + 1) % 3
        fil = (fil + 1) % fils.length
        layers = 0
      }
    },
    draw(c, s) {
      const cx = W / 2
      const bedY = H * 0.88
      const R = Math.min(W * 0.26, 80)
      const hgt = H * 0.36
      const lh = hgt / LAYERS
      const ls = s - start
      const dur = s < INTRO ? 3.2 : 9
      const fade = 1 - clamp((ls - dur - 2.7) / 0.8, 0, 1)
      // frame
      c.strokeStyle = '#3a414c'
      c.lineWidth = 5
      c.beginPath()
      c.moveTo(cx - R * 1.6, bedY + 8)
      c.lineTo(cx - R * 1.6, bedY - hgt - 50)
      c.lineTo(cx + R * 1.6, bedY - hgt - 50)
      c.lineTo(cx + R * 1.6, bedY + 8)
      c.stroke()
      // bed
      c.fillStyle = '#2a2f37'
      c.beginPath()
      c.ellipse(cx, bedY + 4, R * 1.4, R * 0.32, 0, 0, TAU)
      c.fill()
      c.fillStyle = '#1a1e24'
      c.beginPath()
      c.ellipse(cx, bedY, R * 1.4, R * 0.32, 0, 0, TAU)
      c.fill()
      c.strokeStyle = 'rgba(255,255,255,0.06)'
      c.lineWidth = 1
      for (let k = -3; k <= 3; k++) {
        c.beginPath()
        c.moveTo(cx + k * R * 0.38, bedY - R * 0.3 * Math.sqrt(1 - (k / 3.7) ** 2))
        c.lineTo(cx + k * R * 0.38, bedY + R * 0.3 * Math.sqrt(1 - (k / 3.7) ** 2))
        c.stroke()
      }
      const [fc, fg] = fils[fil]
      const n = Math.floor(layers)
      c.globalAlpha = fade
      // back halves first, then front halves (painter's order per layer from bottom)
      for (let i = 0; i < n; i++) {
        const f = i / LAYERS
        const r = prof(f) * R
        const y = bedY - i * lh
        c.fillStyle = fc
        c.globalAlpha = fade * 0.55
        c.beginPath()
        c.ellipse(cx, y, r, r * 0.3, 0, Math.PI, TAU)
        c.lineWidth = lh + 0.6
        c.strokeStyle = fc
        c.stroke()
        c.globalAlpha = fade
        c.lineWidth = lh + 0.6
        c.strokeStyle = i % 2 ? fc : shade(fc)
        c.beginPath()
        c.ellipse(cx, y, r, r * 0.3, 0, 0, Math.PI)
        c.stroke()
      }
      // current partial layer + nozzle
      const done = layers >= LAYERS
      const frac = layers - n
      const f = n / LAYERS
      const r = prof(f) * R
      const y = bedY - n * lh
      const ang = frac * TAU
      const nx = cx + Math.cos(ang) * r
      const ny = y + Math.sin(ang) * r * 0.3
      if (!done) {
        c.strokeStyle = fc
        c.lineWidth = lh + 0.6
        c.beginPath()
        c.ellipse(cx, y, r, r * 0.3, 0, 0, ang)
        c.stroke()
      }
      c.globalAlpha = 1
      const gy = done ? bedY - hgt - 30 : ny - 18
      const gx = done ? cx : nx
      // gantry rail + carriage
      c.fillStyle = '#4b5360'
      c.fillRect(cx - R * 1.6, gy - 14, R * 3.2, 5)
      c.fillStyle = '#2a2f37'
      c.fillRect(gx - 10, gy - 18, 20, 14)
      c.fillStyle = '#c9a35a'
      c.beginPath()
      c.moveTo(gx - 4, gy - 4)
      c.lineTo(gx + 4, gy - 4)
      c.lineTo(gx, gy + 4)
      c.fill()
      if (!done) {
        c.globalCompositeOperation = 'lighter'
        blob(c, glow(fg), gx, gy + 5, 12)
        c.globalCompositeOperation = 'source-over'
      } else if (fade > 0) {
        // finished: a soft glow sweeps up the object
        const sy = bedY - ((ls - dur) / 1.5) * hgt
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = 0.5 * fade
        blob(c, glow(fg), cx, sy, R * 0.9)
        c.globalAlpha = 1
        c.globalCompositeOperation = 'source-over'
      }
    },
  })
}
function shade(hex: string) {
  const v = parseInt(hex.slice(1), 16)
  const r = Math.round(((v >> 16) & 255) * 0.78)
  const g = Math.round(((v >> 8) & 255) * 0.78)
  const b = Math.round((v & 255) * 0.78)
  return `rgb(${r},${g},${b})`
}

// ---- Teilchenkollision: an event display, collisions spray curved tracks into the calorimeter ----
function collider(): Sim {
  let W = 0
  let H = 0
  let cx = 0
  let cy = 0
  let R = 0
  type Tr = { r: number; a0: number; q: number; len: number; col: string; mu: boolean }
  let tracks: Tr[] = []
  let ev = -10
  let nextEv = 0.5
  const cells = new Float32Array(48)
  let det: HTMLCanvasElement | null = null
  const cols = ['#ffd84d', '#4de4ff', '#ff6a6a', '#7dff6a', '#ffffff', '#ff9a3c']
  const fire = (s: number, big: boolean) => {
    ev = s
    tracks = []
    const n = big ? irand(34, 46) : irand(14, 26)
    const jet = Math.random() * TAU
    for (let i = 0; i < n; i++) {
      const a0 = Math.random() < 0.5 ? jet + rand(-0.5, 0.5) : Math.random() < 0.5 ? jet + Math.PI + rand(-0.5, 0.5) : rand(0, TAU)
      const mu = Math.random() < 0.08
      tracks.push({ r: R * (mu ? rand(3, 8) : rand(0.25, 2.5)), a0, q: Math.random() < 0.5 ? 1 : -1, len: mu ? R * 1.05 : R * rand(0.45, 0.72), col: mu ? '#ff4040' : cols[irand(0, cols.length)], mu })
      const ci = Math.floor(((((a0 % TAU) + TAU) % TAU) / TAU) * cells.length)
      cells[ci] = Math.min(1.5, cells[ci] + rand(0.3, 0.9))
    }
  }
  const at = (t: Tr, d: number) => {
    // arc of radius t.r starting at the vertex tangent to a0, curving with charge q
    const th = (d / t.r) * t.q
    const a = t.a0
    const x = (Math.sin(a + th) - Math.sin(a)) * t.r * t.q
    const y = -(Math.cos(a + th) - Math.cos(a)) * t.r * t.q
    return [cx + x, cy + y]
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      cx = w / 2
      cy = h * 0.58
      R = Math.min(w, h) * 0.42
      cells.fill(0)
      ev = -10
      nextEv = 0.5
      const o = offscreen(w, h)
      const x = o.x
      x.translate(cx, cy)
      x.strokeStyle = 'rgba(140,170,220,0.16)'
      x.lineWidth = 1
      for (let k = 1; k <= 5; k++) {
        x.beginPath()
        x.arc(0, 0, R * 0.12 * k, 0, TAU)
        x.stroke()
      }
      x.strokeStyle = 'rgba(140,170,220,0.22)'
      for (let i = 0; i < 48; i++) {
        const a = (i / 48) * TAU
        x.beginPath()
        x.moveTo(Math.cos(a) * R * 0.72, Math.sin(a) * R * 0.72)
        x.lineTo(Math.cos(a) * R * 0.92, Math.sin(a) * R * 0.92)
        x.stroke()
      }
      x.beginPath()
      x.arc(0, 0, R * 0.72, 0, TAU)
      x.arc(0, 0, R * 0.92, 0, TAU)
      x.stroke()
      x.strokeStyle = 'rgba(255,110,110,0.18)'
      x.setLineDash([6, 4])
      x.beginPath()
      x.arc(0, 0, R * 1.02, 0, TAU)
      x.stroke()
      x.setLineDash([])
      det = o.cv
    },
    step(dt, s) {
      if (s > nextEv) {
        fire(s, s < 2)
        nextEv = s + (s < INTRO ? 1.1 : rand(2.4, 3.6))
      }
      for (let i = 0; i < cells.length; i++) cells[i] *= Math.exp(-dt * 0.9)
    },
    draw(c, s) {
      if (det) c.drawImage(det, 0, 0, W, H)
      const es = s - ev
      const grow = clamp(es / 0.45, 0, 1)
      const fade = 1 - clamp((es - 1.4) / 1.0, 0, 1)
      c.globalCompositeOperation = 'lighter'
      // calorimeter towers
      for (let i = 0; i < cells.length; i++) {
        const e = cells[i]
        if (e < 0.03) continue
        const a0 = (i / cells.length) * TAU
        const a1 = ((i + 1) / cells.length) * TAU
        const r0 = R * 0.72
        const r1 = r0 + R * 0.2 * Math.min(1, e) + R * 0.12 * Math.max(0, e - 1)
        c.fillStyle = e > 0.8 ? 'rgba(255,90,60,0.7)' : 'rgba(255,200,60,0.55)'
        c.globalAlpha = Math.min(1, e)
        c.beginPath()
        c.arc(cx, cy, r0, a0, a1)
        c.arc(cx, cy, r1, a1, a0, true)
        c.closePath()
        c.fill()
      }
      // tracks
      if (fade > 0) {
        c.lineWidth = 1.3
        for (const t of tracks) {
          const L = t.len * grow
          c.globalAlpha = fade * 0.9
          c.strokeStyle = t.col
          c.beginPath()
          const n = 18
          for (let k = 0; k <= n; k++) {
            const [x, y] = at(t, (k / n) * L)
            if (k === 0) c.moveTo(x, y)
            else c.lineTo(x, y)
          }
          c.stroke()
          if (grow < 1) {
            const [x, y] = at(t, L)
            c.fillStyle = '#fff'
            c.fillRect(x - 1, y - 1, 2, 2)
          }
        }
        // vertex flash
        c.globalAlpha = (1 - clamp(es / 0.6, 0, 1)) * 0.9
        blob(c, glow('255,240,200'), cx, cy, 40)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
    },
  })
}

// ================================================================ batch 3

// ---- Morsefunk: a telegraph key taps messages, a lamp flashes, ink marks run along a paper tape ----
const MORSE: Record<string, string> = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....', I: '..', J: '.---', K: '-.-', L: '.-..', M: '--',
  N: '-.', O: '---', P: '.--.', Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-', Y: '-.--', Z: '--..',
}
function morse(): Sim {
  let W = 0
  let H = 0
  type Ev = { t0: number; t1: number }
  let plan: { on: Ev[]; letters: { t: number; ch: string }[]; end: number } = { on: [], letters: [], end: 0 }
  let marks: { x0: number; x1: number }[] = []
  let shown: { x: number; ch: string }[] = []
  let planStart = 0
  let li = 0
  const words = ['LUMEN', 'HALLO', 'CQ CQ', 'GG', 'SOS', 'ONLINE', 'FUNK']
  let wi = 0
  let tapeX = 0
  let prevOn = false
  const lampG = glow('255,200,90')
  const build = (word: string, unit: number) => {
    const on: Ev[] = []
    const letters: { t: number; ch: string }[] = []
    let tt = 0
    for (const ch of word) {
      if (ch === ' ') {
        tt += unit * 4
        continue
      }
      const code = MORSE[ch] ?? ''
      const ls = tt
      for (const sym of code) {
        const d = sym === '.' ? unit : unit * 3
        on.push({ t0: tt, t1: tt + d })
        tt += d + unit
      }
      letters.push({ t: tt, ch })
      void ls
      tt += unit * 2
    }
    return { on, letters, end: tt + unit * 8 }
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      wi = irand(0, words.length)
      plan = build(words[wi], 0.07)
      planStart = 0.4
      li = 0
      marks = []
      shown = []
      tapeX = 0
    },
    step(dt, s) {
      const speed = s < INTRO ? 70 : 42
      tapeX += speed * dt
      const ps = s - planStart
      if (ps > plan.end) {
        wi = (wi + 1) % words.length
        plan = build(words[wi], s < INTRO ? 0.07 : 0.11)
        planStart = s
        li = 0
      }
      const on = ps >= 0 && plan.on.some((e) => ps >= e.t0 && ps < e.t1)
      const px = W * 0.78
      if (on && !prevOn) marks.push({ x0: tapeX, x1: tapeX })
      if (on && marks.length) marks[marks.length - 1].x1 = tapeX
      prevOn = on
      while (li < plan.letters.length && ps >= plan.letters[li].t) {
        shown.push({ x: tapeX, ch: plan.letters[li].ch })
        li++
      }
      marks = marks.filter((m) => px - (tapeX - m.x1) > -10)
      shown = shown.filter((m) => px - (tapeX - m.x) > -20)
    },
    draw(c, s) {
      const ty = H * 0.8
      const px = W * 0.78
      const on = prevOn
      // tape
      c.fillStyle = 'rgba(232,220,192,0.88)'
      c.fillRect(0, ty - 9, px + 6, 18)
      c.fillStyle = 'rgba(0,0,0,0.12)'
      c.fillRect(0, ty + 6, px + 6, 3)
      c.fillStyle = '#1c3d8a'
      for (const m of marks) {
        const x1 = px - (tapeX - m.x0)
        const x0 = px - (tapeX - m.x1)
        c.fillRect(x0, ty - 2.5, Math.max(3, x1 - x0), 5)
      }
      c.font = '700 13px ui-monospace, monospace'
      c.textAlign = 'center'
      c.fillStyle = 'rgba(255,230,180,0.9)'
      for (const l of shown) c.fillText(l.ch, px - (tapeX - l.x) - 20, ty + 26)
      // printer housing
      c.fillStyle = '#2b2a2e'
      rrect(c, px, ty - 26, 52, 44, 4)
      c.fill()
      c.fillStyle = '#b08a3e'
      c.fillRect(px + 6, ty - 20, 40, 4)
      c.fillStyle = '#151417'
      c.fillRect(px - 2, ty - 10, 6, 20)
      // lamp
      const lx = px + 26
      const ly = ty - 44
      c.fillStyle = on ? '#fff1c2' : '#5a4a2a'
      c.beginPath()
      c.arc(lx, ly, 8, 0, TAU)
      c.fill()
      c.fillStyle = '#333'
      c.fillRect(lx - 5, ly + 7, 10, 10)
      if (on) {
        c.globalCompositeOperation = 'lighter'
        blob(c, lampG, lx, ly, 46)
        c.globalAlpha = 0.18
        blob(c, lampG, lx, ly, 160)
        c.globalAlpha = 1
        c.globalCompositeOperation = 'source-over'
      }
      // key (lever) below the printer
      const kx = W * 0.62
      const ky = H * 0.94
      c.fillStyle = '#3a2a1c'
      rrect(c, kx - 40, ky - 4, 80, 10, 3)
      c.fill()
      const ang = on ? 0.08 : -0.02
      c.save()
      c.translate(kx + 30, ky - 6)
      c.rotate(ang)
      c.fillStyle = '#c9a04a'
      c.fillRect(-62, -3, 64, 5)
      c.fillStyle = '#111'
      c.beginPath()
      c.ellipse(-62, -4, 9, 5, 0, 0, TAU)
      c.fill()
      c.restore()
      c.fillStyle = '#c9a04a'
      c.beginPath()
      c.arc(kx + 30, ky - 6, 4, 0, TAU)
      c.fill()
      void s
    },
  })
}

// ---- Robo-Gesicht: a big LED face boots up, looks around, blinks and pulls faces ----
function roboFace(): Sim {
  let W = 0
  let H = 0
  let mood = 'open'
  let moodUntil = 0
  let nextBlink = 2
  let gx = 0
  let gy = 0
  let tgx = 0
  let tgy = 0
  let nextLook = 0
  let talkUntil = 0
  const eye = (x: number, y: number, m: string, px: number, py: number) => {
    if (m === 'blink') return y === 0 && Math.abs(x) <= 3 ? 1 : 0
    if (m === 'happy') {
      const d = Math.hypot(x, y - 1.5)
      return y <= 1 && Math.abs(d - 3) < 0.75 ? 1 : 0
    }
    if (m === 'heart') {
      const a = x / 3.6
      const b = -y / 3.6 + 0.25
      const v = (a * a + b * b - 1) ** 3 - a * a * b * b * b
      return v < 0 ? 1 : 0
    }
    if (m === 'wow') {
      const d = Math.hypot(x, y)
      return d < 4.4 && d > 2.6 ? 1 : 0
    }
    const d = Math.hypot(x, y * 0.9)
    if (d > 4.1) return 0
    const pd = Math.hypot(x - px, y - py)
    return pd < 1.6 ? 0.15 : 1
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      mood = 'open'
      moodUntil = 0
      nextBlink = 2.6
      nextLook = 1.5
    },
    step(dt, s) {
      if (s < INTRO) {
        mood = s < 1.3 ? 'open' : s < 2.1 ? 'wow' : s < 3.4 ? 'happy' : 'open'
      } else {
        if (s > moodUntil && mood !== 'open') mood = 'open'
        if (s > nextBlink && mood === 'open') {
          mood = 'blink'
          moodUntil = s + 0.14
          nextBlink = s + rand(2.5, 5)
        }
        if (mood === 'open' && Math.random() < dt * 0.08) {
          mood = Math.random() < 0.5 ? 'happy' : Math.random() < 0.5 ? 'heart' : 'wow'
          moodUntil = s + 1.6
        }
        if (Math.random() < dt * 0.12) talkUntil = s + rand(1, 2.2)
      }
      if (s > nextLook) {
        tgx = rand(-1.8, 1.8)
        tgy = rand(-1.4, 1.4)
        nextLook = s + rand(0.8, 2.2)
      }
      gx += (tgx - gx) * Math.min(1, dt * 10)
      gy += (tgy - gy) * Math.min(1, dt * 10)
    },
    draw(c, s) {
      const fw = Math.min(W * 0.86, H * 0.7)
      const pitch = fw / 30
      const cx = W / 2
      const cy = H * 0.72
      const r = pitch * 0.36
      // visor
      c.fillStyle = 'rgba(6,14,22,0.82)'
      c.beginPath()
      rrect(c, cx - fw / 2, cy - pitch * 7.5, fw, pitch * 15, pitch * 3)
      c.fill()
      c.strokeStyle = 'rgba(90,200,255,0.35)'
      c.lineWidth = 1.5
      c.stroke()
      const boot = clamp(s / 1.1, 0, 1)
      const bootRow = boot * 16 - 8
      const lit = 'rgba(110,230,255,1)'
      const off = 'rgba(60,120,150,0.12)'
      const dots = (ox: number, oy: number, nx: number, ny: number, fn: (x: number, y: number) => number) => {
        for (let j = -ny; j <= ny; j++)
          for (let i = -nx; i <= nx; i++) {
            const x = cx + (ox + i) * pitch
            const y = cy + (oy + j) * pitch
            let v = fn(i, j)
            if (oy + j > bootRow) v = 0
            if (Math.abs(oy + j - bootRow) < 0.6 && boot < 1) v = 1
            c.fillStyle = v > 0.5 ? lit : v > 0 ? 'rgba(110,230,255,0.25)' : off
            c.beginPath()
            c.arc(x, y, r, 0, TAU)
            c.fill()
          }
      }
      dots(-7, -2, 4, 4, (x, y) => eye(x, y, mood, gx, gy))
      dots(7, -2, 4, 4, (x, y) => eye(x, y, mood, gx, gy))
      const talking = s < talkUntil
      dots(0, 4.5, 7, 1, (x, y) => {
        if (talking) {
          const hgt = Math.abs(Math.sin(s * 14 + x * 1.3) * Math.sin(s * 6 + x * 0.4)) * 1.6
          return Math.abs(y) <= hgt ? 1 : 0
        }
        const smile = mood === 'happy' || mood === 'heart' ? 1 : mood === 'wow' ? -1 : 0.4
        if (mood === 'wow') return Math.hypot(x * 0.9, y) < 1.5 && Math.hypot(x * 0.9, y) > 0.5 ? 1 : 0
        const yy = Math.round(-smile * (1 - (x * x) / 30))
        return y === yy && Math.abs(x) <= 5 ? 1 : 0
      })
      // glow
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = 0.12
      blob(c, glow('110,230,255'), cx, cy, fw * 0.6)
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      // antenna
      c.strokeStyle = 'rgba(150,170,190,0.7)'
      c.lineWidth = 2
      c.beginPath()
      c.moveTo(cx, cy - pitch * 7.5)
      c.lineTo(cx, cy - pitch * 10.5)
      c.stroke()
      const bl = Math.sin(s * 4) > 0
      c.fillStyle = bl ? '#ff5050' : '#5a1a1a'
      c.beginPath()
      c.arc(cx, cy - pitch * 11, pitch * 0.7, 0, TAU)
      c.fill()
      if (bl) {
        c.globalCompositeOperation = 'lighter'
        blob(c, glow('255,80,80'), cx, cy - pitch * 11, pitch * 3)
        c.globalCompositeOperation = 'source-over'
      }
    },
  })
}

// ---- Neuronales Netz: activations flow forward through a layered net, errors pulse back ----
function neuralNet(): Sim {
  const sizes = [3, 6, 8, 6, 2]
  let nodes: { x: number; y: number; l: number; a: number }[] = []
  let edges: { i: number; j: number; w: number; l: number }[] = []
  let passStart = 0
  let passN = 0
  const LAY = 0.32
  const runPass = () => {
    for (const n of nodes) if (n.l === 0) n.a = rand(-1, 1)
    for (let l = 1; l < sizes.length; l++) {
      for (const n of nodes) {
        if (n.l !== l) continue
        let sum = 0
        const ni = nodes.indexOf(n)
        for (const e of edges) if (e.j === ni) sum += e.w * nodes[e.i].a
        n.a = Math.tanh(sum * 1.4)
      }
    }
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      nodes = []
      edges = []
      const L = sizes.length
      for (let l = 0; l < L; l++) {
        const x = w * (0.1 + (0.8 * l) / (L - 1))
        for (let k = 0; k < sizes[l]; k++) {
          const span = h * 0.5 * (sizes[l] / 8)
          const y = h * 0.66 + (sizes[l] === 1 ? 0 : (k / (sizes[l] - 1) - 0.5) * span)
          nodes.push({ x, y, l, a: 0 })
        }
      }
      for (let i = 0; i < nodes.length; i++)
        for (let j = 0; j < nodes.length; j++) if (nodes[j].l === nodes[i].l + 1) edges.push({ i, j, w: rand(-1, 1), l: nodes[i].l })
      passStart = 0.2
      passN = 0
      runPass()
    },
    step(_dt, s) {
      const per = s < INTRO ? 1.1 : 2.6
      if (s - passStart > per + (passN % 3 === 2 ? 1.6 : 0)) {
        passStart = s
        passN++
        if (passN % 3 === 0) for (const e of edges) e.w = clamp(e.w + rand(-0.25, 0.25), -1, 1)
        runPass()
      }
    },
    draw(c, s) {
      const ps = s - passStart
      const L = sizes.length
      const back = passN % 3 === 2 && ps > LAY * L
      const bs = ps - LAY * L
      c.lineWidth = 1
      for (const e of edges) {
        const A = nodes[e.i]
        const B = nodes[e.j]
        const str = Math.abs(e.w)
        c.strokeStyle = e.w > 0 ? `rgba(80,220,255,${0.05 + 0.18 * str})` : `rgba(255,90,200,${0.05 + 0.18 * str})`
        c.beginPath()
        c.moveTo(A.x, A.y)
        c.lineTo(B.x, B.y)
        c.stroke()
      }
      c.globalCompositeOperation = 'lighter'
      for (const e of edges) {
        const A = nodes[e.i]
        const B = nodes[e.j]
        let f = (ps - e.l * LAY) / LAY
        let col = e.w > 0 ? '#7fe8ff' : '#ff7ad8'
        if (back) {
          f = 1 - (bs - (L - 2 - e.l) * LAY * 0.7) / (LAY * 0.7)
          col = '#ff5a3c'
        }
        if (f <= 0 || f >= 1) continue
        const sig = back ? 0.6 : Math.abs(e.w * A.a)
        if (sig < 0.08) continue
        const x = lerp(A.x, B.x, f)
        const y = lerp(A.y, B.y, f)
        c.globalAlpha = Math.min(1, sig * 1.3)
        c.fillStyle = col
        c.fillRect(x - 1.5, y - 1.5, 3, 3)
      }
      c.globalAlpha = 1
      for (const n of nodes) {
        const litT = (ps - n.l * LAY) / LAY
        const lit = clamp(litT, 0, 1) * Math.abs(n.a)
        const r = 6
        c.globalCompositeOperation = 'source-over'
        c.fillStyle = '#0c1220'
        c.strokeStyle = 'rgba(150,200,255,0.55)'
        c.beginPath()
        c.arc(n.x, n.y, r, 0, TAU)
        c.fill()
        c.stroke()
        if (lit > 0.02) {
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = lit
          const g = n.a > 0 ? glow('90,220,255') : glow('255,90,200')
          blob(c, g, n.x, n.y, 16 + (n.l === L - 1 ? 10 : 0))
          c.fillStyle = n.a > 0 ? '#bff4ff' : '#ffc4ee'
          c.beginPath()
          c.arc(n.x, n.y, r * 0.6, 0, TAU)
          c.fill()
          c.globalAlpha = 1
        }
      }
      c.globalCompositeOperation = 'source-over'
    },
  })
}

// ---- Windkanal: smoke streaks in exact potential flow (Joukowski) around a pitching airfoil ----
function windTunnel(): Sim {
  let W = 0
  let H = 0
  const N = 1800
  const zx = new Float32Array(N)
  const zy = new Float32Array(N)
  const age = new Float32Array(N)
  const spd = new Float32Array(N)
  let ni = 0
  let alpha = 0.1
  const z0x = -0.09
  const z0y = 0.1
  const R0 = Math.hypot(1 - z0x, z0y)
  const beta = Math.asin(z0y / R0)
  let sc = 1
  let ox = 0
  let oy = 0
  let foil: number[] = []
  let U = 1
  /** Velocity (u, v) at z, or null inside the airfoil. */
  const vel = (x: number, y: number): [number, number] | null => {
    // ζ = (z ± sqrt(z² − 4)) / 2, the branch outside the circle
    const ax = x * x - y * y - 4
    const ay = 2 * x * y
    const m = Math.sqrt(Math.hypot(ax, ay))
    const ang = Math.atan2(ay, ax) / 2
    const sx = m * Math.cos(ang)
    const sy = m * Math.sin(ang)
    let zx1 = (x + sx) / 2
    let zy1 = (y + sy) / 2
    if (Math.hypot(zx1 - z0x, zy1 - z0y) < R0) {
      zx1 = (x - sx) / 2
      zy1 = (y - sy) / 2
      if (Math.hypot(zx1 - z0x, zy1 - z0y) < R0) return null
    }
    const dx = zx1 - z0x
    const dy = zy1 - z0y
    const d2 = dx * dx + dy * dy
    const G = 4 * Math.PI * U * R0 * Math.sin(alpha + beta)
    // 1/(ζ-ζ0) and 1/(ζ-ζ0)²
    const ix = dx / d2
    const iy = -dy / d2
    const i2x = ix * ix - iy * iy
    const i2y = 2 * ix * iy
    const ca = Math.cos(alpha)
    const sa = Math.sin(alpha)
    // dF/dζ = U(e^{-iα} − e^{iα} R0² /(ζ−ζ0)²) + iΓ/(2π(ζ−ζ0))
    let fx = U * ca - U * R0 * R0 * (ca * i2x - sa * i2y)
    let fy = -U * sa - U * R0 * R0 * (ca * i2y + sa * i2x)
    fx += (-G / (2 * Math.PI)) * iy
    fy += (G / (2 * Math.PI)) * ix
    // J = 1 − 1/ζ²
    const q2 = zx1 * zx1 + zy1 * zy1
    const jx0 = zx1 / q2
    const jy0 = -zy1 / q2
    const jx = 1 - (jx0 * jx0 - jy0 * jy0)
    const jy = -(2 * jx0 * jy0)
    const jm = jx * jx + jy * jy
    if (jm < 1e-4) return [U, 0]
    const wx = (fx * jx + fy * jy) / jm
    const wy = (fy * jx - fx * jy) / jm
    return [wx, -wy]
  }
  return sim({
    layer: 'back',
    heavy: true,
    trail: 0.14,
    reset(w, h) {
      W = w
      H = h
      sc = w / 5.6
      ox = w / 2
      oy = h * 0.7
      age.fill(-1)
    },
    step(dt, s) {
      U = s < INTRO ? 3 : 1.6
      alpha = (s < INTRO ? lerp(-0.1, 0.18, smooth(0, 3, s)) : 0.12 + 0.13 * Math.sin((s - INTRO) * 0.35))
      const rows = 26
      const rate = s < INTRO ? 9 : 5
      for (let r = 0; r < rows; r++) {
        if (Math.random() > rate * dt * 0.9) continue
        zx[ni] = -ox / sc - 0.35
        zy[ni] = ((r + Math.random()) / rows - 0.5) * (H / sc) * 1.35 - (oy - H / 2) / sc
        age[ni] = 0
        ni = (ni + 1) % N
      }
      for (let i = 0; i < N; i++) {
        if (age[i] < 0) continue
        const v = vel(zx[i], -zy[i])
        if (!v) {
          age[i] = -1
          continue
        }
        spd[i] = Math.hypot(v[0], v[1]) / U
        zx[i] += v[0] * dt
        zy[i] -= v[1] * dt
        age[i] += dt
        if (zx[i] * sc + ox > W + 40 || age[i] > 12) age[i] = -1
      }
      // airfoil outline
      foil = []
      const ca = Math.cos(-alpha)
      const sa = Math.sin(-alpha)
      void ca
      void sa
      for (let k = 0; k <= 72; k++) {
        const th = (k / 72) * TAU
        const zxx = z0x + R0 * Math.cos(th)
        const zyy = z0y + R0 * Math.sin(th)
        const q2 = zxx * zxx + zyy * zyy
        foil.push(zxx + zxx / q2, -(zyy - zyy / q2))
      }
    },
    draw(c) {
      // the flow is computed in a frame where the free stream comes in at angle α; draw rotated by α
      c.save()
      c.translate(ox, oy)
      c.rotate(alpha)
      c.globalCompositeOperation = 'lighter'
      for (let i = 0; i < N; i++) {
        if (age[i] < 0) continue
        const sp = spd[i] || 1
        const hue = clamp((sp - 0.6) / 1.2, 0, 1)
        const r = Math.round(lerp(60, 255, hue))
        const g = Math.round(lerp(170, 120, hue))
        const b = Math.round(lerp(255, 60, hue))
        c.fillStyle = `rgb(${r},${g},${b})`
        c.globalAlpha = Math.min(1, age[i] * 2) * 0.75
        c.fillRect(zx[i] * sc - 1, zy[i] * sc - 1, 2, 2)
      }
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      c.beginPath()
      for (let k = 0; k < foil.length; k += 2) {
        const x = foil[k] * sc
        const y = foil[k + 1] * sc
        if (k === 0) c.moveTo(x, y)
        else c.lineTo(x, y)
      }
      c.closePath()
      const g = c.createLinearGradient(0, -sc * 0.3, 0, sc * 0.3)
      g.addColorStop(0, '#c9d2dc')
      g.addColorStop(0.5, '#6b7684')
      g.addColorStop(1, '#2e353e')
      c.fillStyle = g
      c.fill()
      c.strokeStyle = 'rgba(255,255,255,0.5)'
      c.lineWidth = 1
      c.stroke()
      c.restore()
      void W
    },
  })
}

// ---- LiDAR-Scan: a spinning sensor paints a 3D point cloud of a street scene, coloured by height ----
function lidar(): Sim {
  let W = 0
  let H = 0
  let P: Float32Array = new Float32Array(0)
  let n = 0
  const buckets: number[][] = Array.from({ length: 32 }, () => [])
  const COLS = ['#3050ff', '#2aa0ff', '#20e0d0', '#50ff70', '#c8ff40', '#ffd030', '#ff8020', '#ff3030']
  const build = () => {
    const pts: number[] = []
    const add = (x: number, y: number, z: number) => pts.push(x, y, z, Math.atan2(z, x))
    const boxes: [number, number, number, number, number][] = [
      [0.55, 0.3, 0.22, 0.3, 0.5],
      [-0.6, -0.2, 0.25, 0.35, 0.7],
      [0.1, -0.7, 0.3, 0.15, 0.35],
      [-0.25, 0.55, 0.12, 0.25, 0.14],
    ]
    const inBox = (x: number, z: number) => boxes.some(([bx, bz, sx, sz]) => Math.abs(x - bx) < sx && Math.abs(z - bz) < sz)
    for (let ring = 1; ring <= 16; ring++) {
      const r = ring * 0.065
      const k = Math.round(30 + ring * 4)
      for (let i = 0; i < k; i++) {
        const a = (i / k) * TAU
        const x = Math.cos(a) * r
        const z = Math.sin(a) * r
        if (!inBox(x, z)) add(x, (Math.random() - 0.5) * 0.004, z)
      }
    }
    for (const [bx, bz, sx, sz, hy] of boxes) {
      for (let i = 0; i < 140; i++) {
        const f = Math.random()
        const y = Math.random() * hy
        const side = irand(0, 4)
        const x = side < 2 ? bx + (side ? sx : -sx) : bx + (f * 2 - 1) * sx
        const z = side >= 2 ? bz + (side === 2 ? sz : -sz) : bz + (f * 2 - 1) * sz
        add(x, Math.round(y * 30) / 30, z)
      }
    }
    // trees
    for (const [tx, tz] of [
      [0.75, -0.45],
      [-0.85, 0.5],
    ]) {
      for (let i = 0; i < 18; i++) add(tx, i * 0.015, tz)
      for (let i = 0; i < 90; i++) {
        const u = rand(0, TAU)
        const v = Math.acos(rand(-1, 1))
        const r = 0.12 * Math.cbrt(Math.random()) + 0.05
        add(tx + Math.sin(v) * Math.cos(u) * r, 0.35 + Math.cos(v) * r, tz + Math.sin(v) * Math.sin(u) * r)
      }
    }
    P = new Float32Array(pts)
    n = pts.length / 4
  }
  return sim({
    layer: 'back',
    heavy: true,
    reset(w, h) {
      W = w
      H = h
      build()
    },
    step() {},
    draw(c, s) {
      const sweep = s * (s < INTRO ? 5 : 3.2)
      const yaw = s * 0.18 + 0.6
      const pitch = lerp(1.25, 0.55, smooth(0, 2.5, s))
      const cy = Math.cos(yaw)
      const sy = Math.sin(yaw)
      const cp = Math.cos(pitch)
      const sp = Math.sin(pitch)
      const f = Math.min(W, H) * lerp(0.7, 1.05, smooth(0, 2.5, s))
      const ox = W / 2
      const oy = H * 0.68
      const camD = 2.4
      const alphas = [0.25, 0.5, 0.8, 1]
      for (let i = 0; i < buckets.length; i++) buckets[i].length = 0
      for (let i = 0; i < n; i++) {
        const x = P[i * 4]
        const y = P[i * 4 + 1]
        const z = P[i * 4 + 2]
        const a = P[i * 4 + 3]
        let lag = (sweep - a) % TAU
        if (lag < 0) lag += TAU
        if (sweep < TAU && (a + TAU) % TAU > sweep) continue
        const br = 0.3 + 0.7 * Math.exp(-lag * 0.9)
        // rotate
        const rx = x * cy - z * sy
        const rz = x * sy + z * cy
        const ry2 = y * cp - rz * sp
        const rz2 = y * sp + rz * cp
        const d = camD + rz2
        if (d < 0.2) continue
        const X = ox + (rx / d) * f
        const Y = oy - (ry2 / d) * f
        const ci = Math.min(COLS.length - 1, Math.floor(y * 11 + 0.3))
        const ai = br > 0.85 ? 3 : br > 0.6 ? 2 : br > 0.4 ? 1 : 0
        const sz = ai === 3 ? 2.2 : 1.6
        buckets[ci * 4 + ai].push(X - sz / 2, Y - sz / 2, sz)
      }
      for (let ci = 0; ci < COLS.length; ci++)
        for (let ai = 0; ai < 4; ai++) {
          c.globalAlpha = alphas[ai]
          c.fillStyle = COLS[ci]
          const bk = buckets[ci * 4 + ai]
          for (let j = 0; j < bk.length; j += 3) c.fillRect(bk[j], bk[j + 1], bk[j + 2], bk[j + 2])
        }
      // sensor and its beam on the ground
      const ba = sweep % TAU
      const bx = Math.cos(ba) * 1.1
      const bz = Math.sin(ba) * 1.1
      const prj = (x: number, y: number, z: number) => {
        const rx = x * cy - z * sy
        const rz = x * sy + z * cy
        const ry2 = y * cp - rz * sp
        const rz2 = y * sp + rz * cp
        const d = camD + rz2
        return [ox + (rx / d) * f, oy - (ry2 / d) * f]
      }
      const [sx0, sy0] = prj(0, 0.03, 0)
      const [sx1, sy1] = prj(bx, 0, bz)
      c.globalAlpha = 0.5
      c.strokeStyle = '#7fd0ff'
      c.lineWidth = 1
      c.beginPath()
      c.moveTo(sx0, sy0)
      c.lineTo(sx1, sy1)
      c.stroke()
      c.globalAlpha = 1
      c.globalCompositeOperation = 'lighter'
      blob(c, glow('130,210,255'), sx0, sy0, 12)
      c.globalCompositeOperation = 'source-over'
    },
  })
}

// ================================================================ batch 4

// ---- Kontrollpult: a console powers up row by row; gauges swing, buttons chase, switches flip ----
function controlPanel(): Sim {
  let x0 = 0
  let y0 = 0
  let pw = 0
  let ph = 0
  const COLS = 12
  const ROWS = 3
  const NB = COLS * ROWS
  const lit = new Float32Array(NB)
  const goal = new Float32Array(NB)
  const col = new Uint8Array(NB)
  const gv = new Float32Array(3)
  const gvel = new Float32Array(3)
  const gGoal = new Float32Array(3)
  const sw = new Float32Array(6)
  const swGoal = new Float32Array(6)
  const fad = new Float32Array(4)
  const fadGoal = new Float32Array(4)
  const lcd = new Float32Array(24)
  let mode = 0
  let modeT = 0
  let tick = 0
  let lcdT = 0
  const COLORS = ['255,70,60', '80,255,130', '255,190,40', '70,170,255']
  return sim({
    layer: 'back',
    reset(w, h) {
      x0 = 10
      pw = w - 20
      y0 = h * 0.585
      ph = h - y0 - 10
      lit.fill(0)
      goal.fill(0)
      for (let i = 0; i < NB; i++) col[i] = Math.floor(i / COLS) === 0 ? 2 : Math.random() < 0.5 ? 1 : irand(0, 4)
      gv.fill(0)
      gvel.fill(0)
      sw.fill(0)
      swGoal.fill(0)
      fad.fill(0)
      for (let i = 0; i < 4; i++) fadGoal[i] = rand(0.2, 0.8)
      lcd.fill(0)
      mode = 0
      modeT = 0
    },
    step(dt, s) {
      tick += dt
      if (s < INTRO) {
        // power-on: columns light up left to right with a flicker, then everything blinks once
        const front = (s / 1.8) * (COLS + 2)
        for (let i = 0; i < NB; i++) {
          const cx = i % COLS
          const on = cx < front ? 1 : 0
          goal[i] = on * (Math.random() < 0.15 && cx > front - 2 ? 0.2 : 1)
          if (s > 2.4) goal[i] = Math.sin(s * 14) > 0 ? 1 : 0.15
        }
        for (let g = 0; g < 3; g++) gGoal[g] = s < 1.4 ? 1.05 : 0.5
        for (let i = 0; i < 6; i++) swGoal[i] = s > 0.4 + i * 0.25 ? 1 : 0
        for (let i = 0; i < 4; i++) fadGoal[i] = s < 1.6 ? 1 : 0.3 + 0.1 * i
      } else {
        modeT -= dt
        if (modeT <= 0) {
          mode = (mode + 1 + irand(0, 3)) % 4
          modeT = rand(3.5, 5.5)
        }
        const u = s - INTRO
        for (let i = 0; i < NB; i++) {
          const cx = i % COLS
          const ry = Math.floor(i / COLS)
          let v = 0
          if (mode === 0) v = Math.random() < dt * 1.2 ? (goal[i] > 0.5 ? 0 : 1) : goal[i]
          else if (mode === 1) v = (Math.floor(u * 8) - cx - ry * 4 + 120) % 6 === 0 ? 1 : 0.1
          else if (mode === 2) v = Math.sin(cx * 0.7 - u * 4 + ry * 0.9) > 0.3 ? 1 : 0.1
          else v = ry === 1 ? (Math.sin(u * 7) > 0 ? 1 : 0.1) : (cx + ry) % 3 === 0 ? 0.8 : 0.1
          goal[i] = v
        }
        for (let g = 0; g < 3; g++) {
          if (Math.random() < dt * 0.8) gGoal[g] = rand(0.15, 0.85)
        }
        for (let i = 0; i < 6; i++) if (Math.random() < dt * 0.25) swGoal[i] = 1 - swGoal[i]
        for (let i = 0; i < 4; i++) if (Math.random() < dt * 0.4) fadGoal[i] = rand(0.1, 0.9)
      }
      for (let i = 0; i < NB; i++) lit[i] += (goal[i] - lit[i]) * Math.min(1, dt * 20)
      for (let g = 0; g < 3; g++) {
        const a = (gGoal[g] - gv[g]) * 70 - gvel[g] * 7
        gvel[g] += a * dt
        gv[g] = clamp(gv[g] + gvel[g] * dt, 0, 1.08)
      }
      for (let i = 0; i < 6; i++) sw[i] += (swGoal[i] - sw[i]) * Math.min(1, dt * 25)
      for (let i = 0; i < 4; i++) fad[i] += (fadGoal[i] - fad[i]) * Math.min(1, dt * 5)
      lcdT += dt
      if (lcdT > 0.08) {
        lcdT = 0
        lcd.copyWithin(0, 1)
        lcd[lcd.length - 1] = clamp(0.5 + 0.4 * Math.sin(tick * 2.1) * Math.sin(tick * 0.7) + rand(-0.15, 0.15), 0.05, 1)
      }
    },
    draw(c, s) {
      const on = clamp(s / 0.4, 0, 1)
      c.globalAlpha = on
      // console body
      const g = c.createLinearGradient(0, y0, 0, y0 + ph)
      g.addColorStop(0, '#2a2f38')
      g.addColorStop(1, '#14171c')
      c.fillStyle = g
      c.beginPath()
      rrect(c, x0, y0, pw, ph, 10)
      c.fill()
      c.strokeStyle = 'rgba(255,255,255,0.12)'
      c.lineWidth = 1
      c.stroke()
      c.fillStyle = 'rgba(255,255,255,0.18)'
      for (const [sx, sy] of [[x0 + 7, y0 + 7], [x0 + pw - 7, y0 + 7], [x0 + 7, y0 + ph - 7], [x0 + pw - 7, y0 + ph - 7]]) {
        c.beginPath()
        c.arc(sx, sy, 2, 0, TAU)
        c.fill()
      }
      // gauges
      const gr = Math.min(ph * 0.17, pw / 8)
      const gy = y0 + ph * 0.24
      for (let i = 0; i < 3; i++) {
        const gx = x0 + pw * (0.2 + i * 0.3)
        c.fillStyle = '#e9e4d4'
        c.beginPath()
        c.arc(gx, gy, gr, 0, TAU)
        c.fill()
        c.lineWidth = gr * 0.16
        c.strokeStyle = '#555c66'
        c.stroke()
        c.lineWidth = gr * 0.14
        c.strokeStyle = 'rgba(220,40,30,0.85)'
        c.beginPath()
        c.arc(gx, gy, gr * 0.72, Math.PI * 1.75, Math.PI * 2.0)
        c.stroke()
        c.strokeStyle = '#333'
        c.lineWidth = 1
        for (let k = 0; k <= 10; k++) {
          const a = Math.PI * (0.75 + 0.15 * k)
          const r1 = gr * (k % 5 === 0 ? 0.62 : 0.72)
          c.beginPath()
          c.moveTo(gx + Math.cos(a) * r1, gy + Math.sin(a) * r1)
          c.lineTo(gx + Math.cos(a) * gr * 0.82, gy + Math.sin(a) * gr * 0.82)
          c.stroke()
        }
        const na = Math.PI * (0.75 + 1.5 * gv[i])
        c.strokeStyle = '#c22'
        c.lineWidth = 2
        c.beginPath()
        c.moveTo(gx - Math.cos(na) * gr * 0.15, gy - Math.sin(na) * gr * 0.15)
        c.lineTo(gx + Math.cos(na) * gr * 0.8, gy + Math.sin(na) * gr * 0.8)
        c.stroke()
        c.fillStyle = '#222'
        c.beginPath()
        c.arc(gx, gy, gr * 0.1, 0, TAU)
        c.fill()
        c.fillStyle = 'rgba(255,255,255,0.18)'
        c.beginPath()
        c.ellipse(gx - gr * 0.25, gy - gr * 0.4, gr * 0.45, gr * 0.2, -0.4, 0, TAU)
        c.fill()
      }
      // button matrix
      const by = y0 + ph * 0.46
      const bh = ph * 0.26
      const cw = (pw - 24) / COLS
      const rh = bh / ROWS
      for (let i = 0; i < NB; i++) {
        const cx = i % COLS
        const ry = Math.floor(i / COLS)
        const x = x0 + 12 + cx * cw
        const y = by + ry * rh
        const rgb = COLORS[col[i]]
        const l = lit[i]
        c.fillStyle = `rgba(${rgb},${0.12 + 0.88 * l})`
        c.beginPath()
        rrect(c, x + 2, y + 2, cw - 4, rh - 4, 2)
        c.fill()
        if (l > 0.4) {
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = on * (l - 0.4) * 0.6
          blob(c, glow(rgb), x + cw / 2, y + rh / 2, cw * 0.9)
          c.globalAlpha = on
          c.globalCompositeOperation = 'source-over'
        }
      }
      // toggle switches
      const sy = y0 + ph * 0.84
      for (let i = 0; i < 6; i++) {
        const sx = x0 + 18 + i * (pw * 0.42 / 6)
        c.fillStyle = '#0c0e11'
        c.beginPath()
        c.arc(sx, sy, 5, 0, TAU)
        c.fill()
        const a = lerp(-0.9, 0.9, sw[i])
        const ex = sx + Math.sin(a) * 2
        const ey = sy - Math.cos(a) * 12
        c.strokeStyle = '#cfd5dc'
        c.lineWidth = 3
        c.lineCap = 'round'
        c.beginPath()
        c.moveTo(sx, sy)
        c.lineTo(ex, sy + (ey - sy) * (sw[i] > 0.5 ? 1 : -0.7))
        c.stroke()
        c.fillStyle = sw[i] > 0.5 ? 'rgba(80,255,130,0.95)' : 'rgba(255,70,60,0.5)'
        c.beginPath()
        c.arc(sx, sy + 11, 1.8, 0, TAU)
        c.fill()
      }
      c.lineCap = 'butt'
      // faders
      for (let i = 0; i < 4; i++) {
        const fx = x0 + pw * 0.52 + i * 11
        const top = y0 + ph * 0.75
        const bot = y0 + ph - 10
        c.fillStyle = '#07080a'
        c.fillRect(fx - 1, top, 2, bot - top)
        const fy = lerp(bot, top, fad[i])
        c.fillStyle = '#9aa3ad'
        c.fillRect(fx - 4, fy - 3, 8, 6)
        c.fillStyle = '#fff'
        c.fillRect(fx - 4, fy - 0.5, 8, 1)
      }
      // LCD bar graph
      const lx = x0 + pw * 0.7
      const lw = pw * 0.26
      const ly = y0 + ph * 0.76
      const lh = ph * 0.18
      c.fillStyle = '#0f2a17'
      c.fillRect(lx, ly, lw, lh)
      c.fillStyle = 'rgba(120,255,140,0.85)'
      const bw = lw / lcd.length
      for (let i = 0; i < lcd.length; i++) {
        const v = lcd[i] * (s < INTRO ? clamp((s - 1) / 1.5, 0, 1) : 1)
        c.fillRect(lx + i * bw + 0.5, ly + lh - v * (lh - 2) - 1, bw - 1, v * (lh - 2))
      }
      c.globalAlpha = 1
    },
  })
}

// ---- Fallblatt: a split-flap departure board clatters through letters until each row settles ----
function splitFlap(): Sim {
  const C = 11
  const R = 4
  const CH = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:-.%'
  const MSG = [
    '08:15 MARS ', '09:40 TOKIO', 'GLEIS 7  OK', '10:05 MOND ', 'SERVER 42 .', '11:30 ORBIT',
    'DATEN 100% ', '12:00 LUNA ', 'ROBOTER  AN', '13:25 VENUS', 'CPU 3.6 GHZ', 'KERN 07  OK',
    '14:50 SATURN', 'UPLINK  AKT', 'RAKETE  T-9', '16:10 PLUTO',
  ]
  const cur = new Uint8Array(C * R)
  const tgt = new Uint8Array(C * R)
  const prev = new Uint8Array(C * R)
  const prog = new Float32Array(C * R)
  const delay = new Float32Array(C * R)
  let cw = 0
  let chh = 0
  let bx = 0
  let by = 0
  let next = 0
  const idx = (ch: string) => Math.max(0, CH.indexOf(ch))
  const setRow = (r: number, msg: string, d0: number) => {
    for (let c = 0; c < C; c++) {
      tgt[r * C + c] = idx(msg[c] || ' ')
      delay[r * C + c] = d0 + c * 0.045
    }
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      cw = Math.min((w - 20) / C, 30)
      chh = cw * 1.42
      bx = (w - cw * C) / 2
      by = h - 12 - R * (chh + 5)
      for (let i = 0; i < C * R; i++) {
        cur[i] = irand(0, CH.length)
        prev[i] = cur[i]
        prog[i] = 1
      }
      const used = new Set<number>()
      for (let r = 0; r < R; r++) {
        let m = irand(0, MSG.length)
        while (used.has(m)) m = irand(0, MSG.length)
        used.add(m)
        setRow(r, MSG[m], 0.15 + r * 0.18)
      }
      next = INTRO + 1.5
    },
    step(dt, s) {
      if (s > next) {
        next = s + rand(2.2, 3.8)
        setRow(irand(0, R), MSG[irand(0, MSG.length)], 0)
      }
      const flip = s < INTRO ? 0.045 : 0.07
      for (let i = 0; i < C * R; i++) {
        if (delay[i] > 0) {
          delay[i] -= dt
          continue
        }
        if (prog[i] < 1) {
          prog[i] += dt / flip
          if (prog[i] >= 1) prog[i] = 1
        } else if (cur[i] !== tgt[i]) {
          prev[i] = cur[i]
          cur[i] = (cur[i] + 1) % CH.length
          prog[i] = 0
        }
      }
    },
    draw(c, s) {
      const on = clamp(s / 0.3, 0, 1)
      c.globalAlpha = on
      // housing
      c.fillStyle = '#0b0c0f'
      c.beginPath()
      rrect(c, bx - 6, by - 6, cw * C + 12, R * (chh + 5) + 7, 6)
      c.fill()
      c.font = `bold ${Math.round(chh * 0.62)}px "Courier New", monospace`
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      const half = (ch: number, x: number, my: number, top: boolean, sy: number, shade: number) => {
        if (sy <= 0.01) return
        c.save()
        c.translate(x, my)
        c.scale(1, sy)
        c.beginPath()
        if (top) c.rect(-cw / 2 + 1, -chh / 2, cw - 2, chh / 2 - 0.5)
        else c.rect(-cw / 2 + 1, 0.5, cw - 2, chh / 2)
        c.clip()
        c.fillStyle = top ? '#24262c' : '#1c1e23'
        c.fillRect(-cw / 2, -chh / 2, cw, chh)
        c.fillStyle = '#f2e9cf'
        c.fillText(CH[ch], 0, chh * 0.04)
        if (shade > 0) {
          c.fillStyle = `rgba(0,0,0,${shade})`
          c.fillRect(-cw / 2, -chh / 2, cw, chh)
        }
        c.restore()
      }
      for (let r = 0; r < R; r++) {
        for (let k = 0; k < C; k++) {
          const i = r * C + k
          const x = bx + k * cw + cw / 2
          const my = by + r * (chh + 5) + chh / 2
          const f = prog[i]
          const a = prev[i]
          const b = cur[i]
          if (f >= 1) {
            half(b, x, my, true, 1, 0)
            half(b, x, my, false, 1, 0)
          } else {
            half(b, x, my, true, 1, 0)
            half(a, x, my, false, 1, 0)
            if (f < 0.5) half(a, x, my, true, 1 - f * 2, f * 1.2)
            else half(b, x, my, false, f * 2 - 1, (1 - f) * 1.2)
          }
        }
      }
      // hinge line
      c.fillStyle = 'rgba(0,0,0,0.8)'
      for (let r = 0; r < R; r++) c.fillRect(bx, by + r * (chh + 5) + chh / 2 - 0.5, cw * C, 1)
      // amber status lamp
      const blink = Math.sin(s * 5) > 0 ? 1 : 0.25
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = on * blink * 0.8
      blob(c, glow('255,170,40'), bx + cw * C - 2, by - 12, 10)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
    },
  })
}

// ---- Stiftplotter: a pen plotter's gantry draws a technical drawing stroke by stroke ----
function penPlotter(): Sim {
  let sx = 0
  let sy = 0
  let sw = 0
  let sh = 0
  // path: x, y (0..1 on the sheet), pen down flag
  let path: number[] = []
  let seg = 0
  let segT = 0
  let penX = 0.5
  let penY = 0.5
  let penDown = 0
  let sheetOff = 0
  let phase = 0 // 0 drawing, 1 sheet out, 2 sheet in
  let ink = 0
  let paper: ReturnType<typeof offscreen> | null = null
  const build = (first: boolean) => {
    const P: number[] = []
    const mv = (x: number, y: number) => P.push(x, y, 0)
    const ln = (x: number, y: number) => P.push(x, y, 1)
    // frame + title block
    mv(0.04, 0.06)
    ln(0.96, 0.06)
    ln(0.96, 0.94)
    ln(0.04, 0.94)
    ln(0.04, 0.06)
    mv(0.66, 0.94)
    ln(0.66, 0.78)
    ln(0.96, 0.78)
    const kind = first ? 0 : irand(0, 3)
    if (kind === 0) {
      // gear profile with a hub
      const gx = 0.32
      const gy = 0.5
      const teeth = irand(10, 15)
      for (let i = 0; i <= teeth * 4; i++) {
        const a = (i / (teeth * 4)) * TAU
        const r = i % 4 < 2 ? 0.3 : 0.24
        const x = gx + Math.cos(a) * r * 0.62
        const y = gy + Math.sin(a) * r
        if (i === 0) mv(x, y)
        else ln(x, y)
      }
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * TAU
        const x = gx + Math.cos(a) * 0.05
        const y = gy + Math.sin(a) * 0.08
        if (i === 0) mv(x, y)
        else ln(x, y)
      }
    } else if (kind === 1) {
      // circuit traces
      for (let k = 0; k < 6; k++) {
        let x = 0.08
        let y = rand(0.15, 0.85)
        mv(x, y)
        while (x < 0.6) {
          x += rand(0.05, 0.15)
          ln(Math.min(x, 0.62), y)
          if (Math.random() < 0.5) {
            y = clamp(y + rand(-0.2, 0.2), 0.12, 0.88)
            x += 0.05
            ln(Math.min(x, 0.62), y)
          }
        }
      }
    } else {
      // bridge truss
      const n = 6
      mv(0.08, 0.72)
      ln(0.62, 0.72)
      for (let i = 0; i < n; i++) {
        const x0 = 0.08 + (i / n) * 0.54
        const x1 = 0.08 + ((i + 1) / n) * 0.54
        const top = 0.72 - 0.4 * Math.sin(((i + 0.5) / n) * Math.PI)
        mv(x0, 0.72)
        ln((x0 + x1) / 2, top)
        ln(x1, 0.72)
      }
    }
    // measured curve on the right
    mv(0.7, 0.66)
    for (let i = 0; i <= 30; i++) {
      const f = i / 30
      ln(0.7 + f * 0.24, 0.66 - 0.4 * f * (0.6 + 0.4 * Math.sin(f * 9 + rand(0, 0.3))))
    }
    mv(0.7, 0.14)
    ln(0.7, 0.68)
    ln(0.95, 0.68)
    // hatching in the title block
    for (let i = 0; i < 6; i++) {
      mv(0.69 + i * 0.045, 0.92)
      ln(0.69 + i * 0.045 + 0.04, 0.8)
    }
    mv(penX, penY)
    path = P
    seg = 0
    segT = 0
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      sw = w - 32
      sh = Math.min(h * 0.36, sw * 0.62)
      sx = 16
      sy = h - sh - 16
      paper = offscreen(sw, sh)
      phase = 0
      sheetOff = 0
      penX = 0.5
      penY = 0.5
      build(true)
    },
    step(dt, s) {
      if (!paper) return
      const speed = s < INTRO ? 2.4 : 0.55
      if (phase === 0) {
        let budget = dt * speed
        while (budget > 0 && seg * 3 + 3 < path.length) {
          const tx = path[seg * 3 + 3]
          const ty = path[seg * 3 + 4]
          const down = path[seg * 3 + 5]
          const dx = tx - penX
          const dy = ty - penY
          const d = Math.hypot(dx, dy)
          const v = down ? 1 : 3
          const step = Math.min(d, budget * v)
          const nx = penX + (d > 0 ? (dx / d) * step : 0)
          const ny = penY + (d > 0 ? (dy / d) * step : 0)
          if (down) {
            const x = paper.x
            x.strokeStyle = 'rgba(20,60,160,0.9)'
            x.lineWidth = 1.1
            x.lineCap = 'round'
            x.beginPath()
            x.moveTo(penX * sw, penY * sh)
            x.lineTo(nx * sw, ny * sh)
            x.stroke()
            ink = 1
          }
          penDown += ((down ? 1 : 0) - penDown) * 0.5
          penX = nx
          penY = ny
          budget -= step / v
          if (step >= d - 1e-6) seg++
        }
        if (seg * 3 + 3 >= path.length) {
          segT += dt
          if (segT > 2.2) phase = 1
        }
      } else if (phase === 1) {
        sheetOff += dt * 1.6
        if (sheetOff >= 1) {
          paper.x.clearRect(0, 0, sw, sh)
          phase = 2
          build(false)
        }
      } else {
        sheetOff -= dt * 1.6
        if (sheetOff <= 0) {
          sheetOff = 0
          phase = 0
        }
      }
      ink = Math.max(0, ink - dt * 4)
    },
    draw(c, s) {
      if (!paper) return
      const on = clamp(s / 0.4, 0, 1)
      c.globalAlpha = on
      // bed
      c.fillStyle = '#1a1d23'
      c.beginPath()
      rrect(c, sx - 8, sy - 8, sw + 16, sh + 16, 6)
      c.fill()
      // sheet slides out to the right and back in from the left
      const off = phase === 1 ? sheetOff * (sw + 30) : -sheetOff * (sw + 30)
      c.save()
      c.beginPath()
      c.rect(sx - 8, sy - 8, sw + 16, sh + 16)
      c.clip()
      c.fillStyle = '#eef1f4'
      c.fillRect(sx + off, sy, sw, sh)
      c.strokeStyle = 'rgba(60,120,200,0.12)'
      c.lineWidth = 1
      c.beginPath()
      for (let gx = 0; gx <= sw; gx += 12) {
        c.moveTo(sx + off + gx, sy)
        c.lineTo(sx + off + gx, sy + sh)
      }
      for (let gy = 0; gy <= sh; gy += 12) {
        c.moveTo(sx + off, sy + gy)
        c.lineTo(sx + off + sw, sy + gy)
      }
      c.stroke()
      c.drawImage(paper.cv, sx + off, sy, sw, sh)
      c.restore()
      // gantry: a bar across the bed in y, carriage in x
      const gx = sx + penX * sw
      const gy = sy + penY * sh
      c.fillStyle = '#4b535e'
      c.fillRect(sx - 10, gy - 4, sw + 20, 8)
      c.fillStyle = 'rgba(255,255,255,0.25)'
      c.fillRect(sx - 10, gy - 4, sw + 20, 1)
      c.fillStyle = '#2b3038'
      c.fillRect(sx - 14, gy - 7, 6, 14)
      c.fillRect(sx + sw + 8, gy - 7, 6, 14)
      c.fillStyle = '#c9a24a'
      c.beginPath()
      rrect(c, gx - 8, gy - 9, 16, 18, 3)
      c.fill()
      // pen tip lifts (smaller shadow) when up
      c.fillStyle = 'rgba(0,0,0,0.35)'
      c.beginPath()
      c.arc(gx + 3 - penDown * 3, gy + 3 - penDown * 3, 3, 0, TAU)
      c.fill()
      c.fillStyle = '#1e4aa8'
      c.beginPath()
      c.arc(gx, gy, 2.5, 0, TAU)
      c.fill()
      // status LED
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = on * (0.3 + 0.7 * ink)
      blob(c, glow('80,255,130'), sx + sw - 4, sy - 2, 6)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
    },
  })
}

// ---- Rohrpost: capsules shoot through a pneumatic tube network and thump into stations ----
function tubeMail(): Sim {
  let W = 0
  let H = 0
  const PATHS: number[][] = [
    [-0.05, 0.7, 0.2, 0.7, 0.2, 0.9, 0.78, 0.9, 0.78, 0.64, 1.05, 0.64],
    [1.05, 0.96, 0.5, 0.96, 0.5, 0.78, -0.05, 0.78],
    [0.95, 1.05, 0.95, 0.28],
    [0.04, 0.3, 0.04, 1.05],
    [0.3, 1.05, 0.3, 0.83, 0.66, 0.83, 0.66, 1.05],
  ]
  let pts: number[][] = []
  let lens: number[][] = []
  let tot: number[] = []
  interface Cap { p: number; d: number; dir: number; v: number; hue: number }
  let caps: Cap[] = []
  interface Puff { x: number; y: number; r: number; a: number }
  let puffs: Puff[] = []
  let lamp: number[] = []
  let next = 0
  const at = (j: number, d: number): [number, number, number] => {
    const P = pts[j]
    const L = lens[j]
    let k = 0
    while (k < L.length - 1 && d > L[k]) {
      d -= L[k]
      k++
    }
    const f = L[k] > 0 ? clamp(d / L[k], 0, 1) : 0
    const x1 = P[k * 2]
    const y1 = P[k * 2 + 1]
    const x2 = P[k * 2 + 2]
    const y2 = P[k * 2 + 3]
    return [lerp(x1, x2, f), lerp(y1, y2, f), Math.atan2(y2 - y1, x2 - x1)]
  }
  const launch = (j: number, delayD = 0) => {
    caps.push({ p: j, d: -delayD, dir: Math.random() < 0.5 ? 1 : -1, v: 0, hue: irand(0, 3) })
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      pts = PATHS.map((P) => P.map((v, i) => (i % 2 === 0 ? v * w : v * h)))
      lens = pts.map((P) => {
        const L: number[] = []
        for (let i = 0; i + 3 < P.length; i += 2) L.push(Math.hypot(P[i + 2] - P[i], P[i + 3] - P[i + 1]))
        return L
      })
      tot = lens.map((L) => L.reduce((a, b) => a + b, 0))
      caps = []
      puffs = []
      lamp = PATHS.map(() => 0)
      for (let j = 0; j < PATHS.length; j++) launch(j, j * 60)
      next = INTRO
    },
    step(dt, s) {
      if (s > next) {
        launch(irand(0, PATHS.length))
        next = s + rand(0.5, 1.3)
      }
      for (let i = caps.length - 1; i >= 0; i--) {
        const cp = caps[i]
        const T = tot[cp.p]
        const vmax = (s < INTRO ? 480 : 260) * (W / 320)
        if (cp.d < 0) {
          cp.d += vmax * dt
          continue
        }
        const remain = T - cp.d
        const target = remain < 50 ? Math.max(60, vmax * (remain / 50)) : vmax
        cp.v += (target - cp.v) * Math.min(1, dt * 4)
        cp.d += cp.v * dt
        if (cp.d >= T) {
          const [x, y] = at(cp.p, cp.dir > 0 ? T : 0)
          for (let k = 0; k < 6; k++) puffs.push({ x: x + rand(-6, 6), y: y + rand(-6, 6), r: rand(3, 6), a: 0.5 })
          lamp[cp.p] = 1
          caps.splice(i, 1)
        }
      }
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i]
        p.r += dt * 30
        p.a -= dt * 0.9
        p.y -= dt * 10
        if (p.a <= 0) puffs.splice(i, 1)
      }
      for (let j = 0; j < lamp.length; j++) lamp[j] = Math.max(0, lamp[j] - dt * 1.2)
    },
    draw(c, s) {
      const on = clamp(s / 0.4, 0, 1)
      c.globalAlpha = on
      c.lineJoin = 'round'
      c.lineCap = 'round'
      const tube = (w: number, style: string) => {
        c.lineWidth = w
        c.strokeStyle = style
        for (const P of pts) {
          c.beginPath()
          c.moveTo(P[0], P[1])
          for (let i = 2; i < P.length; i += 2) c.lineTo(P[i], P[i + 1])
          c.stroke()
        }
      }
      tube(12, 'rgba(160,210,235,0.22)')
      tube(8, 'rgba(8,14,22,0.55)')
      // capsules (inside the glass)
      for (const cp of caps) {
        if (cp.d < 0) continue
        const T = tot[cp.p]
        const blur = Math.min(4, cp.v / 160)
        for (let k = Math.ceil(blur); k >= 0; k--) {
          const dd = cp.d - k * 7 * (cp.v / 500)
          if (dd < 0) continue
          const [x, y, a] = at(cp.p, cp.dir > 0 ? dd : T - dd)
          c.save()
          c.translate(x, y)
          c.rotate(a)
          c.globalAlpha = on * (k === 0 ? 1 : 0.25 / k)
          c.fillStyle = cp.hue === 0 ? '#c9a24a' : cp.hue === 1 ? '#b8452f' : '#3c7fb0'
          c.beginPath()
          rrect(c, -11, -3.5, 22, 7, 3.5)
          c.fill()
          if (k === 0) {
            c.fillStyle = '#d9dde2'
            c.fillRect(-11, -3.5, 3, 7)
            c.fillRect(8, -3.5, 3, 7)
          }
          c.restore()
        }
      }
      c.globalAlpha = on
      // glass highlight and brass couplings
      tube(1.2, 'rgba(255,255,255,0.28)')
      c.fillStyle = '#a8843c'
      for (const P of pts) {
        for (let i = 2; i < P.length - 2; i += 2) c.fillRect(P[i] - 7, P[i + 1] - 7, 14, 14)
      }
      // stations at the visible path ends
      for (let j = 0; j < pts.length; j++) {
        const P = pts[j]
        for (const e of [0, P.length - 2]) {
          const x = P[e]
          const y = P[e + 1]
          if (x < 0 || x > W || y > H) continue
          c.fillStyle = '#20242b'
          c.beginPath()
          rrect(c, x - 9, y - 9, 18, 18, 3)
          c.fill()
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = on * (0.35 + 0.65 * lamp[j])
          blob(c, glow(lamp[j] > 0.05 ? '80,255,130' : '255,80,60'), x, y, 7 + 6 * lamp[j])
          c.globalCompositeOperation = 'source-over'
          c.globalAlpha = on
        }
      }
      for (const p of puffs) {
        c.globalAlpha = on * Math.max(0, p.a) * 0.6
        c.fillStyle = '#dfe6ee'
        c.beginPath()
        c.arc(p.x, p.y, p.r, 0, TAU)
        c.fill()
      }
      c.globalAlpha = 1
      c.lineCap = 'butt'
      c.lineJoin = 'miter'
    },
  })
}

// ---- Dampfmaschine: flywheel, crosshead and a fly-ball governor spin up in clouds of steam ----
function steamEngine(): Sim {
  let W = 0
  let H = 0
  let th = 0
  let w = 0
  let gov = 0
  let govSpin = 0
  let lastHalf = 0
  interface Puff { x: number; y: number; vx: number; vy: number; r: number; a: number; life: number }
  let puffs: Puff[] = []
  let cx = 0
  let cy = 0
  let R = 0
  return sim({
    layer: 'back',
    reset(ww, hh) {
      W = ww
      H = hh
      th = 0
      w = 0
      gov = 0
      puffs = []
      R = Math.min(W * 0.2, H * 0.13)
      cx = W * 0.72
      cy = H * 0.79
      lastHalf = 0
    },
    step(dt, s) {
      const target = s < INTRO ? 10 * smooth(0.2, 2.6, s) : 5 + 0.8 * Math.sin((s - INTRO) * 0.4)
      w += (target - w) * Math.min(1, dt * 1.5)
      th += w * dt
      gov += (clamp(w / 10, 0, 1) - gov) * Math.min(1, dt * 2)
      govSpin += w * 1.4 * dt
      const half = Math.floor(th / Math.PI)
      const exX = W * 0.17
      const exY = cy - R * 0.5
      if (half !== lastHalf) {
        lastHalf = half
        for (let k = 0; k < 4; k++)
          puffs.push({ x: exX, y: exY, vx: rand(-8, 12), vy: rand(-55, -35), r: rand(5, 9), a: 0.45, life: 0 })
      }
      // safety valve blowing off during the intro
      if (s > 0.2 && s < 1.6 && Math.random() < 0.8) {
        puffs.push({ x: W * 0.32, y: cy - R * 0.62, vx: rand(-20, 20), vy: rand(-110, -70), r: rand(4, 7), a: 0.3, life: 0 })
      }
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i]
        p.life += dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.vy *= 1 - dt * 1.2
        p.r += dt * 16
        p.a -= dt * 0.32
        if (p.a <= 0 || p.y < H * 0.56) puffs.splice(i, 1)
      }
    },
    draw(c, s) {
      const on = clamp(s / 0.4, 0, 1)
      c.globalAlpha = on
      const iron = '#2d323a'
      const brass = '#c9a24a'
      // bed plate
      c.fillStyle = '#1d3a30'
      c.beginPath()
      rrect(c, W * 0.04, cy + R * 0.95, W * 0.92, H * 0.05, 3)
      c.fill()
      // cylinder
      const cylL = W * 0.06
      const cylR = W * 0.34
      const cylH = R * 0.75
      const cg = c.createLinearGradient(0, cy - cylH / 2, 0, cy + cylH / 2)
      cg.addColorStop(0, '#59616c')
      cg.addColorStop(0.45, '#2a2f37')
      cg.addColorStop(1, '#14171b')
      c.fillStyle = cg
      c.beginPath()
      rrect(c, cylL, cy - cylH / 2, cylR - cylL, cylH, 4)
      c.fill()
      c.fillStyle = brass
      c.fillRect(cylL + 4, cy - cylH / 2, 4, cylH)
      c.fillRect(cylR - 8, cy - cylH / 2, 4, cylH)
      // steam chest and pipes
      c.fillStyle = '#3a414b'
      c.fillRect(cylL + (cylR - cylL) * 0.25, cy - cylH / 2 - R * 0.18, (cylR - cylL) * 0.5, R * 0.18)
      c.strokeStyle = '#a5532e'
      c.lineWidth = 4
      c.beginPath()
      c.moveTo(W * 0.17, cy - cylH / 2 - R * 0.18)
      c.lineTo(W * 0.17, cy - R * 0.5 - 2)
      c.moveTo(W * 0.32, cy - cylH / 2 - R * 0.18)
      c.lineTo(W * 0.32, cy - R * 0.62)
      c.stroke()
      // slider-crank
      const rc = R * 0.42
      const L = R * 1.55
      const pinX = cx + rc * Math.cos(th)
      const pinY = cy + rc * Math.sin(th)
      const xh = pinX - Math.sqrt(L * L - (rc * Math.sin(th)) ** 2)
      // guide bars
      c.fillStyle = '#4a525d'
      c.fillRect(cylR, cy - 7, cx - R * 1.0 - cylR, 2)
      c.fillRect(cylR, cy + 5, cx - R * 1.0 - cylR, 2)
      // piston rod into the cylinder
      c.strokeStyle = '#c3cad2'
      c.lineWidth = 3
      c.beginPath()
      c.moveTo(cylR - 6, cy)
      c.lineTo(xh, cy)
      c.stroke()
      c.fillStyle = '#9aa3ad'
      c.fillRect(xh - 7, cy - 5, 14, 10)
      // flywheel with motion-blurred spokes
      c.lineWidth = R * 0.16
      c.strokeStyle = iron
      c.beginPath()
      c.arc(cx, cy, R * 0.92, 0, TAU)
      c.stroke()
      c.lineWidth = 1.5
      c.strokeStyle = 'rgba(255,255,255,0.25)'
      c.beginPath()
      c.arc(cx, cy, R * 0.99, Math.PI * 1.1, Math.PI * 1.6)
      c.stroke()
      const blur = Math.min(0.3, w * 0.025)
      const copies = blur > 0.05 ? 4 : 1
      for (let k = 0; k < copies; k++) {
        c.globalAlpha = on * (k === 0 ? 1 : 0.35 / k)
        c.strokeStyle = '#3a4049'
        c.lineWidth = R * 0.08
        for (let sp = 0; sp < 6; sp++) {
          const a = th - k * blur / copies + (sp * TAU) / 6
          c.beginPath()
          c.moveTo(cx + Math.cos(a) * R * 0.12, cy + Math.sin(a) * R * 0.12)
          c.lineTo(cx + Math.cos(a) * R * 0.86, cy + Math.sin(a) * R * 0.86)
          c.stroke()
        }
      }
      c.globalAlpha = on
      c.fillStyle = brass
      c.beginPath()
      c.arc(cx, cy, R * 0.15, 0, TAU)
      c.fill()
      // crank and connecting rod
      c.strokeStyle = '#7d858f'
      c.lineWidth = R * 0.12
      c.beginPath()
      c.moveTo(cx, cy)
      c.lineTo(pinX, pinY)
      c.stroke()
      c.strokeStyle = '#b5bcc4'
      c.lineWidth = R * 0.08
      c.beginPath()
      c.moveTo(xh, cy)
      c.lineTo(pinX, pinY)
      c.stroke()
      c.fillStyle = brass
      c.beginPath()
      c.arc(pinX, pinY, R * 0.07, 0, TAU)
      c.arc(xh, cy, 3, 0, TAU)
      c.fill()
      // fly-ball governor on top of the cylinder
      const gx = W * 0.47
      const gb = cy - cylH / 2
      const gt = gb - R * 1.05
      c.strokeStyle = '#8b939d'
      c.lineWidth = 2
      c.beginPath()
      c.moveTo(gx, gb)
      c.lineTo(gx, gt)
      c.stroke()
      const ga = 0.25 + 0.9 * gov
      const arm = R * 0.55
      for (const side of [0, Math.PI]) {
        const sx = Math.cos(govSpin + side)
        const bxp = gx + Math.sin(ga) * arm * sx
        const byp = gt + Math.cos(ga) * arm
        c.strokeStyle = '#8b939d'
        c.lineWidth = 1.5
        c.beginPath()
        c.moveTo(gx, gt)
        c.lineTo(bxp, byp)
        c.lineTo(gx, gt + arm * 1.1 - gov * arm * 0.35)
        c.stroke()
        const depth = 0.75 + 0.25 * Math.sin(govSpin + side)
        c.fillStyle = brass
        c.globalAlpha = on * depth
        c.beginPath()
        c.arc(bxp, byp, R * 0.12 * depth, 0, TAU)
        c.fill()
        c.globalAlpha = on
      }
      // pressure gauge
      const pgx = W * 0.25
      const pgy = cy + cylH * 0.05
      c.fillStyle = '#e9e4d4'
      c.beginPath()
      c.arc(pgx, pgy, R * 0.18, 0, TAU)
      c.fill()
      const na = Math.PI * (0.8 + 1.3 * clamp(w / 11, 0, 1))
      c.strokeStyle = '#c22'
      c.lineWidth = 1.5
      c.beginPath()
      c.moveTo(pgx, pgy)
      c.lineTo(pgx + Math.cos(na) * R * 0.15, pgy + Math.sin(na) * R * 0.15)
      c.stroke()
      // steam
      for (const p of puffs) {
        c.globalAlpha = on * Math.max(0, p.a)
        blob(c, glow('235,238,242'), p.x, p.y, p.r * 1.6)
      }
      c.globalAlpha = 1
    },
  })
}

// ================================================================ batch 5

// ---- Kugelbahn: glass marbles roll down zig-zag rails, ring bells at the turns, ride a paddle lift back up ----
function marbleRun(): Sim {
  let W = 0
  let H = 0
  let pts: number[] = []
  let segL: number[] = []
  let railLen = 0
  let liftLen = 0
  let loop = 0
  const N = 14
  const pos = new Float32Array(N)
  const vel = new Float32Array(N)
  const hue = new Uint8Array(N)
  let bells: number[] = []
  let corners: number[] = []
  let liftX = 0
  let liftTop = 0
  let liftBot = 0
  let liftPhase = 0
  let rr = 5
  const COLS = ['255,90,80', '80,200,255', '255,210,60', '120,255,150', '220,120,255']
  const at = (d: number): [number, number, number] => {
    // on the rails (polyline) or the lift (vertical)
    if (d < railLen) {
      let k = 0
      while (k < segL.length - 1 && d > segL[k]) {
        d -= segL[k]
        k++
      }
      const f = clamp(d / segL[k], 0, 1)
      const x1 = pts[k * 2]
      const y1 = pts[k * 2 + 1]
      const x2 = pts[k * 2 + 2]
      const y2 = pts[k * 2 + 3]
      return [lerp(x1, x2, f), lerp(y1, y2, f) - rr, (y2 - y1) / Math.max(1, segL[k])]
    }
    const f = (d - railLen) / liftLen
    return [liftX, lerp(liftBot, liftTop, f) - rr, -1]
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      rr = Math.max(4, w * 0.017)
      const P = [0.84, 0.6, 0.12, 0.68, 0.84, 0.77, 0.12, 0.86, 0.86, 0.95]
      pts = P.map((v, i) => (i % 2 === 0 ? v * w : v * h))
      segL = []
      corners = []
      railLen = 0
      for (let i = 0; i + 3 < pts.length; i += 2) {
        const l = Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1])
        segL.push(l)
        railLen += l
        if (i + 5 < pts.length) corners.push(railLen)
      }
      bells = corners.map(() => 0)
      liftX = w * 0.93
      liftTop = h * 0.57
      liftBot = h * 0.96
      liftLen = liftBot - liftTop
      loop = railLen + liftLen
      for (let i = 0; i < N; i++) {
        // all marbles start queued at the top of the rails
        pos[i] = -i * rr * 2.3
        vel[i] = 0
        hue[i] = i % COLS.length
      }
    },
    step(dt, s) {
      const liftV = (s < INTRO ? 130 : 95) * (H / 420)
      liftPhase += liftV * dt
      const g = 900 * (H / 420)
      // advance front to back so spacing can be enforced against the marble ahead
      const order = Array.from(pos.keys()).sort((a, b) => pos[b] - pos[a])
      for (let oi = 0; oi < N; oi++) {
        const i = order[oi]
        const before = pos[i]
        if (pos[i] < 0) {
          pos[i] += (s < INTRO ? 160 : 60) * dt
          if (pos[i] > 0) pos[i] = 0
        } else if (pos[i] < railLen) {
          const [, , slope] = at(pos[i])
          vel[i] += g * Math.abs(slope) * dt
          vel[i] *= 1 - dt * 1.2
          vel[i] = Math.min(vel[i], 220 * (W / 320))
          pos[i] += vel[i] * dt
        } else {
          vel[i] = liftV
          pos[i] += liftV * dt
          if (pos[i] >= loop) {
            pos[i] -= loop
            vel[i] = 20
          }
        }
        for (let c = 0; c < corners.length; c++) {
          if (before < corners[c] && pos[i] >= corners[c]) {
            bells[c] = 1
            vel[i] *= 0.6
          }
        }
        if (oi > 0) {
          const ahead = order[oi - 1]
          const gap = pos[ahead] - pos[i]
          if (gap >= 0 && gap < rr * 2.1 && pos[i] > 0) {
            pos[i] = pos[ahead] - rr * 2.1
            vel[i] = Math.min(vel[i], vel[ahead])
          }
        }
      }
      for (let c = 0; c < bells.length; c++) bells[c] = Math.max(0, bells[c] - dt * 2.5)
    },
    draw(c, s) {
      const on = clamp(s / 0.4, 0, 1)
      c.globalAlpha = on
      // rails
      c.lineCap = 'round'
      c.strokeStyle = '#8a6a3a'
      c.lineWidth = 3
      c.beginPath()
      c.moveTo(pts[0], pts[1])
      for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1])
      c.stroke()
      c.strokeStyle = 'rgba(255,230,180,0.35)'
      c.lineWidth = 1
      c.stroke()
      // supports
      c.strokeStyle = 'rgba(140,110,70,0.5)'
      c.lineWidth = 2
      for (let i = 2; i < pts.length - 2; i += 2) {
        c.beginPath()
        c.moveTo(pts[i], pts[i + 1])
        c.lineTo(pts[i], H)
        c.stroke()
      }
      // lift: a chain with paddles
      c.strokeStyle = '#3d434c'
      c.lineWidth = 6
      c.beginPath()
      c.moveTo(liftX, liftTop - 6)
      c.lineTo(liftX, liftBot + 4)
      c.stroke()
      c.strokeStyle = '#aab2bc'
      c.lineWidth = 2
      const gap = rr * 3
      for (let y = liftBot - (liftPhase % gap); y > liftTop; y -= gap) {
        c.beginPath()
        c.moveTo(liftX - rr - 2, y)
        c.lineTo(liftX + 4, y)
        c.stroke()
      }
      // bells at the turns
      for (let k = 0; k < corners.length; k++) {
        const [bx, by] = at(corners[k] - 0.01)
        const x = bx + (bx < W / 2 ? -rr * 2.2 : rr * 2.2)
        const y = by + rr
        c.fillStyle = '#c9a24a'
        c.beginPath()
        c.arc(x, y - 3, 5, Math.PI, 0)
        c.lineTo(x + 6, y + 2)
        c.lineTo(x - 6, y + 2)
        c.closePath()
        c.fill()
        if (bells[k] > 0) {
          c.strokeStyle = `rgba(255,230,150,${bells[k] * 0.8})`
          c.lineWidth = 1.5
          c.beginPath()
          c.arc(x, y - 2, 6 + (1 - bells[k]) * 16, 0, TAU)
          c.stroke()
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = on * bells[k]
          blob(c, glow('255,220,140'), x, y - 2, 14)
          c.globalCompositeOperation = 'source-over'
          c.globalAlpha = on
        }
      }
      // marbles
      for (let i = 0; i < N; i++) {
        const [x, y] = at(Math.max(0, pos[i]))
        const rgb = COLS[hue[i]]
        const gr = c.createRadialGradient(x - rr * 0.35, y - rr * 0.4, rr * 0.1, x, y, rr)
        gr.addColorStop(0, 'rgba(255,255,255,0.95)')
        gr.addColorStop(0.35, `rgba(${rgb},0.95)`)
        gr.addColorStop(1, `rgba(${rgb},0.55)`)
        c.fillStyle = gr
        c.beginPath()
        c.arc(x, y, rr, 0, TAU)
        c.fill()
      }
      c.lineCap = 'butt'
      c.globalAlpha = 1
    },
  })
}

// ---- Windpark: turbines on dusk hills start turning, nacelle lights blink in sync, power flows below ----
function windFarm(): Sim {
  let W = 0
  let H = 0
  interface Tb { x: number; y: number; s: number; a: number; w: number; layer: number }
  let tbs: Tb[] = []
  let hills: number[][] = []
  let flow = 0
  const hillY = (layer: number, x: number) => {
    const h = hills[layer]
    return H * (0.82 + layer * 0.06) + Math.sin(x * h[0] + h[1]) * H * 0.025 + Math.sin(x * h[2] + h[3]) * H * 0.015
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      hills = [0, 1, 2].map(() => [rand(0.01, 0.02), rand(0, 6), rand(0.03, 0.05), rand(0, 6)])
      tbs = []
      const xs = [0.12, 0.33, 0.55, 0.78, 0.92, 0.22, 0.46, 0.68]
      for (let i = 0; i < xs.length; i++) {
        const layer = i < 5 ? 0 : 1
        const x = xs[i] * w + rand(-8, 8)
        tbs.push({ x, y: 0, s: (layer === 0 ? 0.55 : 0.85) * h * 0.24 * rand(0.85, 1.05), a: rand(0, TAU), w: 0, layer })
      }
      for (const t of tbs) t.y = hillY(t.layer, t.x) + 2
      flow = 0
    },
    step(dt, s) {
      for (const t of tbs) {
        const goal = s < INTRO ? 3.6 * smooth(0.2, 2.5, s) : 1.5 + 0.3 * Math.sin(s * 0.3 + t.x)
        t.w += (goal - t.w) * Math.min(1, dt * 1.2)
        t.a += t.w * dt
      }
      flow += dt * (s < INTRO ? 160 : 60)
    },
    draw(c, s) {
      const on = clamp(s / 0.5, 0, 1)
      c.globalAlpha = on
      // dusk glow behind the far hills
      const sky = c.createLinearGradient(0, H * 0.62, 0, H)
      sky.addColorStop(0, 'rgba(255,120,60,0)')
      sky.addColorStop(0.6, 'rgba(255,120,60,0.18)')
      sky.addColorStop(1, 'rgba(255,90,40,0.05)')
      c.fillStyle = sky
      c.fillRect(0, H * 0.62, W, H * 0.38)
      const drawHill = (layer: number, color: string) => {
        c.fillStyle = color
        c.beginPath()
        c.moveTo(0, H)
        for (let x = 0; x <= W; x += 6) c.lineTo(x, hillY(layer, x))
        c.lineTo(W, H)
        c.closePath()
        c.fill()
      }
      const drawTb = (t: Tb, col: string) => {
        const top = t.y - t.s
        c.fillStyle = col
        c.beginPath()
        c.moveTo(t.x - t.s * 0.03, t.y)
        c.lineTo(t.x - t.s * 0.012, top)
        c.lineTo(t.x + t.s * 0.012, top)
        c.lineTo(t.x + t.s * 0.03, t.y)
        c.closePath()
        c.fill()
        c.fillRect(t.x - t.s * 0.03, top - t.s * 0.025, t.s * 0.09, t.s * 0.05)
        const L = t.s * 0.55
        for (let b = 0; b < 3; b++) {
          const a = t.a + (b * TAU) / 3
          const ca = Math.cos(a)
          const sa = Math.sin(a)
          c.beginPath()
          c.moveTo(t.x + -sa * t.s * 0.02, top + ca * t.s * 0.02)
          c.lineTo(t.x + ca * L, top + sa * L)
          c.lineTo(t.x + sa * t.s * 0.02, top - ca * t.s * 0.02)
          c.closePath()
          c.fill()
        }
        c.beginPath()
        c.arc(t.x, top, t.s * 0.025, 0, TAU)
        c.fill()
      }
      // far layer turbines, far hill, near turbines, near hill
      drawHill(0, 'rgba(40,30,60,0.85)')
      for (const t of tbs) if (t.layer === 0) drawTb(t, 'rgba(70,60,95,0.95)')
      drawHill(1, 'rgba(22,18,36,0.95)')
      for (const t of tbs) if (t.layer === 1) drawTb(t, 'rgba(32,28,48,1)')
      drawHill(2, 'rgba(12,10,20,1)')
      // synchronised aviation lights
      const blink = (s % 1.6) < 0.5 ? 1 : 0
      c.globalCompositeOperation = 'lighter'
      for (const t of tbs) {
        c.globalAlpha = on * blink * (t.layer === 0 ? 0.6 : 0.9)
        blob(c, glow('255,40,30'), t.x, t.y - t.s - t.s * 0.04, t.layer === 0 ? 5 : 8)
      }
      // power pulses along the buried cable
      c.globalAlpha = on * 0.8
      const cy = (x: number) => hillY(2, x) + H * 0.03
      for (let x = (flow % 40) - 40; x < W; x += 40) {
        blob(c, glow('120,220,255'), x, cy(x), 5)
      }
      c.globalCompositeOperation = 'source-over'
      c.strokeStyle = 'rgba(120,220,255,0.2)'
      c.lineWidth = 1
      c.beginPath()
      for (let x = 0; x <= W; x += 8) {
        if (x === 0) c.moveTo(x, cy(x))
        else c.lineTo(x, cy(x))
      }
      c.stroke()
      c.globalAlpha = 1
    },
  })
}

// ---- Satellitenzug: a string of satellites crosses the night sky; a ground dish turns to track it ----
function satTrain(): Sim {
  let W = 0
  let H = 0
  const NS = 120
  const sx = new Float32Array(NS)
  const sy = new Float32Array(NS)
  const sp = new Float32Array(NS)
  let pass = 0
  let passDur = 9
  let ax = 0
  let ay = 0
  let bx = 0
  let by = 0
  let n = 28
  let dishA = -0.8
  let flare = 0
  let flareX = 0
  let flareY = 0
  const newPass = (first: boolean) => {
    pass = first ? 0.25 : 0
    passDur = first ? 6 : rand(8, 11)
    const fromLeft = Math.random() < 0.5
    ax = fromLeft ? -0.1 * W : 1.1 * W
    bx = fromLeft ? 1.1 * W : -0.1 * W
    ay = H * rand(0.55, 0.7)
    by = H * rand(0.3, 0.45)
    n = irand(22, 34)
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      for (let i = 0; i < NS; i++) {
        sx[i] = Math.random() * w
        sy[i] = Math.random() * h
        sp[i] = rand(0, TAU)
      }
      newPass(true)
      flare = 0
    },
    step(dt, s) {
      pass += dt / passDur
      if (pass > 1.6) newPass(false)
      if (flare <= 0 && Math.random() < dt * 0.06 && s > INTRO) {
        flare = 1
        flareX = rand(0.2, 0.8) * W
        flareY = rand(0.25, 0.5) * H
      }
      flare = Math.max(0, flare - dt * 0.5)
      // the dish points at the head of the train
      const f = clamp(pass, 0, 1)
      const hx = lerp(ax, bx, f)
      const hy = lerp(ay, by, f)
      const target = Math.atan2(hy - H * 0.9, hx - W * 0.16)
      dishA += (target - dishA) * Math.min(1, dt * 2)
    },
    draw(c, s) {
      const on = clamp(s / 0.5, 0, 1)
      c.globalCompositeOperation = 'lighter'
      // stars
      for (let i = 0; i < NS; i++) {
        c.globalAlpha = on * (0.25 + 0.25 * Math.sin(s * 2 + sp[i]))
        c.fillStyle = '#dfe8ff'
        c.fillRect(sx[i], sy[i], 1.2, 1.2)
      }
      // the train: evenly spaced points with a glint travelling along it
      const spacing = 0.022
      const intro = s < INTRO ? 1 + 1.2 * Math.exp(-s) : 1
      for (let i = 0; i < n; i++) {
        const f = pass - i * spacing
        if (f < 0 || f > 1) continue
        const x = lerp(ax, bx, f)
        const y = lerp(ay, by, f) + Math.sin(f * 3 + i) * 0.6
        const glint = Math.exp(-Math.pow(((i - s * 6) % n + n) % n - n / 2, 2) * 0.08)
        c.globalAlpha = on * Math.min(1, (0.55 + 0.45 * glint) * intro)
        blob(c, glow('230,240,255'), x, y, 3 + 4 * glint * intro)
      }
      if (flare > 0) {
        c.globalAlpha = on * Math.sin(flare * Math.PI)
        blob(c, glow('255,255,240'), flareX, flareY, 4 + 14 * Math.sin(flare * Math.PI))
      }
      c.globalCompositeOperation = 'source-over'
      // ground and a tracking dish
      c.globalAlpha = on
      c.fillStyle = '#0d0b16'
      c.beginPath()
      c.moveTo(0, H)
      c.lineTo(0, H * 0.94)
      c.quadraticCurveTo(W * 0.5, H * 0.9, W, H * 0.95)
      c.lineTo(W, H)
      c.closePath()
      c.fill()
      const dx = W * 0.16
      const dy = H * 0.9
      c.fillStyle = '#1b1a26'
      c.fillRect(dx - 3, dy, 6, H * 0.06)
      c.save()
      c.translate(dx, dy)
      c.rotate(dishA + Math.PI / 2)
      c.strokeStyle = '#8890a0'
      c.lineWidth = 3
      c.beginPath()
      c.arc(0, 8, 16, Math.PI * 1.15, Math.PI * 1.85)
      c.stroke()
      c.lineWidth = 1.2
      c.beginPath()
      c.moveTo(-9, -3)
      c.lineTo(0, -12)
      c.lineTo(9, -3)
      c.stroke()
      c.restore()
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = on * (0.5 + 0.5 * Math.sin(s * 8))
      blob(c, glow('80,255,130'), dx + 6, dy + 4, 4)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
    },
  })
}

// ---- Defragmentierung: a block map is read and rewritten until it is tidy, then scrambled again ----
function defrag(): Sim {
  let cols = 0
  let rows = 0
  let cs = 8
  let ox = 0
  let oy = 0
  // 0 empty, 1 fragmented, 2 done, 3 system (fixed)
  let grid = new Uint8Array(0)
  let read = -1
  let write = -1
  let cur = 0
  let wait = 0
  let acc = 0
  let reveal = 0
  const COL = ['rgba(255,255,255,0.06)', 'rgba(70,110,255,0.85)', 'rgba(60,230,255,0.85)', 'rgba(255,255,255,0.55)']
  const scramble = () => {
    for (let i = 0; i < grid.length; i++) {
      const r = Math.random()
      grid[i] = i < cols ? 3 : r < 0.5 ? 1 : r < 0.56 ? 3 : 0
    }
    cur = cols
    read = -1
    write = -1
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      cs = Math.max(7, Math.round(w / 34))
      cols = Math.floor((w - 24) / cs)
      rows = Math.floor((h * 0.36) / cs)
      ox = (w - cols * cs) / 2
      oy = h - 14 - rows * cs
      grid = new Uint8Array(cols * rows)
      scramble()
      reveal = 0
      wait = 0
    },
    step(dt, s) {
      reveal = Math.min(1, reveal + dt * 0.9)
      if (wait > 0) {
        wait -= dt
        if (wait <= 0) scramble()
        return
      }
      acc += dt * (s < INTRO ? 60 : 14)
      while (acc >= 1) {
        acc -= 1
        // find the next hole at the front and the last fragment at the back, move it
        while (cur < grid.length && grid[cur] !== 0 && grid[cur] !== 1) cur++
        if (cur >= grid.length) {
          wait = 2.5
          return
        }
        if (grid[cur] === 1) {
          grid[cur] = 2
          write = cur
          read = -1
          cur++
          continue
        }
        let j = grid.length - 1
        while (j > cur && grid[j] !== 1) j--
        if (j <= cur) {
          wait = 2.5
          return
        }
        grid[j] = 0
        grid[cur] = 2
        read = j
        write = cur
        cur++
      }
    },
    draw(c, s) {
      const on = clamp(s / 0.3, 0, 1)
      c.globalAlpha = on
      c.fillStyle = 'rgba(8,10,20,0.75)'
      c.beginPath()
      rrect(c, ox - 6, oy - 6, cols * cs + 12, rows * cs + 12, 4)
      c.fill()
      const shown = Math.floor(reveal * grid.length)
      for (let i = 0; i < grid.length; i++) {
        const x = ox + (i % cols) * cs
        const y = oy + Math.floor(i / cols) * cs
        let st = grid[i]
        if (i > shown) st = 0
        c.fillStyle = COL[st]
        c.fillRect(x + 1, y + 1, cs - 2, cs - 2)
      }
      const mark = (i: number, rgb: string) => {
        if (i < 0) return
        const x = ox + (i % cols) * cs
        const y = oy + Math.floor(i / cols) * cs
        c.fillStyle = `rgb(${rgb})`
        c.fillRect(x + 1, y + 1, cs - 2, cs - 2)
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = on * 0.8
        blob(c, glow(rgb), x + cs / 2, y + cs / 2, cs * 1.4)
        c.globalCompositeOperation = 'source-over'
        c.globalAlpha = on
      }
      mark(read, '255,80,70')
      mark(write, '90,255,120')
      // progress bar
      const done = grid.length ? cur / grid.length : 0
      c.fillStyle = 'rgba(255,255,255,0.12)'
      c.fillRect(ox, oy - 14, cols * cs, 4)
      c.fillStyle = 'rgba(60,230,255,0.9)'
      c.fillRect(ox, oy - 14, cols * cs * done, 4)
      if (wait > 0 && Math.sin(s * 10) > 0) {
        c.fillStyle = 'rgba(90,255,120,0.9)'
        c.fillRect(ox + cols * cs - 8, oy - 16, 8, 8)
      }
      c.globalAlpha = 1
    },
  })
}

// ---- Magnetbahn: a maglev train shoots along an elevated guideway; pylons blur past ----
function maglev(): Sim {
  let W = 0
  let H = 0
  let gy = 0
  let tx = 0
  let next = 0
  let speed = 0
  let len = 0
  let dir = 1
  let shake = 0
  let pulse = 0
  let city: number[] = []
  const launch = (s: number) => {
    dir = Math.random() < 0.5 ? 1 : -1
    tx = dir > 0 ? -len - 20 : W + 20
    speed = (s < INTRO ? 600 : rand(280, 380)) * (W / 320)
  }
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      gy = h * 0.8
      len = w * 1.3
      city = []
      for (let x = 0; x < w; x += rand(8, 18)) city.push(x, rand(0.04, 0.16) * h)
      dir = 1
      tx = -len * 0.6
      speed = 330 * (w / 320)
      next = 1e9
      shake = 1
      pulse = 0
    },
    step(dt, s) {
      if (speed > 0) {
        tx += speed * dir * dt
        if ((dir > 0 && tx > W + 30) || (dir < 0 && tx < -len - 30)) {
          speed = 0
          next = s + rand(1.2, 2.4)
        }
      } else if (s > next) {
        launch(s)
        shake = 0.6
      }
      shake = Math.max(0, shake - dt * 1.5)
      pulse += dt * 220
    },
    draw(c, s) {
      const on = clamp(s / 0.3, 0, 1)
      c.globalAlpha = on
      // distant skyline
      c.fillStyle = 'rgba(30,26,50,0.8)'
      for (let i = 0; i < city.length; i += 2) c.fillRect(city[i], gy - city[i + 1] - H * 0.02, 14, city[i + 1] + H * 0.02)
      c.fillStyle = 'rgba(255,210,120,0.35)'
      for (let i = 0; i < city.length; i += 2) {
        for (let y = gy - city[i + 1]; y < gy - 6; y += 6) if ((i * 7 + y) % 3 < 1) c.fillRect(city[i] + 4, y, 2, 2)
      }
      // guideway + pylons
      const dy = shake * Math.sin(s * 60) * 1.5
      c.fillStyle = '#4a5260'
      for (let x = 20; x < W; x += 70) c.fillRect(x, gy + 8 + dy, 8, H - gy)
      c.fillStyle = '#5d6676'
      c.fillRect(0, gy + dy, W, 9)
      c.fillStyle = 'rgba(255,255,255,0.3)'
      c.fillRect(0, gy + dy, W, 1)
      // idle energy pulses along the rail
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = on * 0.5
      for (let x = (pulse % 60) - 60; x < W; x += 60) blob(c, glow('90,180,255'), x, gy + 4 + dy, 5)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = on
      if (speed > 0) {
        const th = H * 0.05
        const y = gy - th - 4 + dy
        const x0 = tx
        const x1 = tx + len
        // speed streaks
        c.globalAlpha = on * 0.5
        c.strokeStyle = 'rgba(200,230,255,0.5)'
        c.lineWidth = 1
        for (let k = 0; k < 8; k++) {
          const yy = y + (k / 8) * th
          const tail = dir > 0 ? x0 - rand(30, 90) : x1 + rand(30, 90)
          c.beginPath()
          c.moveTo(dir > 0 ? x0 : x1, yy)
          c.lineTo(tail, yy)
          c.stroke()
        }
        c.globalAlpha = on
        // body with a pointed nose in the running direction
        const g = c.createLinearGradient(0, y, 0, y + th)
        g.addColorStop(0, '#f2f5f8')
        g.addColorStop(0.55, '#b9c2cc')
        g.addColorStop(1, '#59616c')
        c.fillStyle = g
        c.beginPath()
        if (dir > 0) {
          c.moveTo(x0, y + th * 0.25)
          c.lineTo(x1 - th * 2.2, y)
          c.quadraticCurveTo(x1, y + th * 0.3, x1, y + th)
          c.lineTo(x0, y + th)
        } else {
          c.moveTo(x1, y + th * 0.25)
          c.lineTo(x0 + th * 2.2, y)
          c.quadraticCurveTo(x0, y + th * 0.3, x0, y + th)
          c.lineTo(x1, y + th)
        }
        c.closePath()
        c.fill()
        // window band and a red stripe
        c.fillStyle = 'rgba(20,30,50,0.85)'
        c.fillRect(x0 + th, y + th * 0.25, len - th * 3.4, th * 0.25)
        c.fillStyle = '#d0302a'
        c.fillRect(x0, y + th * 0.68, len, th * 0.08)
        // car gaps
        c.fillStyle = 'rgba(0,0,0,0.5)'
        for (let k = 1; k < 4; k++) c.fillRect(x0 + (len * k) / 4, y + th * 0.1, 1.5, th * 0.9)
        // magnetic glow under the train
        c.globalCompositeOperation = 'lighter'
        const ug = c.createLinearGradient(0, y + th, 0, y + th + 6)
        ug.addColorStop(0, 'rgba(90,180,255,0.7)')
        ug.addColorStop(1, 'rgba(90,180,255,0)')
        c.fillStyle = ug
        c.fillRect(x0, y + th, len, 6)
        // headlight
        c.globalAlpha = on * 0.9
        blob(c, glow('255,250,220'), dir > 0 ? x1 : x0, y + th * 0.7, 12)
        c.globalCompositeOperation = 'source-over'
      }
      c.globalAlpha = 1
    },
  })
}

// ---- Lochstreifen: a punch head perforates paper tape; a reader shines through the holes and decodes it ----
function punchTape(): Sim {
  let W = 0
  let H = 0
  const TEXT = 'LUMEN TECHNIK ROBOTER 1101 SIGNAL OK DATEN LAEUFT '
  let tape: number[] = [] // byte per column, newest at the punch
  let off = 0
  let ci = 0
  let pitch = 9
  let ty = 0
  let th = 0
  let punchX = 0
  let readX = 0
  interface Chad { x: number; y: number; vy: number; vx: number }
  let chads: Chad[] = []
  let decoded = ''
  let lastRead = -1
  let hammer = 0
  return sim({
    layer: 'back',
    reset(w, h) {
      W = w
      H = h
      pitch = Math.max(7, Math.round(w / 36))
      th = pitch * 9.5
      ty = h * 0.86 - th / 2
      punchX = w * 0.18
      readX = w * 0.7
      tape = []
      off = 0
      ci = 0
      chads = []
      decoded = ''
      lastRead = -1
    },
    step(dt, s) {
      const v = (s < INTRO ? 110 : 34) * (W / 320)
      off += v * dt
      while (off >= pitch) {
        off -= pitch
        const ch = TEXT.charCodeAt(ci % TEXT.length)
        ci++
        tape.push(ch)
        if (tape.length > 200) tape.shift()
        hammer = 1
        for (let b = 0; b < 8; b++) {
          if ((ch >> b) & 1) chads.push({ x: punchX, y: ty + pitch * (b + (b > 2 ? 1.5 : 0.5)) + pitch * 0.4, vy: rand(10, 40), vx: rand(-10, 10) })
        }
      }
      // the column currently under the reader
      const k = tape.length - 1 - Math.floor((readX - punchX) / pitch)
      if (k >= 0 && k !== lastRead) {
        lastRead = k
        decoded = (decoded + String.fromCharCode(tape[k])).slice(-14)
      }
      hammer = Math.max(0, hammer - dt * 12)
      for (let i = chads.length - 1; i >= 0; i--) {
        const c = chads[i]
        c.vy += 400 * dt
        c.y += c.vy * dt
        c.x += c.vx * dt
        if (c.y > H + 4) chads.splice(i, 1)
      }
      if (chads.length > 120) chads.splice(0, chads.length - 120)
    },
    draw(c, s) {
      const on = clamp(s / 0.3, 0, 1)
      c.globalAlpha = on
      // tape
      c.fillStyle = '#e8dcb8'
      c.fillRect(0, ty, W, th)
      c.fillStyle = 'rgba(0,0,0,0.12)'
      c.fillRect(0, ty, W, 1.5)
      c.fillRect(0, ty + th - 1.5, W, 1.5)
      const n = tape.length
      for (let k = 0; k < n; k++) {
        const x = punchX + (n - 1 - k) * pitch + off
        if (x > W + pitch) continue
        const byte = tape[k]
        for (let b = 0; b < 8; b++) {
          const y = ty + pitch * (b + (b > 2 ? 1.5 : 0.5)) + pitch * 0.4
          if ((byte >> b) & 1) {
            const lit = Math.abs(x - readX) < pitch * 0.6
            c.fillStyle = lit ? '#fff7d0' : '#1a1622'
            c.beginPath()
            c.arc(x, y, pitch * 0.32, 0, TAU)
            c.fill()
          }
        }
        // sprocket hole
        c.fillStyle = '#1a1622'
        c.beginPath()
        c.arc(x, ty + pitch * 3.4, pitch * 0.15, 0, TAU)
        c.fill()
      }
      // blank leader to the left of the punch
      c.fillStyle = '#e8dcb8'
      c.fillRect(0, ty, punchX - pitch * 0.5, th)
      // punch block
      c.fillStyle = '#3a404a'
      c.beginPath()
      rrect(c, punchX - pitch * 1.4, ty - 14 + hammer * 4, pitch * 2.8, th + 28, 4)
      c.fill()
      c.fillStyle = '#c9a24a'
      c.fillRect(punchX - pitch * 1.4, ty - 14 + hammer * 4, pitch * 2.8, 4)
      // reader with light shining through
      c.fillStyle = 'rgba(40,46,56,0.9)'
      c.fillRect(readX - pitch, ty - 12, pitch * 2, 10)
      c.fillRect(readX - pitch, ty + th + 2, pitch * 2, 10)
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = on * 0.6
      blob(c, glow('255,240,180'), readX, ty + th / 2, th * 0.6)
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = on
      // chads
      c.fillStyle = '#e8dcb8'
      for (const ch of chads) c.fillRect(ch.x - 1, ch.y - 1, 2.5, 2.5)
      // decoded text above the reader
      c.font = `bold ${Math.round(pitch * 1.5)}px "Courier New", monospace`
      c.textAlign = 'right'
      c.textBaseline = 'bottom'
      c.fillStyle = 'rgba(120,255,160,0.9)'
      c.fillText(decoded + (Math.sin(s * 8) > 0 ? '_' : ' '), W - 14, ty - 16)
      c.globalAlpha = 1
    },
  })
}

export const FX: Record<string, Fx> = {
  // Cut-away inline-3 engine: pistons, rods and a counterweighted crank; the chambers fire in turn.
  kolbenmotor: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.75,
    frag: `${PRE}
float cov(float d, float px) { return smoothstep(px, -px, d); }
vec3 steel(vec2 q, float w, vec3 tint) { return tint * (0.55 + 0.45 * smoothstep(-w, w, -q.x)) * (0.85 + 0.15 * noise(q * 400.0)); }
void main() {
  ${T}
  vec2 p = cpf(vec2(0.5, 0.31)) * 0.84;
  float px = pxs() / fitk() * 0.84 * 1.2;
  float th = 7.0 * t + 10.0 * smoothstep(0.5, 3.0, ti) + u_seed * 20.0;
  float yc = -0.3;
  float rc = 0.068;
  float L = 0.2;
  float headY = 0.035;
  vec3 col = vec3(0.0);
  float al = 0.0;
  // block backplate
  float plate = sdBox(p - vec2(0.0, -0.13), vec2(0.36, 0.31));
  float pc = cov(plate - 0.015, px);
  col = mix(col, vec3(0.07, 0.075, 0.085) * (0.8 + 0.2 * noise(p * 60.0)), pc);
  al = max(al, pc * 0.93);
  // main shaft
  float shaft = abs(p.y - yc) - 0.014;
  float sc = cov(max(shaft, abs(p.x) - 0.37), px);
  col = mix(col, vec3(0.45, 0.47, 0.5) * (0.6 + 0.4 * smoothstep(0.014, -0.014, p.y - yc)), sc);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float xi = (fi - 1.0) * 0.215;
    float a = th + fi * TAU / 3.0;
    vec2 pin = vec2(xi + rc * sin(a), yc + rc * cos(a));
    float py = yc + rc * cos(a) + sqrt(L * L - rc * rc * sin(a) * sin(a));
    float top = py + 0.05;
    float ph = mod(a, 2.0 * TAU);
    float fire = ph < PI ? exp(-ph * 1.6) : 0.0;
    float intake = (ph > TAU && ph < TAU + PI) ? sin(ph - TAU) : 0.0;
    float exh = (ph > PI && ph < TAU) ? sin(ph - PI) : 0.0;
    vec2 q = p - vec2(xi, 0.0);
    // bore and chamber
    float bore = sdBox(q - vec2(0.0, (headY + yc + 0.08) * 0.5), vec2(0.078, (headY - yc - 0.08) * 0.5));
    float bc = cov(bore, px);
    vec3 bcol = vec3(0.025, 0.025, 0.03) + vec3(0.12) * smoothstep(0.078, 0.06, abs(q.x)) * 0.3;
    float ch = step(top, p.y) * step(p.y, headY) * bc;
    float n = fbm4(q * 22.0 + vec2(0.0, -t * 6.0) + fi * 5.0);
    vec3 fc = mix(vec3(1.0, 0.35, 0.05), vec3(1.0, 0.9, 0.6), n * fire);
    bcol += fc * fire * (0.6 + 0.9 * n) * ch * 1.6;
    bcol += vec3(0.3, 0.5, 0.9) * intake * 0.25 * n * ch;
    bcol += vec3(0.4, 0.35, 0.35) * exh * 0.2 * n * ch;
    col = mix(col, bcol, bc);
    // counterweight (opposite the pin) and crank web
    vec2 cq = p - vec2(xi, yc);
    vec2 dir = vec2(sin(a), cos(a));
    float cw = max(length(cq) - 0.085, dot(cq, dir) - 0.01);
    float web = sdSeg(cq, vec2(0.0), dir * rc) - 0.026;
    float wd = min(cw, web);
    float wc = cov(wd, px);
    vec3 wcol = vec3(0.36, 0.37, 0.4) * (0.6 + 0.4 * smoothstep(0.09, -0.09, dot(cq, vec2(0.6, -0.8))));
    wcol *= 0.85 + 0.15 * step(0.006, -wd);
    col = mix(col, wcol, wc);
    // connecting rod
    float rod = sdSeg(p, pin, vec2(xi, py)) - 0.013;
    float rc2 = cov(rod, px);
    col = mix(col, vec3(0.6, 0.62, 0.66) * (0.7 + 0.3 * smoothstep(-0.013, 0.013, -(p.x - xi))), rc2);
    float pinc = cov(length(p - pin) - 0.02, px);
    col = mix(col, vec3(0.75, 0.77, 0.8), pinc);
    col = mix(col, vec3(0.2), cov(length(p - pin) - 0.007, px));
    // piston
    vec2 pq = p - vec2(xi, py + 0.012);
    float pis = sdBox(pq, vec2(0.072, 0.038));
    float pcv = cov(pis, px);
    vec3 pcol = vec3(0.7, 0.72, 0.76) * (0.6 + 0.4 * smoothstep(0.072, -0.072, pq.x));
    pcol *= 1.0 - 0.5 * step(abs(fract((pq.y - 0.012) * 120.0) - 0.5), 0.18) * step(0.006, pq.y);
    pcol += vec3(1.0, 0.45, 0.1) * fire * smoothstep(0.0, 0.038, pq.y) * 0.5;
    col = mix(col, pcol, pcv);
    col = mix(col, vec3(0.25), cov(length(p - vec2(xi, py)) - 0.01, px));
    // head, valves, spark plug
    float head = sdBox(q - vec2(0.0, headY + 0.045), vec2(0.1, 0.045));
    col = mix(col, vec3(0.22, 0.23, 0.26) * (0.8 + 0.2 * noise(q * 90.0)), cov(head, px));
    for (int v = 0; v < 2; v++) {
      float side = v == 0 ? -1.0 : 1.0;
      float lift = (v == 0 ? intake : exh) * 0.022;
      vec2 vq = q - vec2(side * 0.038, headY - lift);
      float vh = sdBox(vq, vec2(0.02, 0.005));
      float stem = sdBox(vq - vec2(0.0, 0.045), vec2(0.004, 0.045));
      vec3 vcol = v == 0 ? vec3(0.6, 0.62, 0.68) : mix(vec3(0.55, 0.5, 0.48), vec3(1.0, 0.35, 0.1), exh * 0.6);
      col = mix(col, vcol, cov(min(vh, stem), px));
    }
    float plug = sdBox(q - vec2(0.0, headY + 0.07), vec2(0.009, 0.05));
    col = mix(col, vec3(0.9, 0.9, 0.85), cov(plug, px));
    float spark = exp(-length(q - vec2(0.0, headY - 0.005)) * 90.0) * smoothstep(0.35, 0.0, ph) * step(ph, 0.35);
    col += vec3(0.7, 0.85, 1.0) * spark * 2.5;
    // exhaust glow on the right of the head
    col += vec3(1.0, 0.3, 0.05) * exh * exp(-length(q - vec2(0.09, headY + 0.03)) * 30.0) * 0.4;
  }
  float on = smoothstep(0.0, 0.5, ti);
  col *= (0.85 + 0.45 * u_k) * on;
  outp(col * al, al * on);
}`,
  },

  // Amber air-traffic radar scope: phosphor sweep, coastline returns, moving contacts and a CRT power-on.
  radarschirm: {
    kind: 'gl',
    layer: 'back',
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cpf(vec2(0.5, 0.5));
  float on = smoothstep(0.0, 0.7, ti);
  float R = 0.46 * (0.15 + 0.85 * smoothstep(0.0, 0.5, ti));
  float r = length(p) / R;
  float a = atan(p.y, p.x);
  float sw = t * 1.15 + 5.0 * (1.0 - exp(-ti * 0.9));
  float b = -sw;
  float lag = mod(a - b, TAU);
  float px = pxs() / fitk() / R;
  vec3 ph = vec3(1.0, 0.62, 0.18);
  vec3 col = vec3(0.0);
  float al = 0.0;
  if (r < 1.0) {
    al = 0.88;
    col = vec3(0.05, 0.028, 0.008);
    float trail = exp(-lag * 2.2);
    col += ph * trail * 0.22;
    col += ph * exp(-lag * 45.0) * 0.9;
    // range rings and bearing lines
    float ring = abs(fract(r * 4.0 + 0.5) - 0.5) / 4.0;
    col += ph * line(ring, px * 0.6) * 0.28;
    float ax = min(abs(p.x), abs(p.y)) / R;
    col += ph * line(ax, px * 0.6) * 0.22;
    float dg = min(abs(p.x - p.y), abs(p.x + p.y)) * 0.7071 / R;
    col += ph * line(dg, px * 0.5) * 0.1;
    // coastline / ground clutter
    vec2 lp = p * 5.0 + vec2(u_seed * 20.0, 3.0);
    float land = fbm4(lp);
    float coast = smoothstep(0.56, 0.6, land) * (0.5 + 0.5 * noise(p * 90.0));
    col += ph * coast * (0.08 + 0.7 * exp(-lag * 0.7)) * smoothstep(0.08, 0.2, r);
    // contacts
    for (int i = 0; i < 7; i++) {
      float fi = float(i);
      vec2 st = vec2(hash1(fi + u_seed * 7.0), hash1(fi * 3.1 + 2.0)) * 2.0 - 1.0;
      vec2 vel = (vec2(hash1(fi + 9.0), hash1(fi + 17.0)) - 0.5) * 0.04;
      vec2 cpos = st * 0.8 + vel * t;
      cpos = mod(cpos + 1.0, 2.0) - 1.0;
      if (length(cpos) > 0.95) continue;
      float ta = atan(cpos.y, cpos.x);
      float tl = mod(ta - b, TAU);
      float br = exp(-tl * 0.45);
      float dd = length(p / R - cpos);
      col += vec3(1.0, 0.88, 0.55) * smoothstep(0.035, 0.012, dd) * br * 1.4;
      col += ph * exp(-dd * 40.0) * br * 0.3;
    }
    // power-on flash
    col += ph * (1.0 - smoothstep(0.0, 1.2, ti)) * 0.7 * (1.0 - r * 0.5);
    col *= 0.93 + 0.07 * sin(gl_FragCoord.y * 2.0);
  }
  // bezel and degree ticks
  float bz = smoothstep(1.0 + px, 1.0, r) - smoothstep(1.09, 1.09 - px, r);
  bz = (1.0 - step(r, 1.0)) * smoothstep(1.1, 1.08, r);
  float deg = a / TAU * 360.0;
  float tk = abs(fract(deg / 10.0 + 0.5) - 0.5) * 10.0;
  float big = abs(fract(deg / 30.0 + 0.5) - 0.5) * 30.0;
  float tick = (1.0 - step(0.25, tk * r * R * 0.6)) * step(1.0, r) * step(r, mix(1.03, 1.06, step(big, 0.6)));
  col += bz * vec3(0.07, 0.08, 0.08) * (0.7 + 0.3 * p.y / R);
  col += ph * tick * 0.5;
  al = max(al, bz * 0.95);
  col += ph * line(abs(r - 1.0), px * 0.8) * 0.6;
  float k = on * (0.6 + 0.4 * u_k);
  outp(col * k, al * on);
}`,
  },

  // Lissajous figures on a graticule, the beam draws itself in and morphs through frequency ratios.
  oszilloskop: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5));
  float asp = aspect();
  float px = pxs();
  vec2 sz = vec2(asp * 0.5 - 0.05, 0.44);
  float inside = step(abs(p.x), sz.x) * step(abs(p.y), sz.y);
  vec3 ph = vec3(0.35, 1.0, 0.8);
  vec3 col = vec3(0.01, 0.03, 0.035) * inside;
  float al = inside * 0.85;
  // graticule: 10 × 8 divisions with minor ticks on the axes
  vec2 dv = sz / vec2(5.0, 4.0);
  vec2 g = abs(fract(p / dv + 0.5) - 0.5) * dv;
  float grid = line(min(g.x, g.y), px * 0.4) * 0.16;
  vec2 m = abs(fract(p / (dv / 5.0) + 0.5) - 0.5) * dv / 5.0;
  float minor = line(m.x, px * 0.4) * step(abs(p.y), 0.012) + line(m.y, px * 0.4) * step(abs(p.x), 0.012);
  col += ph * (grid + minor * 0.12 + line(min(abs(p.x), abs(p.y)), px * 0.5) * 0.12) * inside;
  // which figure
  float seg = floor(t / 9.0);
  float lt = t - seg * 9.0;
  float pick = mod(seg + floor(u_seed * 5.0), 5.0);
  float fa = 3.0; float fb = 2.0;
  if (pick > 0.5) { fa = 5.0; fb = 4.0; }
  if (pick > 1.5) { fa = 1.0; fb = 3.0; }
  if (pick > 2.5) { fa = 3.0; fb = 4.0; }
  if (pick > 3.5) { fa = 5.0; fb = 2.0; }
  float env = smoothstep(0.0, 0.8, lt) * smoothstep(9.0, 8.2, lt);
  float ia = smoothstep(0.2, 1.4, ti);
  float ib = smoothstep(0.9, 2.2, ti);
  env = ti < 9.0 ? smoothstep(9.0, 8.2, lt) : env;
  if (ti < 9.0) { fa = 3.0; fb = 2.0; }
  float ax = sz.x * 0.82 * env * ia + 0.02;
  float ay = sz.y * 0.82 * env * ib;
  float phs = t * 0.6;
  float prog = smoothstep(0.0, 1.6, ti);
  float acc = 0.0;
  vec2 prev = vec2(ax * sin(phs), 0.0);
  for (int i = 1; i <= 110; i++) {
    float s = float(i) / 110.0;
    if (s > prog) break;
    float u = s * TAU;
    vec2 cur = vec2(ax * sin(fa * u + phs), ay * sin(fb * u));
    float d = sdSeg(p, prev, cur);
    float sl = length(cur - prev) + 0.004;
    acc = max(acc, (exp(-d * d / (px * px * 3.0)) + exp(-d * 60.0) * 0.18) * clamp(0.025 / sl, 0.45, 1.6));
    prev = cur;
  }
  col += ph * acc * (0.8 + 0.4 * u_k) * inside;
  col += vec3(0.8, 1.0, 0.95) * clamp(acc - 0.9, 0.0, 1.0) * 0.6 * inside;
  // bezel
  float frame = sdBox(p, sz);
  float bz = smoothstep(0.035, 0.03, frame) * step(0.0, frame);
  col += vec3(0.06, 0.065, 0.07) * bz;
  al = max(al, bz * 0.95);
  float on = smoothstep(0.0, 0.4, ti);
  float k = on * (0.65 + 0.35 * u_k);
  outp(col * k, al * on);
}`,
  },

  // Holographic globe: dot-matrix continents, lat/long grid on both faces, a data ring and a projector.
  hologlobus: {
    kind: 'gl',
    layer: 'back',
    frag: `${PRE}
float landAt(vec3 n) { return noise3(n * 2.3 + u_seed * 9.0) * 0.65 + noise3(n * 5.1 + 3.0) * 0.35; }
vec3 surf(vec3 n, float face, float t) {
  vec3 cy = vec3(0.3, 0.85, 1.0);
  float lat = asin(clamp(n.y, -1.0, 1.0));
  float lon = atan(n.z, n.x);
  float gl = abs(fract(lat / (PI / 12.0) + 0.5) - 0.5);
  float go = abs(fract(lon / (PI / 12.0) + 0.5) - 0.5) * cos(lat);
  float grid = smoothstep(0.035, 0.0, min(gl, go));
  vec2 cell = vec2(lon * 18.0 / PI, lat * 18.0 / PI);
  vec2 f = fract(cell) - 0.5;
  float land = smoothstep(0.52, 0.56, landAt(n));
  float dotm = smoothstep(0.32, 0.18, length(f)) * land;
  float ping = smoothstep(0.98, 1.0, hash(floor(cell) + floor(t * 2.0))) * land;
  return cy * (grid * 0.35 + dotm * 0.9) * face + vec3(1.0, 0.6, 0.3) * ping * face * 1.5;
}
void main() {
  ${T}
  vec2 p = cpf(vec2(0.5, 0.5)) * 0.85;
  float R = 0.3;
  float build = smoothstep(0.2, 2.4, ti);
  float yb = mix(-R - 0.02, R + 0.25, build);
  vec3 cy = vec3(0.3, 0.85, 1.0);
  vec3 col = vec3(0.0);
  float d = length(p);
  float ry = t * 0.35 + u_seed * 6.0 + (1.0 - build) * 3.0;
  float tilt = 0.4;
  if (d < R) {
    float z = sqrt(R * R - d * d);
    for (int k = 0; k < 2; k++) {
      float face = k == 0 ? 1.0 : 0.35;
      vec3 n = vec3(p.x, p.y, k == 0 ? z : -z) / R;
      n.yz = rot(tilt) * n.yz;
      n.xz = rot(ry) * n.xz;
      col += surf(n, face, t);
    }
    float fr = pow(1.0 - z / R, 2.5);
    col += cy * fr * 0.8;
    col += cy * 0.05;
  }
  col += cy * exp(-max(d - R, 0.0) * 28.0) * 0.25 * step(R, d);
  // data ring
  vec2 q = p / vec2(0.42, 0.09);
  float qd = abs(length(q) - 1.0) * 0.09;
  float front = step(q.y, 0.0);
  float hidden = (1.0 - front) * step(d, R);
  float qa = atan(q.y, q.x);
  float dots = step(0.55, fract(qa * 40.0 / TAU - t * 0.8));
  col += cy * line(qd, pxs() * 0.6) * (0.5 + 0.8 * dots) * (1.0 - hidden * 0.85);
  // projector cone and emitter
  float ey = -0.43;
  float h = clamp((p.y - ey) / (0.0 - ey), 0.0, 1.0);
  float cone = smoothstep(R * h + 0.01, R * h * 0.85, abs(p.x)) * step(ey, p.y) * step(p.y, 0.0);
  float streak = 0.5 + 0.5 * noise(vec2(p.x * 60.0, p.y * 6.0 - t * 3.0));
  col += cy * cone * 0.12 * streak;
  vec2 ep = (p - vec2(0.0, ey)) / vec2(0.12, 0.025);
  col += cy * exp(-dot(ep, ep) * 2.0) * 0.9;
  col += cy * line(abs(length(ep) - 1.0) * 0.025, pxs() * 0.7) * 0.6;
  // build clip with a bright scan edge
  float clip = smoothstep(yb + 0.004, yb, p.y);
  col *= clip;
  col += cy * exp(-abs(p.y - yb) * 140.0) * step(d, R + 0.02) * (1.0 - build) * 2.0;
  // scanlines and flicker
  col *= 0.8 + 0.2 * sin(gl_FragCoord.y * 1.6 - t * 8.0);
  col *= 0.9 + 0.1 * noise(vec2(t * 18.0, 0.0));
  col *= 0.7 + 0.5 * u_k;
  outp(col, 0.0);
}`,
  },

  // Tokamak: a twisted plasma ring ignites inside D-shaped field coils around a central solenoid.
  fusionsreaktor: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${PRE}
float sdSolid(vec3 q) {
  float phi = atan(q.z, q.x);
  float sec = TAU / 8.0;
  float ps = mod(phi + sec * 0.5, sec) - sec * 0.5;
  float rr = length(q.xz);
  vec3 l = vec3(rr * cos(ps) - 1.0, q.y, rr * sin(ps));
  vec2 dl = vec2(l.x, l.y * 0.78);
  float coil = length(vec2(length(dl) - 0.3, l.z)) - 0.026;
  float sol = max(length(q.xz) - 0.26, abs(q.y) - 0.55);
  return min(coil, sol);
}
void main() {
  ${T}
  vec2 p = cpf(vec2(0.5, 0.5));
  float yaw = t * 0.12 + u_seed * 6.0;
  vec3 ro = vec3(0.0, 1.35, -3.3);
  ro.xz = rot(yaw) * ro.xz;
  vec3 fw = normalize(-ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(fw * 1.25 + rt * p.x + up * p.y);
  // bounding sphere
  float bb = dot(ro, rd);
  float cc = dot(ro, ro) - 2.0;
  float disc = bb * bb - cc;
  vec3 col = vec3(0.0);
  float al = 0.0;
  float ign = smoothstep(0.6, 2.2, ti);
  float flash = exp(-pow((ti - 1.0) * 2.2, 2.0));
  float front = clamp((ti - 0.7) * 2.6, 0.0, PI + 0.01);
  if (disc > 0.0) {
    float tt = -bb - sqrt(disc);
    float tf = -bb + sqrt(disc);
    tt = max(tt, 0.0);
    float hit = 0.0;
    vec3 hp = vec3(0.0);
    for (int i = 0; i < 64; i++) {
      if (tt > tf) break;
      vec3 q = ro + rd * tt;
      float sd = sdSolid(q);
      if (sd < 0.004) { hit = 1.0; hp = q; break; }
      float rr = length(q.xz);
      float phi = atan(q.z, q.x);
      float th = atan(q.y, rr - 1.0);
      float dm = length(vec2(rr - 1.0, q.y));
      float core = exp(-dm * dm * 26.0);
      float twist = 0.55 + 0.45 * sin(phi * 18.0 + th * 3.0 - t * 5.0);
      float fil = noise3(vec3(cos(phi) * 3.0, sin(phi) * 3.0, th * 1.5) * 2.0 + vec3(0.0, 0.0, t * 0.8));
      float lit = smoothstep(front, front - 0.6, abs(mod(phi - u_seed * 6.0 + PI, TAU) - PI));
      float dens = core * (0.35 + 0.9 * twist * fil) * lit * ign;
      float stp = clamp(sd, 0.02, 0.06);
      vec3 pc = mix(vec3(0.55, 0.18, 1.0), vec3(1.0, 0.55, 0.85), clamp(core * 1.3, 0.0, 1.0));
      pc = mix(pc, vec3(1.0, 0.95, 1.0), clamp(dens - 0.7, 0.0, 1.0));
      col += pc * dens * stp * 14.0 * (1.0 - al);
      al += dens * stp * 3.5 * (1.0 - al);
      tt += stp;
    }
    if (hit > 0.5) {
      vec2 e = vec2(0.003, 0.0);
      vec3 n = normalize(vec3(sdSolid(hp + e.xyy) - sdSolid(hp - e.xyy), sdSolid(hp + e.yxy) - sdSolid(hp - e.yxy), sdSolid(hp + e.yyx) - sdSolid(hp - e.yyx)));
      vec3 toRing = vec3(normalize(hp.xz).x, 0.0, normalize(hp.xz).y) - hp;
      float lr = max(dot(n, normalize(toRing)), 0.0) / (1.0 + dot(toRing, toRing) * 2.0);
      float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
      vec3 mc = vec3(0.05, 0.055, 0.065) + vec3(0.85, 0.5, 0.3) * lr * (0.3 + 1.6 * ign) + vec3(0.6, 0.4, 0.9) * rim * 0.3 * ign;
      mc *= 0.7 + 0.3 * noise(hp.xy * 40.0);
      col += mc * (1.0 - al);
      al = 1.0;
    }
  }
  // glow halo and the ignition flash
  col += vec3(0.7, 0.35, 1.0) * flash * 0.5 * exp(-length(p) * 2.0);
  col *= 0.65 + 0.45 * u_k;
  outp(tmap(col * 1.2), al * 0.95);
}`,
  },

  'schweissroboter': perCard(weldBots),
  drohnenshow: perCard(droneShow),
  nixieroehren: perCard(nixie),
  vitalmonitor: perCard(vitals),
  blaupause: perCard(blueprint),
  // Top-down circuit board: traces under green solder mask, vias, SMD parts and ICs, current pulses.
  platinenflug: {
    kind: 'gl',
    layer: 'back',
    frag: `${PRE}
float conn(vec2 id, float k) { return step(0.5, hash(id * 1.37 + k * 17.1 + floor(u_seed * 50.0))); }
void main() {
  ${T}
  vec2 p0 = cp(vec2(0.5));
  vec2 p = p0 + vec2(t * 0.018, t * 0.007);
  float px = pxs();
  float S = 13.0;
  vec2 g = p * S;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float R = conn(id, 1.0);
  float L = conn(id - vec2(1.0, 0.0), 1.0);
  float U = conn(id, 2.0);
  float D = conn(id - vec2(0.0, 1.0), 2.0);
  float w = 0.07;
  float d = 9.0;
  if (R > 0.5) d = min(d, sdSeg(f, vec2(0.0), vec2(0.5, 0.0)));
  if (L > 0.5) d = min(d, sdSeg(f, vec2(0.0), vec2(-0.5, 0.0)));
  if (U > 0.5) d = min(d, sdSeg(f, vec2(0.0), vec2(0.0, 0.5)));
  if (D > 0.5) d = min(d, sdSeg(f, vec2(0.0), vec2(0.0, -0.5)));
  float deg = R + L + U + D;
  float hasT = step(0.5, deg);
  float tr = smoothstep(w + 0.04, w, d) * hasT;
  float via = step(0.62, hash(id + 5.3)) * hasT * step(deg, 2.5);
  float vd = length(f);
  float viaRing = smoothstep(0.2, 0.17, vd) * via;
  float viaHole = smoothstep(0.09, 0.07, vd) * via;
  // board colours
  vec3 mask = vec3(0.02, 0.2, 0.11) * (0.85 + 0.15 * noise(p * 300.0));
  vec3 col = mask;
  col = mix(col, vec3(0.07, 0.42, 0.2), tr);
  col += vec3(0.05, 0.12, 0.06) * smoothstep(w + 0.1, w, d) * hasT * (1.0 - tr);
  col = mix(col, vec3(0.85, 0.66, 0.3), viaRing);
  col = mix(col, vec3(0.02), viaHole);
  // lone SMD resistors / caps on empty cells
  float lone = (1.0 - hasT) * step(0.55, hash(id + 2.2));
  vec2 rf = hash(id + 9.0) > 0.5 ? f : f.yx;
  float body = step(sdBox(rf, vec2(0.28, 0.13)), 0.0) * lone;
  float pads = step(sdBox(vec2(abs(rf.x) - 0.3, rf.y), vec2(0.08, 0.14)), 0.0) * lone;
  col = mix(col, vec3(0.75, 0.75, 0.72), pads);
  col = mix(col, hash(id + 4.0) > 0.5 ? vec3(0.06) : vec3(0.55, 0.4, 0.25), body);
  // ICs on a coarse grid
  vec2 g2 = p * 3.2;
  vec2 i2 = floor(g2);
  vec2 f2 = fract(g2) - 0.5;
  float ic = step(0.62, hash(i2 + 31.0 + floor(u_seed * 20.0)));
  vec2 hs = vec2(0.26, 0.2);
  float icb = sdBox(f2, hs);
  float pinz = step(abs(fract(f2.x * 14.0) - 0.5), 0.22) * step(abs(abs(f2.y) - hs.y - 0.035), 0.035) * step(abs(f2.x), hs.x - 0.02);
  float silk = smoothstep(0.012, 0.0, abs(sdBox(f2, hs + 0.08)));
  col = mix(col, vec3(0.92, 0.94, 0.9), silk * ic * 0.7);
  col = mix(col, vec3(0.78, 0.78, 0.76), pinz * ic);
  float icIn = step(icb, 0.0) * ic;
  vec3 epoxy = vec3(0.05, 0.05, 0.06) + vec3(0.06) * smoothstep(0.0, -0.02, icb) * (0.5 + 0.5 * f2.y / hs.y);
  epoxy += vec3(0.22) * smoothstep(0.03, 0.02, length(f2 - vec2(-hs.x + 0.06, hs.y - 0.06)));
  col = mix(col, epoxy, icIn);
  // power-up wave + current pulses
  float wave = ti * 0.55 - length(p0) * 1.2;
  float powered = smoothstep(0.0, 0.15, wave);
  float front = exp(-pow(wave * 8.0, 2.0)) * step(-0.2, wave);
  float along = (R + L > 0.5 && abs(f.y) < w + 0.03) ? g.x : g.y;
  float lane = (R + L > 0.5 && abs(f.y) < w + 0.03) ? id.y : id.x;
  float pul = fract(along * 0.12 - t * (0.35 + 0.3 * hash(vec2(lane, 3.0))) + hash(vec2(lane, 7.0)));
  float pulse = smoothstep(0.06, 0.0, pul) * tr * (1.0 - icIn);
  vec3 glowc = vec3(0.35, 1.0, 0.75);
  col += glowc * pulse * 1.3 * powered;
  col += glowc * front * tr * 1.5;
  col += vec3(0.6, 1.0, 0.8) * front * 0.15;
  col += vec3(1.0, 0.3, 0.2) * viaRing * step(0.9, hash(id + floor(t * 2.0))) * powered * 0.8;
  float on = smoothstep(0.0, 0.8, ti);
  float vg = 1.0 - 0.35 * dot(p0, p0) * 2.0;
  col *= vg * (0.55 + 0.35 * u_k) * on;
  outp(col, 0.92 * on);
}`,
  },

  // Flight down a square data shaft: glyph panels, packet streaks, gates and a hot core ahead.
  datentunnel: {
    kind: 'gl',
    layer: 'back',
    frag: `${PRE}
float glyph(vec2 cell, vec2 f, float t) {
  vec2 sub = floor(f * vec2(3.0, 5.0));
  float h = hash(cell + sub * 0.13 + floor(t * (1.0 + 3.0 * hash(cell))) * 0.71);
  float inset = step(0.12, fract(f.x * 3.0)) * step(0.12, fract(f.y * 5.0));
  return step(0.45, h) * inset;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5));
  float spd = 2.0 + 14.0 * exp(-ti * 0.9);
  float z0 = t * 2.0 + 14.0 * (1.0 - exp(-ti * 0.9)) / 0.9;
  vec2 q = rot(t * 0.12 + sin(t * 0.3) * 0.4) * p;
  vec3 rd = normalize(vec3(q, 0.9));
  float tx = 1.0 / max(abs(rd.x), 1e-3);
  float ty = 0.75 / max(abs(rd.y), 1e-3);
  float th = min(tx, ty);
  bool side = tx < ty;
  float z = th * rd.z + z0;
  float u = side ? rd.y * th / 0.75 : rd.x * th;
  float wall = side ? (rd.x > 0.0 ? 0.0 : 1.0) : (rd.y > 0.0 ? 2.0 : 3.0);
  vec3 wc = wall < 0.5 ? vec3(0.2, 0.8, 1.0) : wall < 1.5 ? vec3(1.0, 0.3, 0.8) : wall < 2.5 ? vec3(0.5, 0.4, 1.0) : vec3(0.2, 1.0, 0.6);
  vec2 uv = vec2(u * 6.0, z * 1.5);
  vec2 cell = floor(uv) + wall * 31.0;
  vec2 cf = fract(uv);
  float panel = step(0.06, cf.x) * step(0.06, cf.y) * step(cf.x, 0.94) * step(cf.y, 0.94);
  vec2 gf = clamp((cf - 0.15) / 0.7, 0.0, 1.0);
  float gl = glyph(cell, gf, t) * step(0.3, hash(cell + 1.0)) * panel;
  float fog = exp(-th * 0.16);
  vec3 col = wc * gl * 0.9 * fog;
  col += wc * panel * 0.05 * fog;
  // packet streaks along z
  float lane = floor(u * 12.0);
  float lf = abs(fract(u * 12.0) - 0.5);
  float pk = fract(z * 0.1 + hash(vec2(lane, wall)) * 7.0 - t * (0.3 + hash(vec2(lane, wall + 4.0))));
  col += vec3(1.0) * smoothstep(0.08, 0.0, lf) * smoothstep(0.85, 1.0, pk) * step(0.6, hash(vec2(lane, wall + 9.0))) * fog * 1.4;
  // gates
  float gate = smoothstep(0.08, 0.0, abs(fract(z * 0.08) - 0.5) - 0.42);
  col += wc * gate * 0.6 * fog;
  // edges where walls meet
  float edge = smoothstep(0.92, 1.0, max(abs(rd.x) * th, abs(rd.y) * th / 0.75) * 0.0 + abs(u));
  col += wc * edge * 0.3 * fog;
  // core light far ahead
  col += vec3(0.7, 0.9, 1.0) * exp(-length(q) * 9.0) * (0.6 + 0.4 * sin(t * 3.0));
  col += vec3(0.5, 0.7, 1.0) * exp(-ti * 1.2) * exp(-length(q) * 3.0) * 1.5;
  col *= (0.55 + 0.45 * u_k) * smoothstep(0.0, 0.5, ti);
  float a = 0.9 * smoothstep(0.0, 0.5, ti);
  outp(tmap(col * 1.2) * a, a);
}`,
  },

  // Circuit frame: copper traces etch in from the card corners, data pulses race around the border, corner chips blink.
  leiterbahnen: {
    kind: 'gl',
    layer: 'over',
    scale: 0.75,
    frag: `${PRE}
void main() {
  ${T}
  float asp = aspect();
  vec2 q = vec2(v_uv.x * asp, v_uv.y);
  float dl = q.x;
  float dr = asp - q.x;
  float db = q.y;
  float dtp = 1.0 - q.y;
  float d = min(min(dl, dr), min(db, dtp));
  float u = q.x;
  float side = 3.0;
  if (d == dl) { u = q.y; side = 0.0; }
  else if (d == dr) { u = 1.0 - q.y; side = 1.0; }
  else if (d == db) { u = asp - q.x; side = 2.0; }
  float len = side < 1.5 ? 1.0 : asp;
  float cdist = min(u, len - u);
  float px = pxs();
  vec3 col = vec3(0.0);
  float al = 0.0;
  vec3 copper = vec3(0.85, 0.55, 0.25);
  vec3 cyan = vec3(0.45, 1.0, 0.9);
  if (d < 0.1) {
    for (int k = 0; k < 4; k++) {
      float fk = float(k);
      float dk = 0.014 + fk * 0.018;
      float cu = u * 7.0 + fk * 1.7 + side * 3.1;
      float cell = floor(cu);
      float fu = fract(cu);
      float on = step(0.3, hash(vec2(cell, fk + side * 5.0)));
      float tr = abs(d - dk);
      float seg = on * step(0.08, fu) * step(fu, 0.92);
      float trace = smoothstep(0.0022 + px, 0.0022, tr) * seg;
      float uu = (fu < 0.5 ? fu - 0.08 : fu - 0.92) / 7.0;
      float pr = length(vec2(uu, d - dk));
      float pad = on * smoothstep(0.0055 + px, 0.0055, pr);
      float hole = on * smoothstep(0.0022 + px, 0.0022, pr);
      float front = cdist * 0.6 + fk * 0.03;
      float reveal = smoothstep(0.0, 0.03, ti * 0.35 - front);
      float m = max(trace, pad) * reveal;
      col += copper * (trace * 0.5 + pad * 0.75) * reveal;
      col -= copper * hole * 0.6 * reveal;
      al = max(al, m * 0.6);
      // data pulses on the traces, plus the etching surge in the intro
      float dir = mod(fk + side, 2.0) < 0.5 ? 1.0 : -1.0;
      float ph = fract(u * 1.3 * dir - t * (0.18 + 0.05 * fk) + hash(vec2(fk, side)));
      float pulse = exp(-pow((ph - 0.5) * 28.0, 2.0)) * seg * reveal;
      float surge = exp(-abs(ti * 0.35 - front) * 60.0) * on * step(ti, 4.5);
      float glo = (pulse + surge * 1.5) * (trace + pad + exp(-tr * 500.0) * 0.4 * seg);
      col += cyan * glo;
      al = max(al, min(1.0, glo));
    }
  }
  // corner chips
  vec2 cq = vec2(min(q.x, asp - q.x), min(q.y, 1.0 - q.y)) - vec2(0.06);
  float chip = sdBox(cq, vec2(0.024));
  float pins = step(abs(chip - 0.006), 0.005) * step(0.5, fract((cq.x + cq.y) * 140.0)) * step(min(abs(cq.x), abs(cq.y)), 0.021);
  float chipOn = smoothstep(0.2, 0.9, ti);
  float cb = smoothstep(px, -px, chip) * chipOn;
  col = mix(col, vec3(0.06, 0.065, 0.075), cb * 0.9);
  col += vec3(0.75, 0.75, 0.7) * pins * 0.45 * chipOn;
  al = max(al, max(cb * 0.85, pins * 0.5 * chipOn));
  vec2 cid = step(vec2(asp * 0.5, 0.5), q);
  float blink = step(0.5, fract(t * 0.9 + hash(cid) * 3.0));
  float led = exp(-length(cq - vec2(0.012, 0.012)) * 420.0) * (0.4 + 1.2 * blink) * chipOn;
  col += vec3(0.3, 1.0, 0.45) * led;
  float on = smoothstep(0.0, 0.3, ti);
  col *= (0.75 + 0.35 * u_k) * on;
  outp(col, al * on);
}`,
  },

  // A red laser plane sweeps the card like a 3D scanner and leaves a fading point grid behind.
  laserscanner: {
    kind: 'gl',
    scale: 0.6,
    frag: `${PRE}
void main() {
  ${T}
  vec2 uv = v_uv;
  float asp = aspect();
  vec2 p = vec2((uv.x - 0.5) * asp, uv.y);
  float px = pxs();
  // sweep position (1 = top, 0 = bottom); two fast passes in the intro, then every ~7 s
  float per = 7.0;
  float ys;
  float since;
  if (ti < 3.0) {
    float ph = ti / 1.5;
    float f = fract(ph);
    ys = mod(floor(ph), 2.0) < 0.5 ? 1.05 - f * 1.1 : -0.05 + f * 1.1;
    since = 0.0;
  } else {
    float lt = mod(t - 3.0, per);
    ys = 1.05 - clamp(lt / 2.2, 0.0, 1.0) * 1.1;
    since = lt;
  }
  float dir = 1.0;
  float d = p.y - ys;
  vec3 red = vec3(1.0, 0.12, 0.08);
  float active = step(since, 2.25);
  // the beam line with a hot core
  float core = exp(-d * d / (px * px * 2.0));
  float halo = exp(-abs(d) * 60.0);
  float speck = 0.6 + 0.4 * noise(vec2(p.x * 400.0, t * 60.0));
  vec3 col = red * (halo * 0.5 + core * 1.2) * speck * active;
  col += vec3(1.0, 0.8, 0.7) * core * 0.6 * active;
  // emitter fan from above the top edge
  vec2 em = vec2(0.0, 1.25);
  float fanW = abs(p.x) / max(em.y - p.y, 1e-3) * (em.y - ys);
  float inFan = step(p.y, em.y) * step(ys, p.y) * step(fanW, asp * 0.5 + 0.02);
  float dust = noise(p * vec2(40.0, 12.0) + vec2(0.0, -t * 1.5));
  col += red * inFan * 0.05 * (0.5 + dust) * active;
  // scanned point cloud behind the beam (above it after a downward pass)
  vec2 gp = p * 34.0;
  vec2 gf = fract(gp) - 0.5;
  vec2 gi = floor(gp);
  float hgt = fbm4(gi * 0.12 + u_seed * 10.0);
  gf.y += (hgt - 0.5) * 0.6;
  float dotm = smoothstep(0.16, 0.06, length(gf));
  float behind = step(ys, p.y);
  float age = ti < 3.0 ? (p.y - ys) * 1.5 : since - (1.05 - p.y) / 1.1 * 2.2;
  float fadeP = behind * exp(-max(age, 0.0) * 0.9) * smoothstep(0.0, 0.02, p.y - ys);
  col += red * dotm * fadeP * (0.35 + 0.5 * hgt);
  // corner brackets (always, faint)
  vec2 e = min(uv, 1.0 - uv) * vec2(asp, 1.0);
  float br = (step(e.x, 0.05) * step(e.y, 0.008) + step(e.y, 0.05) * step(e.x, 0.008)) * step(min(e.x, e.y), 0.008);
  col += red * br * (0.4 + 0.3 * sin(t * 3.0));
  float mid = 1.0 - 0.45 * exp(-pow(p.x / asp * 2.0, 2.0) * 2.0) * smoothstep(0.2, 0.5, p.y) * smoothstep(0.8, 0.5, p.y);
  col *= mid * (0.75 + 0.25 * u_k);
  outp(col, 0.0);
}`,
  },

  fliessband: perCard(conveyor),
  datenpakete: perCard(packets),
  '3d-drucker': perCard(printer3d),
  teilchenkollision: perCard(collider),
  // Mechanical camera eye: bolted housing, iris blades that snap open, a red lens that looks around.
  roboterauge: {
    kind: 'gl',
    layer: 'back',
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cpf(vec2(0.5, 0.52));
  float r = length(p);
  float a = atan(p.y, p.x);
  float px = pxs() / fitk();
  float R2 = 0.43;
  float R1 = 0.33;
  vec3 col = vec3(0.0);
  float al = 0.0;
  // aperture: closed → snaps open with overshoot → breathes; blinks now and then
  float open = smoothstep(0.5, 1.1, ti) * (1.0 + 0.25 * exp(-(ti - 1.1) * 3.0) * sin((ti - 1.1) * 12.0) * step(1.1, ti));
  open *= 0.75 + 0.12 * sin(t * 0.7);
  float bk = mod(t + u_seed * 7.0, 6.5);
  open *= 1.0 - (smoothstep(0.0, 0.08, bk) - smoothstep(0.12, 0.26, bk)) * step(3.0, ti);
  float n = 8.0;
  float seg = TAU / n;
  float am = mod(a + t * 0.05, seg) - seg * 0.5;
  float ra = R1 * 0.82 * open;
  float poly = ra * cos(seg * 0.5) / cos(am);
  // gaze target wanders
  vec2 look = vec2(sin(t * 0.7) * 0.6 + sin(t * 1.9) * 0.2, cos(t * 0.53) * 0.4) * 0.07 * smoothstep(1.5, 2.5, ti);
  vec2 lookI = vec2(sin(ti * 5.0), 0.0) * 0.06 * smoothstep(1.2, 1.6, ti);
  look = mix(lookI, look, smoothstep(2.4, 3.0, ti));
  if (r < R1) {
    al = 1.0;
    if (r < poly) {
      // lens
      vec2 q = p - look;
      float lr = length(q);
      vec3 lens = vec3(0.02, 0.0, 0.01) + vec3(0.25, 0.02, 0.03) * exp(-lr * 9.0);
      lens += vec3(1.0, 0.18, 0.08) * exp(-lr * 40.0) * (1.3 + 0.3 * sin(t * 6.0));
      lens += vec3(1.0, 0.8, 0.7) * exp(-lr * 160.0);
      // reticle
      float ret = line(abs(lr - 0.09), px * 0.6) + line(abs(lr - 0.16), px * 0.5) * step(0.5, fract(atan(q.y, q.x) / TAU * 12.0 + t * 0.2));
      ret += line(abs(q.x), px * 0.5) * step(0.11, abs(q.y)) * step(abs(q.y), 0.2) + line(abs(q.y), px * 0.5) * step(0.11, abs(q.x)) * step(abs(q.x), 0.2);
      lens += vec3(1.0, 0.3, 0.2) * ret * 0.6;
      // glass reflections
      lens += vec3(0.6, 0.7, 1.0) * smoothstep(0.03, 0.0, abs(length(p - vec2(-0.06, 0.07)) - 0.12)) * step(p.y - p.x * 0.3, 0.12) * 0.25;
      lens += vec3(1.0) * exp(-length(p - vec2(-0.09, 0.1)) * 60.0) * 0.8;
      col = lens;
    } else {
      // blades
      float bl = fract((a + (r - ra) * 6.0) / seg + t * 0.008);
      float edge = smoothstep(0.0, 0.04, bl) * smoothstep(1.0, 0.94, bl);
      vec3 bc = vec3(0.13, 0.13, 0.15) * (0.6 + 0.6 * bl) * edge;
      bc += vec3(0.4, 0.4, 0.45) * smoothstep(0.96, 1.0, bl) * 0.6;
      bc *= 0.6 + 0.4 * smoothstep(poly, poly + 0.05, r);
      bc += vec3(1.0, 0.15, 0.05) * exp(-(r - poly) * 40.0) * 0.6 * open;
      col = bc;
    }
  } else if (r < R2) {
    // housing ring with grooves and bolts
    float hr = (r - R1) / (R2 - R1);
    float groove = 0.7 + 0.3 * sin(hr * 40.0);
    vec3 metal = vec3(0.32, 0.34, 0.38) * groove * (0.6 + 0.6 * clamp(dot(normalize(p), vec2(-0.5, 0.7)), -0.4, 1.0) * (hr - 0.5) * 2.0 + 0.4);
    metal *= 0.8 + 0.2 * noise(vec2(a * 80.0, r * 900.0));
    float ba = mod(a + seg * 0.5, seg) - seg * 0.5;
    vec2 bp = vec2(r - (R1 + R2) * 0.5, ba * r);
    float bolt = smoothstep(0.016, 0.012, length(bp));
    metal = mix(metal, vec3(0.6, 0.62, 0.66) * (0.7 + 0.5 * (bp.y + bp.x) * 30.0), bolt);
    float led = step(0.5, fract(a / TAU * 24.0 - t * 0.5)) * smoothstep(0.012, 0.0, abs(hr - 0.12));
    metal += vec3(1.0, 0.2, 0.1) * led * 0.5;
    col = metal;
    al = 1.0;
  }
  // soft drop shadow outside
  float sh = smoothstep(R2 + 0.06, R2, length(p - vec2(0.015, -0.02))) * step(R2, r);
  al = max(al, sh * 0.5);
  col += vec3(1.0, 0.15, 0.05) * exp(-max(r - R2, 0.0) * 18.0) * 0.12 * step(R2, r) * open;
  float on = smoothstep(0.0, 0.4, ti);
  col *= (0.62 + 0.38 * u_k) * on;
  outp(col * al, al * on);
}`,
  },

  // Rocket launch: ignition, billowing lit smoke, shock diamonds in the plume, liftoff into the sky.
  raketenstart: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${PRE}
float rocket(vec2 q) {
  float body = sdBox(q - vec2(0.0, 0.08), vec2(0.03, 0.12));
  float nose = max(length(q - vec2(0.0, 0.2) - vec2(0.0, -0.02)) - 0.045, -(q.y - 0.2));
  nose = max(sdBox(q - vec2(0.0, 0.24), vec2(0.03, 0.05)), length(vec2(q.x * 1.0, (q.y - 0.2) * 0.6)) - 0.03);
  float fins = sdBox(vec2(abs(q.x) - 0.04, q.y + 0.02) , vec2(0.015, 0.03 - (abs(q.x) - 0.03) * 0.5));
  return min(min(body, nose), fins);
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5));
  float cyc = 13.0;
  float tc = ti < cyc ? ti : mod(t, cyc);
  float first = step(ti, cyc);
  float ign = smoothstep(0.2, 0.5, tc);
  float lift = max(tc - 1.3, 0.0);
  float ry = -0.42 + lift * lift * 0.09;
  vec2 rp = vec2(0.0, ry);
  vec3 col = vec3(0.0);
  float al = 0.0;
  // night-to-dusk sky glow from the flame
  float base = -0.5;
  float fl = ign * (1.0 - smoothstep(4.0, 7.0, tc));
  col += vec3(1.0, 0.45, 0.15) * exp(-length(p - vec2(0.0, base)) * 3.0) * 0.35 * fl;
  // smoke billows at the pad, spreading out and drifting
  float spread = 0.15 + 0.55 * smoothstep(0.2, 4.0, tc);
  vec2 sp = vec2(p.x / spread, (p.y - base) * 2.2);
  vec2 w = vec2(fbm4(p * 5.0 + vec2(t * 0.15, -t * 0.4)), fbm4(p * 5.0 + 7.0 - t * 0.3));
  float sm = fbm(p * 4.0 + w * 1.2 + vec2(0.0, -t * 0.25));
  float shape = smoothstep(1.2, 0.4, length(sp + vec2(0.0, -0.25))) * ign;
  float dens = clamp((sm - 0.35) * 2.2, 0.0, 1.0) * shape * (1.0 - 0.6 * smoothstep(6.0, 12.0, tc));
  // smoke column along the flight path
  float colW = 0.035 + 0.07 * clamp((ry - p.y) * 0.5, 0.0, 1.0);
  float column = smoothstep(colW, 0.0, abs(p.x + sin(p.y * 5.0 + t * 0.5) * 0.02)) * step(p.y, ry - 0.02) * step(base, p.y) * step(1.3, tc);
  dens = max(dens, column * clamp((sm - 0.2) * 1.8, 0.0, 1.0) * 0.85);
  float lit = exp(-length((p - vec2(0.0, min(ry, -0.3))) * vec2(1.0, 1.8)) * 3.5) * fl;
  vec3 smc = mix(vec3(0.45, 0.45, 0.5), vec3(1.0, 0.55, 0.25), clamp(lit * 1.6, 0.0, 1.0));
  smc *= 0.4 + 0.6 * sm;
  col = mix(col, smc, dens);
  al = max(al, dens * 0.95);
  // plume with shock diamonds
  vec2 fp = p - rp - vec2(0.0, -0.04);
  float L = 0.28 * ign * (0.9 + 0.1 * sin(t * 40.0));
  float fy = clamp(-fp.y / max(L, 1e-3), 0.0, 1.0);
  float fw = 0.022 + 0.03 * fy;
  float flame = smoothstep(fw, 0.0, abs(fp.x)) * step(fp.y, 0.0) * smoothstep(1.0, 0.6, fy);
  float diamonds = 0.6 + 0.4 * cos(fy * 26.0);
  vec3 fc = mix(vec3(1.0, 0.95, 0.85), vec3(1.0, 0.45, 0.1), fy);
  col += fc * flame * diamonds * 2.0 * fl;
  col += vec3(1.0, 0.5, 0.2) * exp(-length(fp * vec2(2.5, 1.0)) * 12.0) * fl;
  al = max(al, clamp(flame, 0.0, 1.0));
  // the rocket
  vec2 q = p - rp;
  float rd = rocket(q);
  float cov = smoothstep(pxs() * 1.5, 0.0, rd);
  vec3 rc = vec3(0.85, 0.87, 0.9) * (0.55 + 0.45 * smoothstep(-0.03, 0.03, -q.x));
  rc = mix(rc, vec3(0.1), step(0.15, q.y) * step(q.y, 0.165));
  rc += vec3(1.0, 0.5, 0.2) * smoothstep(0.0, -0.08, q.y) * 0.4 * fl;
  col = mix(col, rc, cov);
  al = max(al, cov);
  // launch tower
  float tower = sdBox(p - vec2(0.09, -0.3), vec2(0.012, 0.22));
  float lattice = step(0.5, fract((p.y + abs(p.x - 0.09) * 1.0) * 60.0));
  float tc2 = smoothstep(pxs() * 1.5, 0.0, tower) * (0.4 + 0.6 * lattice);
  col = mix(col, vec3(0.08, 0.08, 0.1) + vec3(1.0, 0.5, 0.2) * lit * 0.4, tc2);
  al = max(al, tc2);
  float k = (0.62 + 0.38 * u_k) * (first > 0.5 ? 1.0 : 0.8);
  outp(col * k, al * smoothstep(0.0, 0.3, ti));
}`,
  },

  // Earth at night from orbit: city lights, moonlit clouds, a thin atmosphere and a satellite passing.
  erdorbit: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5));
  vec2 c = vec2(-0.15, -1.75);
  float R = 1.55;
  vec2 d = p - c;
  float r = length(d);
  vec3 col = vec3(0.0);
  float al = 0.0;
  vec3 sunDir = normalize(vec3(0.9, 0.35, -0.3));
  if (r < R) {
    float z = sqrt(R * R - r * r);
    vec3 n = vec3(d, z) / R;
    vec3 nn = n;
    nn.yz = rot(-0.5) * nn.yz;
    nn.xz = rot(t * 0.02 + u_seed * 6.0) * nn.xz;
    float land = noise3(nn * 3.0) * 0.6 + noise3(nn * 7.0) * 0.4;
    float isLand = smoothstep(0.5, 0.54, land);
    float city = pow(noise3(nn * 40.0), 6.0) * 6.0 + pow(noise3(nn * 90.0), 8.0) * 8.0;
    city *= isLand * smoothstep(0.52, 0.6, land) * 1.2;
    vec3 cityC = vec3(1.0, 0.7, 0.35) * city * (0.85 + 0.15 * noise3(nn * 200.0 + t));
    float cl = smoothstep(0.45, 0.75, noise3(nn * 5.0 + vec3(t * 0.01, 0.0, 0.0)) * 0.6 + noise3(nn * 13.0) * 0.4);
    float ndl = dot(n, sunDir);
    float day = smoothstep(-0.05, 0.25, ndl);
    vec3 ocean = vec3(0.01, 0.03, 0.08);
    vec3 landC = vec3(0.04, 0.05, 0.03);
    vec3 surf = mix(ocean, landC, isLand);
    vec3 moon = vec3(0.1, 0.13, 0.2);
    vec3 night = surf * 0.6 + cityC * (1.0 - cl * 0.75) + moon * cl * 0.6;
    vec3 dayc = mix(mix(vec3(0.05, 0.18, 0.4), vec3(0.25, 0.3, 0.15), isLand), vec3(0.95), cl) * max(ndl, 0.0) * 1.2;
    col = mix(night, dayc, day);
    // terminator glow
    col += vec3(1.0, 0.45, 0.2) * exp(-abs(ndl) * 12.0) * 0.25 * (1.0 - cl * 0.5);
    float limb = pow(1.0 - z / R, 3.0);
    col += vec3(0.25, 0.5, 1.0) * limb * (0.4 + 1.2 * max(ndl + 0.2, 0.0));
    al = 1.0;
  }
  // atmosphere
  float h = r - R;
  float atm = exp(-max(h, 0.0) * 60.0) * step(R, r);
  vec2 dn = d / r;
  float sunSide = dot(vec3(dn, 0.0), sunDir);
  col += mix(vec3(0.15, 0.35, 1.0), vec3(1.0, 0.55, 0.3), smoothstep(0.4, 0.9, sunSide)) * atm * (0.25 + 0.9 * max(sunSide, 0.0));
  al = max(al, atm * 0.8);
  // sunrise flare on the limb (intro)
  vec2 fpnt = c + normalize(vec2(sunDir.x, sunDir.y + 0.4)) * (R + 0.005);
  float fd = length(p - fpnt);
  float flare = exp(-fd * 30.0) * 1.5 + exp(-abs(p.y - fpnt.y) * 200.0) * exp(-abs(p.x - fpnt.x) * 4.0) * 0.6;
  float fk = 0.35 + 1.4 * exp(-pow((ti - 1.3) * 1.3, 2.0));
  col += vec3(1.0, 0.85, 0.6) * flare * fk;
  al = max(al, clamp(flare * fk, 0.0, 1.0));
  // stars above the limb
  vec2 sg = p * 90.0;
  vec2 sid = floor(sg);
  float st = step(0.985, hash(sid)) * smoothstep(0.4, 0.1, length(fract(sg) - 0.5)) * step(R + 0.05, r);
  col += vec3(0.8, 0.85, 1.0) * st * (0.5 + 0.5 * sin(t * 3.0 + hash(sid) * 40.0));
  al = max(al, st);
  // a satellite drifts across
  float sx = mod(t * 0.03 + u_seed, 1.6) - 0.8;
  vec2 sp = p - vec2(sx * aspect(), 0.3 + sx * 0.1);
  float body = sdBox(sp, vec2(0.006, 0.004));
  float panels = sdBox(vec2(abs(sp.x) - 0.022, sp.y), vec2(0.013, 0.005));
  float sat = smoothstep(pxs() * 1.2, 0.0, min(body, panels));
  col = mix(col, vec3(0.35, 0.38, 0.5) + vec3(0.3, 0.2, 0.1) * step(0.0, panels - body), sat);
  col += vec3(1.0, 0.2, 0.2) * exp(-length(sp) * 400.0) * step(0.8, fract(t * 1.2)) * 3.0;
  al = max(al, sat);
  float on = smoothstep(0.0, 0.8, ti);
  col *= (0.62 + 0.38 * u_k) * on;
  outp(col, al * on);
}`,
  },

  // Jet engine intake from the front: fan spins up from rest, blades blur, the spinner swirl strobes.
  triebwerk: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.45,
    frag: `${PRE}
float fanAt(float a, float r, float ang) {
  float nb = 22.0;
  float tw = (r - 0.2) * 2.2;
  float b = fract((a + tw - ang) * nb / TAU);
  return smoothstep(0.0, 0.06, b) * smoothstep(0.62, 0.5, b) * (0.4 + 0.6 * b / 0.6);
}
void main() {
  ${T}
  vec2 p = cpf(vec2(0.5, 0.34));
  float r = length(p);
  float a = atan(p.y, p.x);
  float Rf = 0.38;
  float Rl = 0.45;
  // spin: from rest to fast in the intro, then cruising
  float w0 = 22.0;
  float ang = w0 * t - w0 * (1.0 - exp(-ti * 0.7)) / 0.7 * 1.0 + w0 * 0.0;
  ang = w0 * (ti - (1.0 - exp(-ti * 0.7)) / 0.7);
  if (ti >= 30.0) ang = w0 * (t - 1.0 / 0.7);
  float w = w0 * (1.0 - exp(-ti * 0.7));
  vec3 col = vec3(0.0);
  float al = 0.0;
  if (r < Rf) {
    al = 1.0;
    // motion blur over the shutter interval
    float fan = 0.0;
    float sh = clamp(w * 0.004, 0.0, 0.25);
    for (int i = 0; i < 8; i++) {
      fan += fanAt(a, r, ang - sh * float(i) / 7.0);
    }
    fan /= 8.0;
    vec3 bc = vec3(0.45, 0.47, 0.52) * (0.4 + 0.6 * fan) * (0.5 + 0.5 * smoothstep(0.1, Rf, r));
    bc += vec3(0.9, 0.95, 1.0) * pow(fan, 3.0) * 0.25 * smoothstep(0.0, 0.5, p.y + 0.3);
    vec3 deep = vec3(0.02, 0.02, 0.03);
    col = mix(deep, bc, 0.25 + 0.75 * fan);
    col *= 0.55 + 0.45 * smoothstep(Rf, Rf * 0.6, r);
    // spinner with a white swirl
    float Rs = 0.1;
    if (r < Rs) {
      float sw = step(0.5, fract((a - ang * 0.999 + r * 18.0) / TAU * 1.0));
      vec3 sc = vec3(0.08, 0.08, 0.1) * (0.6 + 0.8 * (1.0 - r / Rs));
      sc = mix(sc, vec3(0.9), sw * smoothstep(Rs, Rs * 0.9, r) * smoothstep(0.004, 0.012, r) * (1.0 - smoothstep(10.0, 22.0, w) * 0.4));
      sc += vec3(1.0) * exp(-length(p - vec2(-0.03, 0.035)) * 70.0) * 0.6;
      col = sc;
    }
  } else if (r < Rl) {
    // intake lip: polished torus
    float u = (r - Rf) / (Rl - Rf);
    float nz = sin(u * PI);
    vec3 n = normalize(vec3(normalize(p) * cos(u * PI) * -1.0, nz));
    vec3 L = normalize(vec3(-0.4, 0.6, 0.7));
    float dif = max(dot(n, L), 0.0);
    float spec = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 30.0);
    vec3 env = mix(vec3(0.05, 0.06, 0.08), vec3(0.5, 0.55, 0.65), smoothstep(-0.2, 0.6, n.y));
    col = vec3(0.6, 0.62, 0.66) * (0.15 + 0.6 * dif) + env * 0.5 + vec3(1.0) * spec;
    al = 1.0;
  }
  // nacelle shadow & heat shimmer glow
  float sh = smoothstep(Rl + 0.08, Rl, r) * step(Rl, r);
  al = max(al, sh * 0.6);
  float on = smoothstep(0.0, 0.5, ti);
  col *= (0.48 + 0.32 * u_k) * on;
  outp(col * al, al * on);
}`,
  },

  // Spectrum analyzer: segmented LED bars with peak hold and a mirror floor, a waveform on top.
  spektrumanalyse: {
    kind: 'gl',
    layer: 'back',
    frag: `${PRE}
float level(float i, float t) {
  float beat = pow(max(sin(t * 2.0 * PI * 2.0), 0.0), 8.0);
  float lowB = beat * exp(-i * 0.12) * 0.7;
  float n = noise(vec2(i * 0.35, t * 3.0)) * 0.6 + noise(vec2(i * 0.9, t * 7.0)) * 0.3;
  float tilt = 1.0 - i / 40.0;
  return clamp(n * (0.5 + 0.5 * tilt) + lowB, 0.0, 1.0);
}
void main() {
  ${T}
  vec2 uv = v_uv;
  float NB = 32.0;
  float x = uv.x * NB;
  float bi = floor(x);
  float bf = fract(x);
  float floorY = 0.12;
  float H = 0.3;
  float lv;
  if (ti < 2.0) {
    lv = 0.7 * smoothstep(0.0, 0.25, ti * 1.6 - bi / NB) * (1.0 - smoothstep(1.2, 2.0, ti)) + level(bi, t) * smoothstep(1.0, 2.0, ti);
  } else lv = level(bi, t);
  // peak hold: max of recent levels, falling slowly
  float pk = 0.0;
  for (int k = 0; k < 6; k++) {
    float dt = float(k) * 0.12;
    pk = max(pk, level(bi, t - dt) - dt * 0.6);
  }
  if (ti < 2.0) pk = lv;
  float y = (uv.y - floorY) / H;
  float segs = 18.0;
  float sy = fract(y * segs);
  float seg = floor(y * segs) / segs;
  float gapX = step(0.12, bf) * step(bf, 0.88);
  float gapY = step(0.18, sy);
  vec3 c = mix(vec3(0.2, 1.0, 0.4), vec3(1.0, 0.9, 0.2), smoothstep(0.45, 0.7, seg));
  c = mix(c, vec3(1.0, 0.25, 0.2), smoothstep(0.75, 0.9, seg));
  float litB = step(seg, lv) * step(0.0, y) * gapX * gapY;
  float off = step(0.0, y) * step(y, 1.0) * gapX * gapY;
  vec3 col = c * litB * 1.1 + c * off * 0.06;
  float pkd = abs(y - pk);
  col += vec3(1.0) * step(pkd, 0.5 / segs) * gapX * step(0.0, y) * 0.9;
  // mirror floor
  float my = (floorY - uv.y) / H;
  float msy = fract(my * segs);
  float mseg = floor(my * segs) / segs;
  float mlit = step(mseg, lv) * step(0.0, my) * gapX * step(0.18, msy);
  col += c * mlit * 0.35 * exp(-my * 6.0);
  // waveform
  float wv = 0.0;
  for (int k = 0; k < 4; k++) {
    float fk = float(k);
    wv += sin(uv.x * (8.0 + fk * 7.0) * PI + t * (3.0 + fk)) * level(fk * 6.0, t) * 0.25;
  }
  float wy = 0.74 + wv * 0.05;
  float wl = exp(-abs(uv.y - wy) * u_res.y * 0.6);
  col += vec3(0.4, 0.8, 1.0) * wl * 0.7 * smoothstep(1.5, 2.5, ti);
  float on = smoothstep(0.0, 0.3, ti);
  col *= (0.65 + 0.35 * u_k) * on;
  outp(col, 0.0);
}`,
  },

  morsefunk: perCard(morse),
  'robo-gesicht': perCard(roboFace),
  neuronetz: perCard(neuralNet),
  windkanal: perCard(windTunnel),
  'lidar-scan': perCard(lidar),
  // Cockpit HUD: speed and altitude tapes at the edges, heading tape, a reticle that locks on.
  zielvisier: {
    kind: 'gl',
    scale: 0.75,
    frag: `${PRE}
float tri(vec2 p, float s) { p.y += s * 0.5; return max(abs(p.x) * 0.866 + p.y * 0.5, -p.y) - s * 0.5; }
void main() {
  ${T}
  vec2 uv = v_uv;
  float asp = aspect();
  vec2 p = cp(vec2(0.5, 0.5));
  float px = pxs();
  vec3 hc = vec3(0.45, 1.0, 0.55);
  float I = 0.0;
  // side tapes
  float ex = asp * 0.5;
  float lx = -ex + 0.05;
  float rx = ex - 0.05;
  float scrollL = t * 0.06 + 0.4 * smoothstep(0.0, 3.0, ti);
  float scrollR = -t * 0.025 + sin(t * 0.3) * 0.05;
  float band = step(abs(p.y), 0.3);
  float fl = fract((p.y + scrollL) / 0.03);
  float fbig = fract((p.y + scrollL) / 0.15);
  float tickL = step(fl, 0.08) * step(abs(p.x - lx), 0.008 + 0.012 * step(fbig, 0.2));
  float fr = fract((p.y + scrollR) / 0.03);
  float fbr = fract((p.y + scrollR) / 0.15);
  float tickR = step(fr, 0.08) * step(abs(p.x - rx), 0.008 + 0.012 * step(fbr, 0.2));
  float tapeFade = smoothstep(0.3, 0.2, abs(p.y));
  I += (tickL + tickR) * band * tapeFade;
  I += line(abs(p.x - lx - 0.022), px * 0.5) * band * tapeFade * 0.7;
  I += line(abs(p.x - rx + 0.022), px * 0.5) * band * tapeFade * 0.7;
  // value boxes
  float bl = abs(sdBox(p - vec2(lx + 0.06, 0.0), vec2(0.035, 0.018)));
  float br = abs(sdBox(p - vec2(rx - 0.06, 0.0), vec2(0.035, 0.018)));
  I += line(min(bl, br), px * 0.6);
  float digL = step(0.5, hash(floor((p - vec2(lx + 0.035, -0.01)) / vec2(0.012, 0.007)) + floor(t * 6.0))) * step(sdBox(p - vec2(lx + 0.06, 0.0), vec2(0.028, 0.011)), 0.0);
  float digR = step(0.5, hash(floor((p - vec2(rx - 0.085, -0.01)) / vec2(0.012, 0.007)) + floor(t * 2.0) + 9.0)) * step(sdBox(p - vec2(rx - 0.06, 0.0), vec2(0.028, 0.011)), 0.0);
  I += (digL + digR) * 0.55;
  // heading tape at the top
  float hy = 0.44;
  float hs = t * 0.04 + u_seed;
  float hf = fract((p.x + hs) / 0.04);
  float hb = fract((p.x + hs) / 0.2);
  float htick = step(hf, 0.07) * step(abs(p.y - hy), 0.006 + 0.01 * step(hb, 0.2)) * smoothstep(0.32, 0.2, abs(p.x));
  I += htick;
  I += smoothstep(px * 2.0, 0.0, tri((p - vec2(0.0, hy - 0.03)) * vec2(1.0, -1.0), 0.016));
  // bottom: throttle bars + blinking status
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float hgt = 0.02 + 0.05 * (0.5 + 0.5 * sin(t * (1.0 + fi * 0.4) + fi));
    vec2 bp = p - vec2(-0.1 + fi * 0.04, -0.44 + hgt * 0.5);
    I += step(sdBox(bp, vec2(0.012, hgt * 0.5)), 0.0) * 0.6;
  }
  float blink = step(0.5, fract(t * 1.5));
  I += smoothstep(0.012, 0.008, length(p - vec2(0.16, -0.42))) * blink;
  // reticle: converges and locks in the intro, then drifts gently
  float lock = smoothstep(0.4, 2.2, ti);
  vec2 tgt = vec2(sin(t * 0.37) * 0.06, cos(t * 0.29) * 0.05 + 0.02) * smoothstep(2.5, 4.0, ti);
  vec2 q = p - tgt;
  float rr = length(q);
  float big = mix(0.6, 0.11, lock);
  float ra = atan(q.y, q.x);
  float segs = step(0.35, fract(ra / TAU * 4.0 + t * 0.15));
  float segs2 = step(0.5, fract(ra / TAU * 12.0 - t * 0.3));
  I += line(abs(rr - big), px * 0.6) * segs * 0.8;
  I += line(abs(rr - big * 0.62), px * 0.5) * segs2 * 0.6;
  I += line(abs(rr - big * 1.35), px * 0.5) * step(0.85, fract(ra / TAU * 36.0)) * 0.6;
  // corner brackets of the lock box
  vec2 aq = abs(q) - vec2(big * 0.75);
  float brk = step(abs(aq.x), px * 1.2) * step(-big * 0.25, aq.y) * step(aq.y, 0.0) + step(abs(aq.y), px * 1.2) * step(-big * 0.25, aq.x) * step(aq.x, 0.0);
  float lockFlash = exp(-pow((ti - 2.3) * 4.0, 2.0));
  vec3 col = hc * I;
  col += vec3(1.0, 0.35, 0.25) * brk * (0.6 + 2.0 * lockFlash);
  col += vec3(1.0, 0.4, 0.3) * lockFlash * line(abs(rr - big * 0.9), px) * 1.5;
  col += hc * smoothstep(0.006, 0.0, rr) * 0.8;
  // keep the middle soft
  float mid = 0.55 + 0.45 * smoothstep(0.0, 0.25, max(abs(p.x) - ex * 0.5, abs(p.y) - 0.2));
  float on = smoothstep(0.0, 0.5, ti) * (0.94 + 0.06 * noise(vec2(t * 30.0, 0.0)));
  col *= mid * on * (0.75 + 0.25 * u_k);
  outp(col, 0.0);
}`,
  },

  // Endless machine hall: a fly-through of pipes, flanges and girders with blinking beacons and haze.
  maschinenhalle: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.4,
    frag: `${PRE}
float sdBox3(vec3 p, vec3 b) { vec3 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, max(d.y, d.z)), 0.0); }
float mat;
float map(vec3 p) {
  vec3 q = mod(p, 2.0) - 1.0;
  float pipeZ = length(q.xy) - 0.13;
  float flange = length(vec2(length(q.xy) - 0.15, mod(p.z, 1.0) - 0.5)) - 0.035;
  float pipeX = length(q.yz - vec2(0.55, -0.45)) - 0.07;
  float girder = sdBox3(q - vec3(0.62, 0.0, 0.0), vec3(0.05, 1.01, 0.05));
  float truss = sdBox3(vec3(q.x - 0.62, mod(p.y + p.z * 0.0, 0.5) - 0.25, q.z), vec3(0.02, 0.02, 1.01));
  float d = min(pipeZ, flange);
  mat = 0.0;
  if (pipeX < d) { d = pipeX; mat = 1.0; }
  float g = min(girder, truss);
  if (g < d) { d = g; mat = 2.0; }
  return d;
}
vec3 nrm(vec3 p) {
  vec2 e = vec2(0.002, -0.002);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5));
  float spd = 0.55 + 2.5 * exp(-ti * 0.8);
  float z = t * 0.55 + 2.5 * (1.0 - exp(-ti * 0.8)) / 0.8 + u_seed * 40.0;
  vec3 ro = vec3(0.02 + 0.08 * sin(t * 0.3), 0.04 * sin(t * 0.23), z);
  vec3 rd = normalize(vec3(p, 1.1));
  rd.xy = rot(sin(t * 0.17) * 0.15) * rd.xy;
  rd.xz = rot(sin(t * 0.11) * 0.25) * rd.xz;
  float tt = 0.05;
  float hit = 0.0;
  float m = 0.0;
  float glowAcc = 0.0;
  for (int i = 0; i < 72; i++) {
    vec3 q = ro + rd * tt;
    float d = map(q);
    // beacons at some cell corners
    vec3 cell = floor(q / 2.0);
    vec3 bq = mod(q, 2.0) - vec3(0.62, 1.0, 0.0) - vec3(-0.08, 0.0, 1.0) * 0.0;
    bq = mod(q, 2.0) - vec3(0.55, 1.0, 1.0);
    float bl = step(0.7, hash(cell.xz + cell.y * 7.0)) * (0.5 + 0.5 * sin(t * 4.0 + hash(cell.xz) * 30.0));
    glowAcc += bl * 0.004 / (0.002 + dot(bq, bq));
    if (d < 0.002 * tt) { hit = 1.0; m = mat; break; }
    tt += d * 0.9;
    if (tt > 22.0) break;
  }
  vec3 fogc = vec3(0.05, 0.09, 0.12);
  vec3 col = fogc;
  if (hit > 0.5) {
    vec3 q = ro + rd * tt;
    vec3 n = nrm(q);
    vec3 L = normalize(vec3(0.3, 0.8, -0.4));
    float dif = max(dot(n, L), 0.0);
    float head = max(dot(n, -rd), 0.0);
    float spec = pow(max(dot(reflect(rd, n), L), 0.0), 24.0);
    vec3 base = m < 0.5 ? vec3(0.5, 0.52, 0.55) : m < 1.5 ? vec3(0.75, 0.25, 0.1) : vec3(0.85, 0.65, 0.12);
    if (m > 1.5) base *= 0.6 + 0.4 * step(0.5, fract((q.y + q.z) * 4.0));
    float ao = clamp(map(q + n * 0.1) / 0.1, 0.0, 1.0) * 0.6 + 0.4;
    col = base * (0.15 + 0.55 * dif + 0.35 * head) * ao + vec3(1.0, 0.9, 0.8) * spec * 0.5;
    col = mix(col, fogc, 1.0 - exp(-tt * 0.14));
  }
  col += vec3(1.0, 0.45, 0.15) * glowAcc;
  col += vec3(0.6, 0.9, 1.0) * exp(-ti * 1.5) * 0.3;
  col *= (0.4 + 0.3 * u_k) * smoothstep(0.0, 0.6, ti);
  float a = 0.92 * smoothstep(0.0, 0.6, ti);
  outp(tmap(col * 1.3) * a, a);
}`,
  },

  // Thermal camera: an ironbow image of a running motor, hot pipes and passing warm shapes.
  waermebild: {
    kind: 'gl',
    layer: 'back',
    frag: `${PRE}
vec3 ironbow(float x) {
  x = clamp(x, 0.0, 1.0);
  vec3 c = vec3(0.0);
  c = mix(vec3(0.0, 0.0, 0.05), vec3(0.3, 0.0, 0.5), smoothstep(0.0, 0.25, x));
  c = mix(c, vec3(0.8, 0.05, 0.35), smoothstep(0.2, 0.45, x));
  c = mix(c, vec3(1.0, 0.45, 0.0), smoothstep(0.4, 0.7, x));
  c = mix(c, vec3(1.0, 0.9, 0.3), smoothstep(0.65, 0.88, x));
  c = mix(c, vec3(1.0, 1.0, 0.95), smoothstep(0.85, 1.0, x));
  return c;
}
void main() {
  ${T}
  vec2 uv = v_uv;
  vec2 p = cp(vec2(0.5, 0.45));
  float asp = aspect();
  float T0 = 0.12 + 0.08 * fbm4(p * 3.0 + t * 0.05);
  float heat = T0;
  // pipes with flowing hot water
  float pipe1 = abs(p.y + 0.28 + 0.03 * sin(p.x * 8.0)) - 0.025;
  float pipe2 = abs(p.x - 0.22) - 0.02;
  float flow = 0.5 + 0.5 * sin(p.x * 18.0 - t * 3.0);
  heat = max(heat, smoothstep(0.03, -0.01, pipe1) * (0.55 + 0.15 * flow));
  heat = max(heat, smoothstep(0.03, -0.01, pipe2) * step(p.y, 0.4) * (0.45 + 0.1 * sin(p.y * 20.0 + t * 2.0)));
  // motor housing with hot bearings and a fan
  vec2 mq = p - vec2(-0.08, -0.05);
  float body = sdBox(mq, vec2(0.17, 0.11)) - 0.03;
  float mot = smoothstep(0.02, -0.03, body) * (0.5 + 0.12 * sin(mq.x * 60.0));
  heat = max(heat, mot);
  heat = max(heat, exp(-dot(mq - vec2(0.17, 0.0), mq - vec2(0.17, 0.0)) * 300.0) * 0.98);
  heat = max(heat, exp(-dot(mq + vec2(0.2, 0.0), mq + vec2(0.2, 0.0)) * 260.0) * 0.85);
  float fa = atan(mq.y, mq.x - 0.0) + t * 8.0;
  float fan = step(length(mq), 0.08) * (0.6 + 0.25 * step(0.5, fract(fa * 5.0 / TAU)));
  heat = max(heat, fan);
  // warm shapes passing (people/hands)
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float x = mod(t * (0.05 + fi * 0.02) + fi * 0.7 + u_seed, 1.6) - 0.8;
    vec2 bp = p - vec2(x * asp, 0.25 - fi * 0.05);
    float b = exp(-dot(bp * vec2(1.0, 0.6), bp * vec2(1.0, 0.6)) * 30.0) * 0.62;
    b += exp(-dot(bp - vec2(0.0, 0.14), bp - vec2(0.0, 0.14)) * 160.0) * 0.7;
    heat = max(heat, b);
  }
  heat += (noise(gl_FragCoord.xy * 0.7 + t * 50.0) - 0.5) * 0.04;
  // NUC calibration in the intro: grey freeze, then the image fades in
  float nuc = smoothstep(0.3, 0.5, ti) - smoothstep(0.9, 1.3, ti);
  vec3 col = ironbow(heat);
  col = mix(col, vec3(0.35), nuc);
  col *= smoothstep(0.0, 0.3, ti);
  // overlays: crosshair, spot meter box, scale bar
  float px = pxs();
  vec2 cq = cp(vec2(0.5, 0.45)) - vec2(-0.08 + 0.17, -0.05);
  float cross = (line(abs(cq.x), px * 0.6) * step(abs(cq.y), 0.04) + line(abs(cq.y), px * 0.6) * step(abs(cq.x), 0.04)) * step(0.012, length(cq));
  col = mix(col, vec3(1.0), cross);
  float sb = sdBox(vec2((uv.x - 0.95) * asp, uv.y - 0.5), vec2(0.012, 0.25));
  col = mix(col, ironbow((uv.y - 0.25) / 0.5), step(sb, 0.0));
  col = mix(col, vec3(1.0), line(abs(sb), px * 0.5) * 0.8);
  col *= (0.55 + 0.4 * u_k);
  outp(col * 0.92, 0.92 * smoothstep(0.0, 0.3, ti));
}`,
  },

  // Server room aisle: racks of blinking units on both sides, cable trays, a glossy floor reflection.
  serverraum: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: `${PRE}
vec3 rackAt(vec2 w, float side, float t) {
  // w.x = along the aisle (z), w.y = height; racks 0.62 wide with gaps
  float rz = w.x / 0.66;
  float ri = floor(rz);
  float rf = fract(rz);
  float frame = step(0.04, rf) * step(rf, 0.96);
  float y = w.y + 1.0;
  float inRack = frame * step(0.06, y) * step(y, 1.95);
  float ui = floor(y / 0.06);
  float uf = fract(y / 0.06);
  float unitH = step(0.1, uf) * step(uf, 0.9);
  float id = hash(vec2(ri * 3.0 + side, ui));
  vec3 face = vec3(0.04, 0.045, 0.055) + vec3(0.05) * step(0.6, id);
  // vents
  face += vec3(0.02) * step(0.5, fract(rf * 40.0)) * step(0.3, id);
  vec3 col = face * unitH * inRack;
  // LEDs
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    float lx = 0.12 + fk * 0.08 + id * 0.5;
    vec2 d = vec2((rf - lx) * 0.66 * 18.0, (uf - 0.5) * 2.0);
    float on = step(0.45, hash(vec2(ri + side * 13.0, ui * 7.0 + fk) + floor(t * (2.0 + 6.0 * hash(vec2(ui, fk))))));
    vec3 lc = fk < 0.5 ? vec3(0.2, 1.0, 0.4) : fk < 1.5 ? vec3(0.2, 0.6, 1.0) : vec3(1.0, 0.6, 0.1);
    col += lc * on * exp(-dot(d, d) * 2.0) * inRack * 1.5;
  }
  col += vec3(0.12, 0.13, 0.15) * (1.0 - frame) * step(y, 2.0);
  return col;
}
vec3 scene(vec3 ro, vec3 rd, float t, out float dist) {
  float tl = rd.x < 0.0 ? (-0.75 - ro.x) / rd.x : 1e5;
  float tr = rd.x > 0.0 ? (0.75 - ro.x) / rd.x : 1e5;
  float tc = rd.y > 0.0 ? (1.05 - ro.y) / rd.y : 1e5;
  float tf = rd.y < 0.0 ? (-1.0 - ro.y) / rd.y : 1e5;
  float tw = min(tl, tr);
  vec3 col = vec3(0.0);
  dist = min(min(tw, tc), tf);
  if (tw < tc && tw < tf) {
    vec3 h = ro + rd * tw;
    col = rackAt(vec2(h.z, h.y), rd.x < 0.0 ? 0.0 : 1.0, t);
  } else if (tc < tf) {
    vec3 h = ro + rd * tc;
    float light = smoothstep(0.08, 0.0, abs(h.x)) * step(0.5, fract(h.z * 0.5));
    float tray = step(abs(abs(h.x) - 0.45), 0.08);
    col = vec3(0.03, 0.035, 0.045) + vec3(0.7, 0.85, 1.0) * light * 1.2 + vec3(0.06) * tray * step(0.5, fract(h.z * 6.0));
  } else {
    vec3 h = ro + rd * tf;
    vec2 tile = abs(fract(h.xz * 2.0) - 0.5);
    col = vec3(0.05, 0.06, 0.08) + vec3(0.04) * step(0.47, max(tile.x, tile.y));
    col += vec3(0.1, 0.25, 0.4) * smoothstep(0.3, 0.0, abs(h.x)) * 0.2;
  }
  return col;
}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.5));
  float z = t * 0.35 + 3.0 * (1.0 - exp(-ti * 0.7)) + u_seed * 30.0;
  vec3 ro = vec3(0.05 * sin(t * 0.2), -0.05, z);
  vec3 rd = normalize(vec3(p.x, p.y + 0.02, 0.85));
  rd.xz = rot(sin(t * 0.13) * 0.12) * rd.xz;
  float d;
  vec3 col = scene(ro, rd, t, d);
  // floor reflection
  if (rd.y < 0.0 && d >= (-1.0 - ro.y) / rd.y - 1e-3) {
    float tf = (-1.0 - ro.y) / rd.y;
    vec3 hp = ro + rd * tf;
    vec3 rr = vec3(rd.x, -rd.y, rd.z);
    float d2;
    vec3 rc = scene(hp + rr * 0.01, rr, t, d2);
    col += rc * 0.35 * exp(-d2 * 0.2);
  }
  col *= exp(-d * 0.12);
  col += vec3(0.4, 0.7, 1.0) * exp(-length(p - vec2(0.0, 0.02)) * 6.0) * 0.08;
  float on = smoothstep(0.0, 0.8, ti);
  // power-on: racks light row by row
  col *= mix(1.0, step(1.0 - v_uv.y, ti * 0.8), step(ti, 1.6));
  col *= (0.6 + 0.4 * u_k) * on;
  outp(tmap(col * 1.4) * 0.92 * on, 0.92 * on);
}`,
  },

  // Ferrofluid on a glass plate: a black glossy puddle erupts into a lattice of spikes with the magnet.
  ferrofluid: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.42,
    frag: `${PRE}
float magnet;
float hexDist(vec2 p) {
  vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 a = mod(p, r) - h;
  vec2 b = mod(p - h, r) - h;
  return min(length(a), length(b));
}
float height(vec2 xz) {
  float r = length(xz);
  float puddle = smoothstep(1.05, 0.2, r);
  float sp = hexDist(xz * 5.5);
  float spike = exp(-sp * sp * 14.0) * magnet * smoothstep(0.95, 0.15, r);
  return puddle * 0.06 + spike * 0.32 * (0.6 + 0.4 * smoothstep(0.9, 0.0, r));
}
vec3 env(vec3 d) {
  vec3 c = vec3(0.02, 0.02, 0.03);
  c += vec3(1.0, 0.45, 0.2) * pow(max(dot(d, normalize(vec3(0.8, 0.6, 0.2))), 0.0), 30.0) * 2.0;
  c += vec3(0.3, 0.6, 1.0) * pow(max(dot(d, normalize(vec3(-0.7, 0.5, 0.4))), 0.0), 20.0) * 1.6;
  c += vec3(0.9) * smoothstep(0.85, 1.0, d.y) * 0.4;
  return c;
}
void main() {
  ${T}
  vec2 p = cpf(vec2(0.5, 0.5));
  magnet = smoothstep(0.5, 2.0, ti) * (0.75 + 0.25 * sin(t * 1.2));
  magnet *= mix(1.0, 0.85 + 0.15 * sin(t * 0.4), smoothstep(2.0, 3.0, ti));
  float ang = t * 0.1 + u_seed * 6.0;
  vec3 ro = vec3(0.0, 1.25, -1.9);
  ro.xz = rot(ang) * ro.xz;
  vec3 fw = normalize(vec3(0.0, 0.05, 0.0) - ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(fw * 1.6 + rt * p.x + up * p.y);
  vec3 col = vec3(0.0);
  float al = 0.0;
  // march the height field from the bounding slab
  float t0 = (0.42 - ro.y) / rd.y;
  float t1 = (0.0 - ro.y) / rd.y;
  if (rd.y < 0.0) {
    float tt = max(t0, 0.0);
    float hit = 0.0;
    vec3 hp = vec3(0.0);
    for (int i = 0; i < 80; i++) {
      vec3 q = ro + rd * tt;
      float hh = q.y - height(q.xz);
      if (hh < 0.001) { hit = 1.0; hp = q; break; }
      tt += max(hh * 0.35, 0.004);
      if (tt > t1 + 0.01) break;
    }
    if (hit > 0.5 && height(hp.xz) > 0.004) {
      vec2 e = vec2(0.003, 0.0);
      vec3 n = normalize(vec3(height(hp.xz - e.xy) - height(hp.xz + e.xy), 2.0 * e.x, height(hp.xz - e.yx) - height(hp.xz + e.yx)));
      vec3 rf = reflect(rd, n);
      float fr = 0.04 + 0.96 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
      col = vec3(0.005) + env(rf) * (0.25 + 0.75 * fr);
      al = 1.0;
    } else {
      // glass plate with the puddle shadow and a faint grid
      vec3 q = ro + rd * t1;
      float r = length(q.xz);
      float plate = smoothstep(1.6, 1.4, r);
      vec2 g = abs(fract(q.xz * 4.0) - 0.5);
      col = vec3(0.04, 0.045, 0.06) + vec3(0.05) * step(0.48, max(g.x, g.y));
      col *= 1.0 - 0.6 * smoothstep(1.3, 0.8, r);
      col += env(reflect(rd, vec3(0.0, 1.0, 0.0))) * 0.08;
      al = plate * 0.85;
      col *= plate;
    }
  }
  float on = smoothstep(0.0, 0.5, ti);
  col *= (0.7 + 0.3 * u_k) * on;
  outp(col * (al > 0.0 ? 1.0 : 0.0), al * on);
}`,
  },

  kontrollpult: perCard(controlPanel),
  fallblatt: perCard(splitFlap),
  stiftplotter: perCard(penPlotter),
  rohrpost: perCard(tubeMail),
  dampfmaschine: perCard(steamEngine),
  // Holographic terrain table: a wireframe landscape rises out of the projector, contour lines and a scan sweep.
  holokarte: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.5,
    frag: `${PRE}
float rise;
float terr(vec2 q) {
  float r = length(q);
  float m = smoothstep(1.15, 0.95, r);
  return (fbm4(q * 1.5 + u_seed * 13.0) - 0.3) * 1.1 * m * rise;
}
void main() {
  ${T}
  rise = smoothstep(0.3, 2.8, ti);
  vec2 p = cpf(vec2(0.5, 0.32));
  float ca = t * 0.08 + u_seed * 6.0;
  vec3 ro = vec3(sin(ca) * 3.3, 1.9, -cos(ca) * 3.3);
  vec3 fw = normalize(vec3(0.0, -0.05, 0.0) - ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(fw * 1.5 + rt * p.x + up * p.y);
  vec3 col = vec3(0.0);
  // start at the plane y = 0.5 above the table
  float tt = (ro.y - 0.7) / max(-rd.y, 0.01);
  float hit = 0.0;
  vec3 q = ro;
  for (int i = 0; i < 64; i++) {
    q = ro + rd * tt;
    float h = terr(q.xz);
    float d = q.y - h;
    if (d < 0.002) { hit = 1.0; break; }
    tt += max(0.006, d * 0.45);
    if (tt > 8.0 || q.y < -0.3) break;
  }
  vec3 cy = vec3(0.25, 0.85, 1.0);
  float r = length(q.xz);
  if (hit > 0.5 && r < 1.15) {
    float h = q.y;
    vec2 g = abs(fract(q.xz * 9.0) - 0.5);
    float w = 0.03 + tt * 0.01;
    float wire = smoothstep(0.5 - w, 0.5, max(g.x, g.y));
    float ct = abs(fract(h * 16.0) - 0.5);
    float cont = smoothstep(0.5 - 0.06, 0.5, ct + 0.0) ;
    // grid draws outwards from the centre in the intro
    float reveal = smoothstep(0.0, 0.08, ti * 0.55 - r * 0.5);
    float scanX = mod(t * 0.35, 3.0) - 1.5;
    float scan = exp(-pow((q.x * 0.7 + q.z * 0.7 - scanX) * 9.0, 2.0));
    float hc = smoothstep(-0.1, 0.35, h);
    vec3 c = mix(cy, vec3(0.6, 1.0, 0.8), hc);
    col = c * (wire * 0.75 + cont * 0.35 + 0.07) * reveal;
    col += vec3(0.8, 1.0, 1.0) * scan * 0.6 * reveal;
    // peak markers
    col += vec3(1.0, 0.4, 0.3) * smoothstep(0.42, 0.45, h) * (0.5 + 0.5 * sin(t * 6.0));
  }
  // table rim and projector glow
  float ty = -ro.y / rd.y;
  if (ty > 0.0) {
    vec3 tp = ro + rd * ty;
    float tr = length(tp.xz);
    col += cy * exp(-abs(tr - 1.17) * 60.0) * 0.8;
    col += cy * exp(-tr * 2.5) * 0.08 * (1.0 - hit);
  }
  col *= 0.85 + 0.15 * sin(gl_FragCoord.y * 1.7 + t * 12.0);
  float fl = 1.0 - 0.6 * step(0.9, hash(vec2(floor(t * 14.0), 3.0))) * step(ti, 3.0);
  float on = smoothstep(0.0, 0.5, ti) * fl;
  col *= (0.7 + 0.3 * u_k) * on;
  outp(col, 0.0);
}`,
  },

  // Radio mast at night: lattice tower, blinking aviation lights, data rings radiating from the antenna.
  funkturm: {
    kind: 'gl',
    layer: 'back',
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.0, 0.0));
  float asp = aspect();
  vec2 apex = vec2(asp * 0.76, 0.69);
  vec2 q = p - apex;
  float dep = -q.y;
  float px = pxs();
  vec3 col = vec3(0.0);
  float al = 0.0;
  float tower = 1e3;
  if (dep > -0.07 && dep < 0.72) {
    float wd = 0.012 + 0.11 * max(dep, 0.0) / 0.72;
    tower = abs(abs(q.x) - wd) - 0.0015;
    float segH = 0.06;
    float k = floor(max(dep, 0.0) / segH);
    float d0 = k * segH;
    float d1 = d0 + segH;
    float w0 = 0.012 + 0.11 * d0 / 0.72;
    float w1 = 0.012 + 0.11 * d1 / 0.72;
    if (dep > 0.0) {
      tower = min(tower, sdSeg(q, vec2(-w0, -d0), vec2(w1, -d1)) - 0.001);
      tower = min(tower, sdSeg(q, vec2(w0, -d0), vec2(-w1, -d1)) - 0.001);
      tower = min(tower, abs(q.y + d0) - 0.001 + step(w0, abs(q.x)) * 1.0);
    }
    // mast
    tower = min(tower, sdBox(q - vec2(0.0, 0.035), vec2(0.0015, 0.035)));
    // dishes
    tower = min(tower, sdBox(q - vec2(-0.03, -0.12), vec2(0.008, 0.014)));
    tower = min(tower, sdBox(q - vec2(0.045, -0.24), vec2(0.01, 0.016)));
  }
  float tc = smoothstep(px * 1.2, 0.0, tower);
  // the tower is a dark silhouette, rim-lit by its own lights
  col = mix(col, vec3(0.06, 0.07, 0.1) + vec3(0.25, 0.08, 0.1) * exp(-abs(q.y + 0.4) * 4.0), tc);
  al = max(al, tc * 0.9);
  // data rings from the antenna tip
  vec2 tip = vec2(0.0, 0.07);
  vec2 rq = q - tip;
  float r = length(rq);
  float ang = atan(rq.y, rq.x);
  float rings = 0.0;
  for (int k = 0; k < 5; k++) {
    float fk = float(k);
    float rk = fract(t * 0.18 + fk * 0.2) * 1.3;
    float band = exp(-abs(r - rk) * u_res.y * 0.12);
    float bits = step(0.45, hash(vec2(floor(ang * 14.0 + fk * 3.0), floor(t * 0.18 + fk * 0.2))));
    rings += band * (0.35 + 0.65 * bits) * (1.0 - rk / 1.3) * smoothstep(-0.6, 0.2, rq.y / max(r, 0.001));
  }
  // intro: a single bright burst ring
  float br = ti * 0.3;
  rings += exp(-abs(r - br) * u_res.y * 0.05) * 2.5 * exp(-ti * 0.6) * step(ti, 5.0);
  col += vec3(0.35, 0.75, 1.0) * rings * 0.6;
  // aviation lights: they come on bottom to top during the intro
  for (int k = 0; k < 4; k++) {
    float fk = float(k);
    float ly = fk == 0.0 ? 0.07 : -fk * 0.2;
    vec2 lp = q - vec2(0.0, ly);
    if (fk > 0.0) lp.x = abs(q.x) - (0.012 + 0.11 * fk * 0.2 / 0.72);
    float onk = step(0.8 - fk * 0.25, ti);
    float blink = step(0.5, fract(t * 0.8 + fk * 0.13));
    float lg = exp(-length(lp) * 160.0) * 2.0 + exp(-length(lp) * 35.0) * 0.4;
    col += vec3(1.0, 0.12, 0.08) * lg * blink * onk;
  }
  // distant city lights along the ground
  vec2 gq = vec2(p.x * 160.0, (p.y - 0.02) * 160.0);
  vec2 gid = floor(gq);
  float city = step(0.86, hash(gid)) * step(gid.y, 1.0) * step(-1.0, gid.y) * smoothstep(0.45, 0.1, length(fract(gq) - 0.5));
  col += vec3(1.0, 0.75, 0.4) * city * (0.5 + 0.5 * sin(t + hash(gid) * 30.0)) * 0.7;
  al = max(al, city * 0.6);
  float on = smoothstep(0.0, 0.5, ti);
  col *= (0.7 + 0.3 * u_k) * on;
  outp(col, al * on);
}`,
  },

  // Quantum computer: a gold dilution-refrigerator chandelier slowly turns; it cools from copper glow to a blue qubit pulse.
  quantenrechner: {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.55,
    frag: `${PRE}
float sdCyl(vec3 p, float r, float h) { vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(r, h); return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)); }
float mat;
float map(vec3 p) {
  float d = 1e3;
  mat = 0.0;
  // five plates, smaller towards the bottom
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float y = 0.55 - fi * 0.22;
    float r = 0.42 - fi * 0.06;
    d = min(d, sdCyl(p - vec3(0.0, y, 0.0), r, 0.018));
  }
  // rods in two rings, polar repetition
  float a = atan(p.z, p.x);
  float rr = length(p.xz);
  float sec = TAU / 6.0;
  float a6 = mod(a + sec * 0.5, sec) - sec * 0.5;
  vec2 q6 = vec2(cos(a6), sin(a6)) * rr;
  float rodIn = length(q6 - vec2(0.15, 0.0)) - 0.012;
  rodIn = max(rodIn, abs(p.y - 0.11) - 0.44);
  float rodOut = length(q6 - vec2(0.3, 0.0)) - 0.009;
  rodOut = max(rodOut, abs(p.y - 0.33) - 0.22);
  d = min(d, min(rodIn, rodOut));
  // wavy coax lines
  float sec2 = TAU / 12.0;
  float a12 = mod(a + sec2 * 0.5, sec2) - sec2 * 0.5;
  vec2 q12 = vec2(cos(a12), sin(a12)) * rr;
  float coax = length(q12 - vec2(0.085 + 0.012 * sin(p.y * 28.0), 0.0)) - 0.005;
  coax = max(coax, abs(p.y - 0.12) - 0.42);
  if (coax < d) { d = coax; mat = 1.0; }
  // mixing chamber and the chip shield
  float mc = sdCyl(p - vec3(0.0, -0.4, 0.0), 0.07, 0.05);
  d = min(d, mc);
  return d;
}
vec3 nrm(vec3 p) {
  vec2 e = vec2(0.0015, -0.0015);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}
void main() {
  ${T}
  vec2 p = cpf(vec2(0.5, 0.34));
  float ang = t * 0.15 + u_seed * 6.0;
  vec3 ro = vec3(sin(ang) * 2.1, 0.2, -cos(ang) * 2.1);
  vec3 fw = normalize(vec3(0.0, 0.08, 0.0) - ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(fw * 1.6 + rt * p.x + up * p.y);
  float tt = 0.8;
  float hit = 0.0;
  float m = 0.0;
  float glw = 0.0;
  vec3 chip = vec3(0.0, -0.5, 0.0);
  for (int i = 0; i < 70; i++) {
    vec3 q = ro + rd * tt;
    float d = map(q);
    vec3 cq = q - chip;
    glw += 0.0006 / (0.0008 + dot(cq, cq));
    if (d < 0.0015) { hit = 1.0; m = mat; break; }
    tt += d * 0.9;
    if (tt > 3.6) break;
  }
  float cool = smoothstep(0.5, 3.0, ti);
  vec3 col = vec3(0.0);
  float al = 0.0;
  if (hit > 0.5) {
    vec3 q = ro + rd * tt;
    vec3 n = nrm(q);
    vec3 rf = reflect(rd, n);
    vec3 L = normalize(vec3(-0.4, 0.8, -0.5));
    float dif = max(dot(n, L), 0.0);
    float spec = pow(max(dot(rf, L), 0.0), 40.0);
    // studio strip lights in the reflection
    float env = smoothstep(0.55, 0.75, rf.y) + 0.6 * smoothstep(0.92, 0.98, abs(sin(atan(rf.z, rf.x) * 2.0)));
    vec3 gold = vec3(0.85, 0.62, 0.3);
    vec3 base = m > 0.5 ? vec3(0.55, 0.58, 0.62) : gold;
    col = base * (0.07 + 0.45 * dif) + base * env * 0.55 + vec3(1.0, 0.95, 0.8) * spec * 0.8;
    // warm copper glow before it has cooled down
    col += vec3(1.0, 0.35, 0.1) * (1.0 - cool) * 0.25 * (0.5 + 0.5 * n.y);
    al = 1.0;
  }
  float pulse = 0.6 + 0.4 * sin(t * 3.0) * sin(t * 1.3);
  col += vec3(0.3, 0.6, 1.0) * glw * cool * pulse * 0.5;
  // intro: a ring of cold blue light runs down the stack
  float yRun = 0.75 - ti * 0.45;
  vec3 qh = ro + rd * tt;
  col += vec3(0.5, 0.8, 1.0) * hit * exp(-abs(qh.y - yRun) * 30.0) * step(ti, 3.2) * 0.8;
  float on = smoothstep(0.0, 0.6, ti);
  col *= (0.5 + 0.25 * u_k) * on;
  outp(col, max(al, 0.0) * on);
}`,
  },

  // Silicon wafer: an iridescent wafer spins in, a laser inspector checks die after die.
  siliziumwafer: {
    kind: 'gl',
    layer: 'back',
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cpf(vec2(0.5, 0.3));
  // slides in from the right during the intro, then turns slowly
  float slide = 1.0 - smoothstep(0.0, 1.4, ti);
  p.x -= slide * 1.2;
  float spin = t * 0.08 + 1.6 * slide * slide + u_seed * 6.0;
  vec2 q = rot(spin) * p;
  float r = length(q);
  float R = 0.38;
  float px = pxs() / fitk();
  vec3 col = vec3(0.0);
  float al = 0.0;
  float notch = length(q - vec2(0.0, -R)) - 0.018;
  float disc = max(r - R, -notch);
  float inside = smoothstep(px, -px, disc);
  if (inside > 0.0) {
    float ds = 0.06;
    vec2 cell = floor(q / ds);
    vec2 f = fract(q / ds);
    // only whole dies fit on the wafer
    vec2 cc = (cell + 0.5) * ds;
    float whole = step(length(abs(cc) + ds * 0.5), R - 0.01);
    float h = hash(cell + 7.0);
    // thin-film interference colour: changes with film thickness and viewing angle
    float th = 0.35 + 0.25 * h + 0.6 * dot(p, vec2(0.4, 0.7)) + 0.1 * sin(t * 0.3);
    vec3 film = 0.5 + 0.5 * cos(TAU * (th * 2.0 + vec3(0.0, 0.33, 0.67)));
    // die layout: street lines, bond pads, blocks
    float street = step(0.06, f.x) * step(f.x, 0.94) * step(0.06, f.y) * step(f.y, 0.94);
    vec2 sub = floor(f * 4.0);
    float blk = step(0.35, hash(cell * 3.1 + sub));
    float pads = step(0.86, max(abs(f.x - 0.5), abs(f.y - 0.5)) * 2.0) * step(0.5, fract((f.x + f.y) * 10.0));
    vec3 dieC = mix(vec3(0.08, 0.09, 0.12), mix(vec3(0.3), film, 0.55) * 0.45, 0.35 + 0.65 * blk) + vec3(0.6, 0.6, 0.55) * pads * 0.4;
    vec3 c = mix(vec3(0.12, 0.13, 0.16), dieC, street * whole);
    if (whole < 0.5) c = vec3(0.1, 0.11, 0.14) + film * 0.08;
    // specular streak of the room light across the mirror
    float sweep = mod(t * 0.25, 2.4) - 1.2;
    float spec = exp(-pow((p.x * 0.8 + p.y * 0.6 - sweep) * 7.0, 2.0));
    c += vec3(0.9, 0.95, 1.0) * spec * 0.35;
    // inspection: a laser box hops from die to die in raster order (after the slide-in)
    float N = 14.0;
    float stepI = floor(max(t - 1.6, 0.0) * 6.0);
    vec2 ins = vec2(mod(stepI, N) - N * 0.5, floor(mod(stepI / N, N)) - N * 0.5);
    float cur = step(abs(cell.x - ins.x), 0.5) * step(abs(cell.y - ins.y), 0.5) * whole * step(1.6, ti);
    float edge = step(0.88, max(abs(f.x - 0.5), abs(f.y - 0.5)) * 2.0);
    c += vec3(0.2, 1.0, 0.5) * cur * (edge + 0.25);
    // already inspected dies keep a faint pass/fail dot
    float idx = (cell.y + N * 0.5) * N + (cell.x + N * 0.5);
    float done = step(idx, mod(stepI, N * N) - 0.5) * whole * step(1.6, ti);
    float fail = step(0.92, hash(cell + 1.3));
    float dotm = smoothstep(0.12, 0.08, length(f - 0.5));
    c += mix(vec3(0.1, 0.7, 0.3), vec3(1.0, 0.2, 0.15), fail) * dotm * done * 0.8;
    // bevel highlight on the rim
    c += vec3(0.7, 0.75, 0.8) * smoothstep(0.012, 0.0, abs(disc + 0.004)) * 0.5;
    col = c;
    al = inside * 0.95;
  }
  float on = smoothstep(0.0, 0.3, ti);
  col *= (0.72 + 0.28 * u_k) * on;
  outp(col * al, al * on);
}`,
  },

  // Hard disk, lid off: platter spins up, the head unparks and seeks; read tracks glow behind it.
  festplatte: {
    kind: 'gl',
    layer: 'back',
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cpf(vec2(0.5, 0.3)) * 1.22;
  float px = pxs() / fitk() * 1.22;
  vec3 col = vec3(0.0);
  float al = 0.0;
  // casing
  float cas = sdBox(p - vec2(0.02, -0.02), vec2(0.47, 0.44)) - 0.03;
  float cc = smoothstep(px, -px, cas);
  vec3 alu = vec3(0.32, 0.34, 0.37) * (0.85 + 0.15 * noise(p * vec2(300.0, 8.0)));
  col = mix(col, alu * 0.5, cc);
  al = max(al, cc * 0.95);
  for (int i = 0; i < 4; i++) {
    vec2 sp = vec2(i == 0 || i == 3 ? -0.42 : 0.46, i < 2 ? 0.38 : -0.42);
    float sd = length(p - sp) - 0.016;
    col = mix(col, vec3(0.55), smoothstep(px, -px, sd));
    col = mix(col, vec3(0.15), smoothstep(px, -px, abs(dot(p - sp, vec2(0.7, 0.7))) - 0.003) * step(sd, 0.0));
  }
  float R = 0.37;
  float r = length(p);
  float a = atan(p.y, p.x);
  float w0 = 14.0;
  float ang = ti < 30.0 ? w0 * (ti - (1.0 - exp(-ti * 0.9)) / 0.9) : w0 * (t - 1.0 / 0.9);
  // seek target: a quick move, then a dwell on the track
  float k = floor(t * 1.1);
  float f = fract(t * 1.1);
  float r0 = mix(0.13, 0.34, hash1(k + u_seed * 10.0));
  float r1 = mix(0.13, 0.34, hash1(k + 1.0 + u_seed * 10.0));
  float unpark = smoothstep(1.2, 1.9, ti);
  float rt = mix(0.43, mix(r0, r1, smoothstep(0.0, 0.12, f)), unpark);
  vec2 P = vec2(0.36, -0.32);
  float L = 0.42;
  float lp = length(P);
  float cphi = clamp((rt * rt - lp * lp - L * L) / (2.0 * L * lp), -1.0, 1.0);
  float phi = atan(P.y, P.x) - acos(cphi);
  vec2 head = P + L * vec2(cos(phi), sin(phi));
  float pl = smoothstep(px, -px, r - R);
  if (pl > 0.0) {
    // brushed circular finish: a radial highlight that stays put while the disk spins
    float la = 2.2;
    float sheen = pow(abs(cos(a - la)), 30.0) + 0.6 * pow(abs(cos(a - la - 1.2)), 60.0);
    float rings = 0.9 + 0.1 * noise(vec2(r * 400.0, 0.5));
    vec3 pc = vec3(0.14, 0.15, 0.18) * rings + vec3(0.75, 0.8, 0.9) * sheen * (0.3 + 0.7 * r / R) * 0.4;
    float ha = atan(head.y, head.x);
    float behind = mod(ha - a, TAU);
    float trail = exp(-abs(r - length(head)) * 500.0) * exp(-behind * 1.4) * unpark;
    pc += vec3(0.2, 0.9, 1.0) * trail * 0.9;
    col = mix(col, pc, pl);
    float hub = smoothstep(px, -px, r - 0.075);
    col = mix(col, vec3(0.6, 0.62, 0.66) * (0.7 + 0.3 * cos(a - la)), hub);
    for (int i = 0; i < 6; i++) {
      float sa = ang + float(i) * TAU / 6.0;
      vec2 sp = vec2(cos(sa), sin(sa)) * 0.052;
      col = mix(col, vec3(0.2), smoothstep(px, -px, length(p - sp) - 0.008));
    }
    col = mix(col, vec3(0.3), smoothstep(px, -px, r - 0.018));
  }
  // parking ramp at the rim
  col = mix(col, vec3(0.12, 0.12, 0.14), smoothstep(px, -px, sdBox(rot(-0.9) * (p - vec2(0.27, 0.33)), vec2(0.045, 0.012))) * cc);
  // actuator: magnet, pivot, arm, slider
  float mag = length(p - P) - 0.11;
  mag = max(mag, dot(p - P, normalize(vec2(1.0, -0.4))) - 0.02);
  col = mix(col, vec3(0.1, 0.1, 0.12), smoothstep(px, -px, mag));
  float along = clamp(dot(p - P, head - P) / (L * L), 0.0, 1.0);
  float arm = sdSeg(p, P, head) - mix(0.028, 0.008, along);
  vec3 armC = vec3(0.62, 0.64, 0.68) * (0.75 + 0.25 * step(0.0, dot(p - P, vec2(-sin(phi), cos(phi)))));
  col = mix(col, armC, smoothstep(px, -px, arm));
  col = mix(col, vec3(0.75), smoothstep(px, -px, length(p - P) - 0.035));
  col = mix(col, vec3(0.25), smoothstep(px, -px, length(p - P) - 0.012));
  col = mix(col, vec3(0.9, 0.7, 0.3), smoothstep(px, -px, sdBox(p - head, vec2(0.009))));
  float led = step(0.5, hash(vec2(floor(t * 12.0), 1.0))) * unpark;
  col += vec3(0.2, 1.0, 0.4) * exp(-length(p - vec2(-0.44, -0.44)) * 120.0) * (0.3 + 1.5 * led) * cc;
  float on = smoothstep(0.0, 0.4, ti);
  col *= (0.75 + 0.3 * u_k) * on;
  outp(col * al, al * on);
}`,
  },

  // Superconductor: a frosty puck drops onto a magnet track, locks in place and glides, shedding nitrogen fog.
  supraleiter: {
    kind: 'gl',
    layer: 'back',
    frag: `${PRE}
void main() {
  ${T}
  vec2 p = cp(vec2(0.5, 0.0));
  float asp = aspect();
  float px = pxs();
  vec3 col = vec3(0.0);
  float al = 0.0;
  // magnet track: alternating poles, seen slightly from above
  float ty = 0.16;
  float tb = abs(p.y - ty) - 0.025;
  float track = smoothstep(px, -px, tb);
  float pole = step(0.5, fract(p.x * 9.0 + 0.25));
  vec3 tc = mix(vec3(0.5, 0.12, 0.12), vec3(0.12, 0.2, 0.5), pole) * (0.7 + 0.3 * smoothstep(-0.025, 0.025, p.y - ty));
  tc += vec3(0.8) * smoothstep(0.004, 0.0, abs(p.y - ty - 0.025)) * 0.5;
  col = mix(col, tc, track);
  al = max(al, track * 0.95);
  // puck: drops in, bounces, locks; then glides along (wrapping)
  float drop = ti < 3.0 ? 1.0 - smoothstep(0.0, 0.9, ti) : 0.0;
  float bob = 0.012 * exp(-max(ti - 0.9, 0.0) * 2.5) * sin(max(ti - 0.9, 0.0) * 18.0) * step(0.9, ti);
  float glide = max(ti - 2.6, 0.0) + (ti >= 30.0 ? t - 30.0 : 0.0);
  float x = sin(glide * 0.4) * asp * 0.3;
  vec2 pc = vec2(x, ty + 0.09 + drop * 0.5 + bob + 0.003 * sin(t * 2.0));
  vec2 dq = p - pc;
  float puck = sdBox(dq, vec2(0.095, 0.022)) - 0.01;
  float topE = length(dq / vec2(0.105, 0.028) - vec2(0.0, 1.0)) - 1.0;
  float pk = smoothstep(px, -px, min(puck, topE * 0.02));
  vec3 pcol = vec3(0.05, 0.05, 0.07) + vec3(0.6, 0.75, 0.9) * smoothstep(0.02, -0.01, topE * 0.02) * 0.25;
  pcol += vec3(0.85, 0.95, 1.0) * fbm4(dq * 90.0) * 0.07;
  // field lines between puck and track, flashing when it locks
  float lockF = exp(-pow((ti - 1.0) * 3.0, 2.0)) * 1.5 + 0.25;
  float fl = 0.0;
  for (int k = 0; k < 5; k++) {
    float fk = float(k) - 2.0;
    float xs = pc.x + fk * 0.038;
    float yy = (p.y - ty) / max(pc.y - 0.022 - ty, 0.01);
    float bend = xs + fk * 0.02 * sin(yy * PI);
    fl += exp(-abs(p.x - bend) * u_res.y * 0.6) * step(0.0, yy) * step(yy, 1.0);
  }
  col += vec3(0.4, 0.7, 1.0) * fl * lockF * 0.35;
  // nitrogen fog: falls off the puck, trails behind and pools along the track
  vec2 fq = dq;
  float dirx = cos(glide * 0.4) >= 0.0 ? 1.0 : -1.0;
  fq.x *= dirx;
  float trail = exp(-max(-fq.x, 0.0) * 5.0) * smoothstep(0.15, -0.05, fq.x);
  float down = smoothstep(0.06, -0.06, fq.y) * smoothstep(-0.12, -0.02, fq.y);
  float n = fbm4(vec2(fq.x * 9.0 + t * 0.4, fq.y * 14.0 + t * 1.2));
  float fog = n * trail * down * 1.3;
  float pool = smoothstep(0.06, 0.0, abs(p.y - ty - 0.035)) * fbm4(vec2(p.x * 6.0 - t * 0.2, t * 0.3)) * 0.35;
  fog += pool * smoothstep(0.0, 2.0, ti);
  fog = clamp(fog, 0.0, 0.8);
  col = mix(col, pcol, pk);
  al = max(al, pk);
  col += vec3(0.75, 0.85, 0.95) * fog * 0.55;
  al = max(al, fog * 0.55);
  float on = smoothstep(0.0, 0.3, ti);
  col *= (0.75 + 0.25 * u_k) * on;
  outp(col, al * on);
}`,
  },

  kugelbahn: perCard(marbleRun),
  windpark: perCard(windFarm),
  satellitenzug: perCard(satTrain),
  defragmentierung: perCard(defrag),
  magnetbahn: perCard(maglev),
  lochstreifen: perCard(punchTape),
}
