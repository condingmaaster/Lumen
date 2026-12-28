// Profile effects, group "welten" (loaded lazily with the first effect shown). See types.ts.
// Block-game worlds, pixel art, retro and cyber. All designs are Lumen's own.
import { base, pick, rnd } from './types'
import type { Fx, P } from './types'

// Shared GLSL: fp16-safe hashes (highp where the device has it), value noise, fbm, the card in CSS
// pixels (about 300 x 420, y up) and premultiplied output.
const C = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
#define HP highp
#else
#define HP mediump
#endif
float h12(HP vec2 p) { HP vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 h22(HP vec2 p) { HP vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.103, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float vn(HP vec2 p) {
  HP vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h12(i), h12(i + vec2(1.0, 0.0)), u.x), mix(h12(i + vec2(0.0, 1.0)), h12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm4(HP vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * vn(p); p = p * 2.03 + 17.0; a *= 0.5; } return v; }
float cardW() { return u_res.x / u_res.y * 420.0; }
vec2 cssP() { return v_uv * vec2(cardW(), 420.0); }
vec4 outc(vec3 c, float a) { a = clamp(a, 0.0, 1.0); return vec4(clamp(c, 0.0, 1.0) * a, a); }
// 1 where an 'over' effect may draw in the idle loop: banner, thin side and bottom edges.
float rim(vec2 P) {
  float W = cardW();
  float top = smoothstep(300.0, 345.0, P.y);
  float side = 1.0 - smoothstep(0.0, 22.0, min(P.x, W - P.x));
  float bot = 1.0 - smoothstep(0.0, 26.0, P.y);
  return max(top, max(side, bot) * 0.85);
}
`

// ---- canvas helpers ----

const mk = (w: number, h: number) => {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.ceil(w))
  c.height = Math.max(1, Math.ceil(h))
  return c
}

const glows = new Map<string, HTMLCanvasElement>()
/** Soft round glow sprite for an 'r,g,b' colour, drawn scaled with drawImage (no shadowBlur). */
function glow(rgb: string) {
  let g = glows.get(rgb)
  if (!g) {
    g = mk(64, 64)
    const c = g.getContext('2d')!
    const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32)
    gr.addColorStop(0, `rgba(${rgb},1)`)
    gr.addColorStop(0.3, `rgba(${rgb},0.4)`)
    gr.addColorStop(1, `rgba(${rgb},0)`)
    c.fillStyle = gr
    c.fillRect(0, 0, 64, 64)
    glows.set(rgb, g)
  }
  return g
}
const blit = (c: CanvasRenderingContext2D, g: HTMLCanvasElement, x: number, y: number, r: number) => c.drawImage(g, x - r, y - r, r * 2, r * 2)

/** Pixel sprite from ASCII art: one char per pixel, '.' is transparent. Rendered at px canvas pixels per art pixel. */
function sprite(rows: string[], pal: Record<string, string>, px: number) {
  const s = mk(rows[0].length * px, rows.length * px)
  const c = s.getContext('2d')!
  for (let y = 0; y < rows.length; y++)
    for (let x = 0; x < rows[y].length; x++) {
      const col = pal[rows[y][x]]
      if (!col) continue
      c.fillStyle = col
      c.fillRect(x * px, y * px, px, px)
    }
  return s
}

/** Frame clock for effects that run their own simulation in backdrop/overlay (t in ms, dt in s). */
function clock() {
  let last = -1
  return (t: number) => {
    const dt = last < 0 || t < last ? 0 : Math.min(0.05, (t - last) / 1000)
    last = t
    return dt
  }
}

/** Preallocated particle pool (no per-frame allocations). */
class Pool {
  n = 0
  x: Float32Array
  y: Float32Array
  vx: Float32Array
  vy: Float32Array
  age: Float32Array
  life: Float32Array
  size: Float32Array
  rot: Float32Array
  c: Uint8Array
  cap: number
  constructor(cap: number) {
    this.cap = cap
    this.x = new Float32Array(cap)
    this.y = new Float32Array(cap)
    this.vx = new Float32Array(cap)
    this.vy = new Float32Array(cap)
    this.age = new Float32Array(cap)
    this.life = new Float32Array(cap)
    this.size = new Float32Array(cap)
    this.rot = new Float32Array(cap)
    this.c = new Uint8Array(cap)
  }
  add(x: number, y: number, vx: number, vy: number, life: number, size: number, c: number, rot = 0) {
    if (this.n >= this.cap) return
    const i = this.n++
    this.x[i] = x
    this.y[i] = y
    this.vx[i] = vx
    this.vy[i] = vy
    this.age[i] = 0
    this.life[i] = life
    this.size[i] = size
    this.c[i] = c
    this.rot[i] = rot
  }
  /** Moves everything; g is gravity (px/s²), drag the velocity loss per second. */
  step(dt: number, g: number, drag = 0) {
    const f = Math.max(0, 1 - drag * dt)
    for (let i = this.n - 1; i >= 0; i--) {
      this.age[i] += dt
      if (this.age[i] >= this.life[i]) {
        this.kill(i)
        continue
      }
      this.vy[i] += g * dt
      this.vx[i] *= f
      this.vy[i] *= f
      this.x[i] += this.vx[i] * dt
      this.y[i] += this.vy[i] * dt
    }
  }
  kill(i: number) {
    const j = --this.n
    this.x[i] = this.x[j]
    this.y[i] = this.y[j]
    this.vx[i] = this.vx[j]
    this.vy[i] = this.vy[j]
    this.age[i] = this.age[j]
    this.life[i] = this.life[j]
    this.size[i] = this.size[j]
    this.c[i] = this.c[j]
    this.rot[i] = this.rot[j]
  }
  /** 1 → 0 over the life of particle i. */
  left(i: number) {
    return 1 - this.age[i] / this.life[i]
  }
}

const noDraw = () => {}
const fadeIn = (p: P) => Math.min(1, p.age * 3, (p.life - p.age) * 1.5)
const none = () => base({ life: 0 })
const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

/**
 * Per-canvas state for effects that run their own simulation: built by make(w, h) on first use and
 * again when that canvas changes size, so a card and an area layer showing the same effect at once
 * never share or reset each other's state. Immutable caches (sprites) stay module-level.
 */
function perCanvas<S>(make: (w: number, h: number) => S) {
  type E = { w: number; h: number; s: S }
  const map = new WeakMap<CanvasRenderingContext2D, E>()
  const bySize = new Map<string, S>()
  let cur: E | null = null
  return {
    /** State of canvas c; it also becomes the current one for this frame's spawn/step calls. */
    of(c: CanvasRenderingContext2D, w: number, h: number) {
      let e = map.get(c)
      if (!e || e.w !== w || e.h !== h) {
        // adopt the state a prewarm built for this size, if any, instead of building twice
        const key = `${w}x${h}`
        const pre = bySize.get(key)
        bySize.delete(key)
        e = { w, h, s: pre ?? make(w, h) }
        map.set(c, e)
      }
      cur = e
      return e.s
    },
    /** For spawn(w, h), which gets no canvas: this frame's state, or one kept per size (prewarm). */
    at(w: number, h: number) {
      if (cur && cur.w === w && cur.h === h) return cur.s
      const key = `${w}x${h}`
      let st = bySize.get(key)
      if (!st) {
        if (bySize.size > 8) bySize.clear()
        st = make(w, h)
        bySize.set(key, st)
      }
      return st
    },
  }
}

// ---- redstone ----

interface Trace {
  pts: number[]
  cum: number[]
  len: number
  period: number
  phase: number
}

function along(tr: Trace, d: number, out: { x: number; y: number }) {
  const { pts, cum } = tr
  for (let i = 0; i < cum.length - 1; i++) {
    if (d <= cum[i + 1] || i === cum.length - 2) {
      const u = Math.min(1, Math.max(0, (d - cum[i]) / Math.max(1e-3, cum[i + 1] - cum[i])))
      out.x = pts[i * 2] + (pts[i * 2 + 2] - pts[i * 2]) * u
      out.y = pts[i * 2 + 1] + (pts[i * 2 + 3] - pts[i * 2 + 1]) * u
      return
    }
  }
}

function strokeRange(c: CanvasRenderingContext2D, tr: Trace, a: number, b: number) {
  const { pts, cum } = tr
  c.beginPath()
  let started = false
  for (let i = 0; i < cum.length - 1; i++) {
    const s0 = cum[i]
    const s1 = cum[i + 1]
    if (s1 < a || s0 > b) continue
    const L = Math.max(1e-3, s1 - s0)
    const u0 = Math.max(0, (a - s0) / L)
    const u1 = Math.min(1, (b - s0) / L)
    const dx = pts[i * 2 + 2] - pts[i * 2]
    const dy = pts[i * 2 + 3] - pts[i * 2 + 1]
    if (!started) {
      c.moveTo(pts[i * 2] + dx * u0, pts[i * 2 + 1] + dy * u0)
      started = true
    }
    c.lineTo(pts[i * 2] + dx * u1, pts[i * 2 + 1] + dy * u1)
  }
  c.stroke()
}

function buildRedstone(w: number, h: number) {
  const rs = { traces: [] as Trace[], bg: null as HTMLCanvasElement | null, cx: 0, cy: 0, pt: { x: 0, y: 0 } }
  const cell = 12
  const cols = Math.floor(w / cell)
  const rows = Math.floor(h / cell)
  const ox = (w - cols * cell) / 2 + cell / 2
  const oy = (h - rows * cell) / 2 + cell / 2
  const sx = Math.floor(cols / 2)
  const sy = Math.floor(rows * 0.62)
  rs.cx = ox + sx * cell
  rs.cy = oy + sy * cell
  rs.traces = []
  const dirs = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ]
  for (let n = 0; n < 14; n++) {
    // half start at the central block, the rest at random edge cells
    let x = n < 8 ? sx : Math.floor(Math.random() * cols)
    let y = n < 8 ? sy : n % 2 ? 0 : rows - 1
    let d = n < 8 ? n % 4 : y === 0 ? 1 : 3
    const pts = [ox + x * cell, oy + y * cell]
    const steps = 10 + Math.floor(Math.random() * 22)
    for (let i = 0; i < steps; i++) {
      if (Math.random() < 0.28 && i > 1) d = (d + (Math.random() < 0.5 ? 1 : 3)) % 4
      const nx = x + dirs[d][0]
      const ny = y + dirs[d][1]
      if (nx < 1 || ny < 1 || nx > cols - 2 || ny > rows - 2) {
        d = (d + 1) % 4
        continue
      }
      x = nx
      y = ny
      pts.push(ox + x * cell, oy + y * cell)
    }
    // collapse collinear points
    const out: number[] = [pts[0], pts[1]]
    for (let i = 2; i < pts.length; i += 2) {
      const L = out.length
      if (L >= 4) {
        const ax = out[L - 4]
        const ay = out[L - 3]
        const bx = out[L - 2]
        const by = out[L - 1]
        if ((ax === bx && bx === pts[i]) || (ay === by && by === pts[i + 1])) {
          out[L - 2] = pts[i]
          out[L - 1] = pts[i + 1]
          continue
        }
      }
      if (out[L - 2] === pts[i] && out[L - 1] === pts[i + 1]) continue
      out.push(pts[i], pts[i + 1])
    }
    const cum = [0]
    for (let i = 2; i < out.length; i += 2) cum.push(cum[cum.length - 1] + Math.hypot(out[i] - out[i - 2], out[i + 1] - out[i - 1]))
    const len = cum[cum.length - 1]
    if (len < cell * 3) continue
    rs.traces.push({ pts: out, cum, len, period: 4 + Math.random() * 6, phase: Math.random() * 10 })
  }
  // static layer: dark stone, dust lines, lamps and the source block
  const S = 2
  const bg = mk(w * S, h * S)
  const c = bg.getContext('2d')!
  c.scale(S, S)
  for (let y = 0; y < h; y += 4)
    for (let x = 0; x < w; x += 4) {
      const v = 18 + Math.random() * 14 + (Math.random() < 0.08 ? 10 : 0)
      c.fillStyle = `rgb(${v + 4},${v - 4},${v - 2})`
      c.fillRect(x, y, 4, 4)
    }
  c.strokeStyle = 'rgba(0,0,0,0.35)'
  c.lineWidth = 1
  for (let x = 0; x <= w; x += 48) c.strokeRect(x, -1, 48, h + 2)
  c.lineCap = 'square'
  c.lineJoin = 'miter'
  for (const tr of rs.traces) {
    c.strokeStyle = '#3a0606'
    c.lineWidth = 4
    strokeRange(c, tr, 0, tr.len)
    c.strokeStyle = '#6e0d0a'
    c.lineWidth = 2
    strokeRange(c, tr, 0, tr.len)
    // lamp at the end
    const ex = tr.pts[tr.pts.length - 2]
    const ey = tr.pts[tr.pts.length - 1]
    c.fillStyle = '#3b2a1a'
    c.fillRect(ex - 6, ey - 6, 12, 12)
    c.fillStyle = '#5c4126'
    c.fillRect(ex - 4, ey - 4, 3, 3)
    c.fillRect(ex + 1, ey + 1, 3, 3)
  }
  rs.bg = bg
  return rs
}
const RS = perCanvas(buildRedstone)

// ---- xp orbs ----

const ORB_ART = ['..XXX..', '.XYYYX.', 'XYYWYYX', 'XYWYYYX', 'XYYYYYX', '.XYYYX.', '..XXX..']
let orbSprites: HTMLCanvasElement[] = []
interface OrbState {
  fill: number
  lvl: number
  flash: number
  ring: number
  rx: number
}
const ORBS = perCanvas((): OrbState => ({ fill: 0, lvl: Math.floor(Math.random() * 30) + 1, flash: -1e9, ring: -1e9, rx: 0 }))
interface Orb {
  delay: number
  tx: number
  w: number
  h: number
  st: OrbState
}
function orbSprite(i: number) {
  if (!orbSprites.length) {
    const tones = [
      ['#2f6b12', '#9be22d', '#f2ffd0'],
      ['#4d7a0d', '#c8f03a', '#ffffe0'],
      ['#6b7a0d', '#e8f04a', '#ffffff'],
      ['#3f7a1d', '#b5f566', '#f5ffe5'],
    ]
    orbSprites = tones.map(([x, y, w]) => sprite(ORB_ART, { X: x, Y: y, W: w }, 4))
  }
  return orbSprites[i]
}

// ---- tnt chain ----

const TNT_ART = [
  '....g....',
  '....g....',
  'RRrRRrRRr',
  'RRrRRrRRr',
  'WWWWWWWWW',
  'WkkWkWkkW',
  'WWWWWWWWW',
  'RRrRRrRRr',
  'RRrRRrRRr',
]
let tntImg: HTMLCanvasElement | null = null
const TNT = perCanvas((w: number) => {
  const n = Math.max(5, Math.floor((w - 16) / 32))
  const gap = (w - 16) / n
  return { n, x0: 8 + gap / 2, gap, y: 30, prev: 0, debris: new Pool(320), smoke: new Pool(80), booms: [] as { x: number; y: number; t: number }[], clk: clock() }
})
/** The canvas being drawn (set at the start of each overlay call; the helpers below read it). */
let tnt = TNT.at(300, 420)
const TNT_COLORS = ['#e0322b', '#8f1d18', '#f4f1e8', '#d8c48c', '#7d7d7d', '#ffb347']
const tntExplode = (s: number, i: number) => {
  for (let k = 0; k < 6; k++) {
    // idle explosion of block i happens at 6 + c * 4.5 + 1.2 for cycles where it is the victim
    if (s < 6) break
    const c = Math.floor((s - 6) / 4.5) - k
    if (c < 0) break
    if (Math.floor(hash(c) * tnt.n) === i) {
      const e = 6 + c * 4.5 + 1.2
      if (s >= e - 1.2) return e
    }
  }
  return -1
}
/** Block i: visible?, vertical drop offset and fuse flashing, as a function of time (s). */
function tntState(i: number, s: number) {
  const T = 0.5 + i * 0.2
  if (s < T) return { vis: true, dy: 0, lit: s > T - 0.7 }
  const R = 3.9 + i * 0.07
  let dy = 0
  if (s < R) return { vis: false, dy: 0, lit: false }
  const d = s - R
  dy = d < 0.45 ? -Math.pow(1 - d / 0.45, 2) * 120 : -Math.abs(Math.sin((d - 0.45) * 12)) * 6 * Math.max(0, 1 - (d - 0.45) * 3)
  const e = tntExplode(s, i)
  if (e > 0) {
    if (s < e) return { vis: true, dy, lit: true }
    const back = s - (e + 1.6)
    if (back < 0) return { vis: false, dy: 0, lit: false }
    dy = back < 0.4 ? -Math.pow(1 - back / 0.4, 2) * 80 : 0
  }
  return { vis: true, dy, lit: false }
}
function tntBoom(x: number, y: number, t: number, big: boolean) {
  const n = big ? 44 : 24
  for (let k = 0; k < n; k++) {
    const a = rnd(Math.PI * 0.95, Math.PI * 2.05)
    const v = rnd(110, big ? 460 : 300)
    tnt.debris.add(x + rnd(-6, 6), y + rnd(-6, 6), Math.cos(a) * v, Math.sin(a) * v - 60, rnd(1.6, 3), rnd(2.5, 7), Math.floor(Math.random() * TNT_COLORS.length), rnd(0, 6))
  }
  for (let k = 0; k < (big ? 9 : 6); k++) tnt.smoke.add(x + rnd(-10, 10), y + rnd(-8, 8), rnd(-40, 40), rnd(-50, -10), rnd(0.8, 1.6), rnd(6, 12), 0)
  // fireballs
  for (let k = 0; k < (big ? 12 : 7); k++) {
    const a = rnd(0, Math.PI * 2)
    const v = rnd(40, big ? 220 : 150)
    tnt.smoke.add(x, y, Math.cos(a) * v, Math.sin(a) * v * 0.7, rnd(0.35, 0.8), rnd(10, 22), 1)
  }
  if (tnt.booms.length > 12) tnt.booms.shift()
  tnt.booms.push({ x, y, t })
}

// ---- castle ----

interface Brick {
  x: number
  y: number
  v: number
  order: number
  kind: number
}
function buildCastle(w: number, h: number) {
  const castle = {
    bricks: [] as Brick[],
    bs: 10,
    imgs: [] as HTMLCanvasElement[],
    flags: [] as { x: number; y: number }[],
    windows: [] as { x: number; y: number }[],
  }
  const bs = Math.max(8, Math.round(w / 30))
  castle.bs = bs
  const cols = Math.floor(w / bs)
  const x0 = (w - cols * bs) / 2
  const set = new Map<string, number>()
  const put = (c: number, r: number, kind = 0) => c >= 0 && c < cols && set.set(`${c},${r}`, kind)
  const f = (u: number) => Math.round(u * (cols - 1))
  const tw = Math.max(4, Math.round(cols * 0.17))
  // curtain wall with crenels and a gate
  for (let c = f(0.12); c <= f(0.88); c++) for (let r = 0; r < 8; r++) put(c, r)
  for (let c = f(0.12); c <= f(0.88); c += 2) put(c, 8)
  const g0 = f(0.5) - 1
  for (let c = g0; c <= g0 + 3; c++) for (let r = 0; r < 5; r++) put(c, r, r === 4 && (c === g0 || c === g0 + 3) ? 0 : 2)
  // towers
  const towers = [0, cols - tw]
  for (const t0 of towers) {
    for (let c = t0; c < t0 + tw; c++) for (let r = 0; r < 14; r++) put(c, r)
    for (let c = t0; c < t0 + tw; c += 2) put(c, 14)
    const wc = t0 + Math.floor(tw / 2)
    put(wc, 9, 1)
    put(wc, 10, 1)
    put(wc, 4, 1)
  }
  // keep
  for (let c = f(0.34); c <= f(0.66); c++) for (let r = 8; r < 16; r++) put(c, r)
  for (let c = f(0.34); c <= f(0.66); c += 2) put(c, 16)
  put(f(0.5), 12, 1)
  put(f(0.5) + 1, 12, 1)
  put(f(0.5), 13, 1)
  put(f(0.5) + 1, 13, 1)
  castle.bricks = []
  castle.windows = []
  for (const [key, kind] of set) {
    const [c, r] = key.split(',').map(Number)
    const x = x0 + c * bs
    const y = h - (r + 1) * bs
    castle.bricks.push({ x, y, v: Math.floor(Math.random() * 3), order: r + Math.random() * 1.5, kind })
    if (kind === 1) castle.windows.push({ x: x + bs / 2, y: y + bs / 2 })
  }
  castle.bricks.sort((a, b) => a.order - b.order)
  castle.flags = [
    { x: x0 + (Math.floor(tw / 2) + 0.5) * bs, y: h - 15 * bs },
    { x: x0 + (cols - tw + Math.floor(tw / 2) + 0.5) * bs, y: h - 15 * bs },
    { x: x0 + (f(0.5) + 1) * bs, y: h - 17 * bs },
  ]
  // brick sprites at 2x: stone variants, window, door
  const S = bs * 2
  const p = 2 * Math.max(1, Math.round(bs / 5))
  const make = (fn: (x: number, y: number) => string) => {
    const img = mk(S, S)
    const c = img.getContext('2d')!
    for (let y = 0; y < S; y += p) for (let x = 0; x < S; x += p) ((c.fillStyle = fn(x / S, y / S)), c.fillRect(x, y, p, p))
    return img
  }
  const stone = (base: number) => (u: number, v: number) => {
    const e = u < 0.15 || v < 0.15 ? 18 : u > 0.82 || v > 0.82 ? -22 : 0
    const n = base + e + Math.floor(Math.random() * 22) - 11
    return `rgb(${n},${n},${n + 8})`
  }
  castle.imgs = [
    make(stone(92)),
    make(stone(80)),
    make(stone(104)),
    make((u, v) => (u < 0.15 || u > 0.85 || v < 0.15 ? '#4a4a55' : `rgb(${40 + Math.random() * 20},${22 + Math.random() * 10},12)`)),
    make((_u, v) => {
      const n = Math.floor(Math.random() * 18)
      return v % 0.5 < 0.08 ? '#3a2412' : `rgb(${110 + n},${72 + n},${38})`
    }),
  ]
  return castle
}
const CASTLE = perCanvas(buildCastle)
/** Position of brick i at time s: returns y offset and alpha (0 = not there). */
function brickAt(i: number, n: number, s: number, out: { dx: number; dy: number; a: number; hit: number }) {
  const g = 1800
  out.dx = 0
  out.a = 1
  out.hit = 0
  const land = (start: number) => {
    const d = s - start
    if (d < 0) {
      out.a = 0
      return
    }
    const fall = 0.5 * g * d * d
    const H = 260
    out.dy = Math.min(0, fall - H)
    if (fall >= H) out.hit = Math.max(0, 1 - (fall - H) / 900)
  }
  if (s < 3.6) return land((i / n) * 3.0 - 0.15)
  const u = (s - 3.6) % 30
  if (u < 22) {
    out.dy = 0
    return
  }
  if (u < 24) {
    const d = u - 22 - hash(i) * 0.6
    if (d < 0) return void (out.dy = 0)
    out.dy = 0.5 * g * d * d
    out.dx = (hash(i + 7) - 0.5) * 160 * d
    out.a = Math.max(0, 1 - d * 0.8)
    return
  }
  land(24 + (i / n) * 5.4)
}

// ---- ender particles ----

const ENDER_COLS = ['#f0abfc', '#e879f9', '#c026d3', '#a855f7', '#7e22ce', '#3b0764']
/** Centre of the swirl: mid-card, rising into the banner after the intro. */
const enderCy = (h: number, t: number) => h * (0.42 - 0.29 * Math.min(1, Math.max(0, (t - 3000) / 1400)))
interface Spiral {
  r: number
  a: number
  vr: number
  va: number
  pop: boolean
  w: number
  h: number
}

// ---- vaporwave ----

// octahedron + cube wireframes
const OCTA = [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1]
const OCTA_E = [0, 2, 0, 3, 0, 4, 0, 5, 1, 2, 1, 3, 1, 4, 1, 5, 2, 4, 2, 5, 3, 4, 3, 5]
const CUBE = [-1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1]
const CUBE_E = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7]
const proj = new Float32Array(16)
function wire(c: CanvasRenderingContext2D, v: number[], e: number[], cx: number, cy: number, r: number, ax: number, ay: number, dx: number) {
  const ca = Math.cos(ax)
  const sa = Math.sin(ax)
  const cb = Math.cos(ay)
  const sb = Math.sin(ay)
  for (let i = 0; i < v.length / 3; i++) {
    const x = v[i * 3]
    const y = v[i * 3 + 1]
    const z = v[i * 3 + 2]
    const x1 = x * cb - z * sb
    const z1 = x * sb + z * cb
    const y1 = y * ca - z1 * sa
    const z2 = y * sa + z1 * ca
    const f = 3 / (z2 + 4.5)
    proj[i * 2] = cx + x1 * r * f + dx
    proj[i * 2 + 1] = cy + y1 * r * f
  }
  c.beginPath()
  for (let i = 0; i < e.length; i += 2) {
    c.moveTo(proj[e[i] * 2], proj[e[i] * 2 + 1])
    c.lineTo(proj[e[i + 1] * 2], proj[e[i + 1] * 2 + 1])
  }
  c.stroke()
}
function palm(c: CanvasRenderingContext2D, x: number, y: number, hgt: number, dir: number, sway: number) {
  c.strokeStyle = '#1a0628'
  c.fillStyle = '#1a0628'
  c.lineWidth = 5
  c.lineCap = 'round'
  const tx = x + dir * hgt * 0.25 + sway * 6
  const ty = y - hgt
  c.beginPath()
  c.moveTo(x, y)
  c.quadraticCurveTo(x + dir * hgt * 0.02, y - hgt * 0.6, tx, ty)
  c.stroke()
  c.lineWidth = 3
  for (let i = 0; i < 7; i++) {
    const a = -Math.PI / 2 + (i - 3) * 0.55 + sway * 0.1
    const L = hgt * (0.42 + (i % 2) * 0.1)
    const ex = tx + Math.cos(a) * L
    const ey = ty + Math.sin(a) * L * 0.5 + L * 0.35
    c.beginPath()
    c.moveTo(tx, ty)
    c.quadraticCurveTo(tx + Math.cos(a) * L * 0.6, ty + Math.sin(a) * L * 0.7 - 6, ex, ey)
    c.stroke()
  }
}

// ---- hacker terminal ----

const hex = (n: number) => Math.floor(Math.random() * 16 ** n).toString(16).padStart(n, '0')
function buildTerminal() {
  const L: string[] = []
  const K: number[] = []
  const add = (s: string, k = 0) => (L.push(s), K.push(k))
  const chunks = () => `${Math.floor(rnd(-40, 40))},${Math.floor(rnd(-40, 40))}`
  const verbs = ['scan chunk', 'decrypt region', 'trace ping', 'map cave', 'patch block', 'sync beacon', 'probe stronghold', 'index ores in']
  add('lumen@cousinsmp:~$ ./breach --world=overworld', 2)
  for (let i = 0; i < 70; i++) {
    const r = Math.random()
    if (r < 0.3) add(`0x${hex(6)}  ${hex(2)} ${hex(2)} ${hex(2)} ${hex(2)} ${hex(2)} ${hex(2)} ${hex(2)} ${hex(2)}`, 1)
    else if (r < 0.55) add(`> ${pick(verbs)} [${chunks()}] ... ${Math.random() < 0.85 ? 'ok' : 'RETRY'}`, Math.random() < 0.15 ? 3 : 0)
    else if (r < 0.75) {
      const pct = Math.floor(rnd(5, 100))
      const n = Math.round(pct / 10)
      add(`[${'#'.repeat(n)}${'.'.repeat(10 - n)}] ${pct}% ${pick(['redstone.dll', 'nether.key', 'spawn.mca', 'diamond.idx', 'end.gate'])}`, 4)
    } else if (r < 0.88) add(`  ${pick(['creeper-firewall', 'enderguard', 'obsidian-shield', 'piglin-proxy'])}: ${pick(['bypassed', 'patched', 'evaded', 'spoofed'])}`, 2)
    else add(`  seed ${hex(8)}-${hex(4)}  xyz ${chunks()},${Math.floor(rnd(-60, 300))}`, 1)
  }
  return { lines: L, kinds: new Uint8Array(K) }
}
const TERM_COLS = ['#4ade80', '#22c55e', '#bbf7d0', '#f87171', '#fbbf24']
const TERM_FONT = '"Hack", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

/** Per-canvas terminal state (a card and an area layer can show it at once). */
interface TermState {
  w: number
  h: number
  lines: string[]
  kinds: Uint8Array
  /** Width of one character per font size (monospace). */
  cw: Record<number, number>
  /** Lines cut to a given number of characters (with an ellipsis), built once per length. */
  cut: Map<number, string[]>
  /** Idle panel: a corner of the banner on a card, a bottom corner in a big area. */
  area: boolean
  px: number
  py: number
  pw: number
  ph: number
  rows: number
  fs: number
  lh: number
}
const termStates = new WeakMap<CanvasRenderingContext2D, TermState>()
function termState(c: CanvasRenderingContext2D, w: number, h: number, t: number) {
  let st = termStates.get(c)
  if (st && st.w === w && st.h === h) return st
  const data = st ?? buildTerminal()
  // Area layers (ambient) start prewarmed at t ≈ 8 s, cards at 0 with their intro; decided once.
  const area = st ? st.area : t > 3800
  const fs = area ? 10 : 9
  const lh = fs + 3
  const rows = area ? 6 : 4
  const ph = 13 + rows * lh + 5
  // Card: right part of the banner, clear of the avatar (bottom left of the banner) and the name.
  const pw = area ? Math.min(300, w - 24) : Math.round(w - 8 - Math.max(w * 0.37, 104))
  const px = area ? Math.round(w - pw - 12) : Math.round(w - 8 - pw)
  const py = area ? Math.round(h - ph - 12) : 8
  st = { w, h, lines: data.lines, kinds: data.kinds, cw: st ? st.cw : {}, cut: st ? st.cut : new Map(), area, px, py, pw, ph, rows, fs, lh }
  termStates.set(c, st)
  return st
}
function termCut(c: CanvasRenderingContext2D, st: TermState, fs: number, width: number) {
  let cw = st.cw[fs]
  if (!cw) {
    c.font = `${fs}px ${TERM_FONT}`
    cw = st.cw[fs] = c.measureText('0123456789abcdef').width / 16 || fs * 0.6
  }
  const n = Math.max(4, Math.floor(width / cw))
  const key = fs * 1000 + n
  let cut = st.cut.get(key)
  if (!cut) {
    cut = st.lines.map((s) => (s.length > n ? s.slice(0, n - 1) + '…' : s))
    st.cut.set(key, cut)
  }
  return cut
}

// ---- 8-bit shooter ----

const SHIP = ['....w....', '...wcw...', '...cBc...', '..ccccc..', '.cccwccc.', 'ccr.c.rcc', 'c...c...c']
const ALIEN_A = [
  ['...XX...', '..XXXX..', '.XXOOXX.', 'XXXOOXXX', '.XXXXXX.', '..X..X..', '.X....X.'],
  ['...XX...', '..XXXX..', '.XXOOXX.', 'XXXOOXXX', '.XXXXXX.', '..X..X..', '..X..X..'],
]
const ALIEN_B = [
  ['X......X', 'XX.XX.XX', 'XXXXXXXX', '.XOXXOX.', '..XXXX..', '...XX...'],
  ['........', 'X..XX..X', 'XXXXXXXX', 'XXOXXOXX', '..XXXX..', '...XX...'],
]
interface Foe {
  bx: number
  by: number
  dead: number
  kind: number
}
const SHOOT = perCanvas((w: number, h: number) => {
  const N = 90
  const stars = new Float32Array(N * 3)
  for (let i = 0; i < N; i++) {
    stars[i * 3] = Math.random() * w
    stars[i * 3 + 1] = Math.random() * h
    stars[i * 3 + 2] = 1 + (i % 3)
  }
  const foes: Foe[] = []
  for (let r = 0; r < 2; r++) for (let i = 0; i < 6; i++) foes.push({ bx: (i + 0.5) / 6, by: r, dead: -1, kind: r })
  return { stars, foes, ship: w / 2, shots: new Pool(30), bombs: new Pool(16), boom: new Pool(300), cool: 0, score: 0, clk: clock() }
})
let shootImg: HTMLCanvasElement[] = []
function shooterSprites() {
  if (!shootImg.length) {
    const pa = { X: '#e879f9', O: '#fef08a' }
    const pb = { X: '#22d3ee', O: '#fb7185' }
    shootImg = [
      sprite(ALIEN_A[0], pa, 2),
      sprite(ALIEN_A[1], pa, 2),
      sprite(ALIEN_B[0], pb, 2),
      sprite(ALIEN_B[1], pb, 2),
      sprite(SHIP, { w: '#ffffff', c: '#94a3b8', B: '#38bdf8', r: '#ef4444' }, 2),
    ]
  }
  return shootImg
}
const BOOM_COLS = ['#ffffff', '#fde047', '#fb923c', '#f472b6', '#22d3ee', '#a3e635']

// ---- sakura ----

const SAK_COLS = ['#ffd1e6', '#ffb3d4', '#ff8fbf', '#f472b6', '#fff0f6']
function buildSakura(w: number, h: number) {
  const sak = {
    branch: null as HTMLCanvasElement | null,
    bw: 0,
    bh: 0,
    ax: 0,
    ay: 0,
    blooms: [] as { x: number; y: number; c: number; s: number }[],
  }
  const px = 3
  const bw = Math.ceil((w * 0.62) / px)
  const bh = Math.ceil((h * 0.19) / px)
  const grid = new Uint8Array(bw * bh)
  sak.blooms = []
  const plot = (x: number, y: number, v: number) => {
    const ix = Math.round(x)
    const iy = Math.round(y)
    if (ix >= 0 && iy >= 0 && ix < bw && iy < bh) grid[iy * bw + ix] = v
  }
  const grow = (x: number, y: number, a: number, len: number, th: number, depth: number) => {
    for (let i = 0; i < len; i++) {
      for (let k = 0; k < th; k++) plot(x, y + k, k === 0 ? 2 : 1)
      a += rnd(-0.25, 0.25)
      x += Math.cos(a)
      y += Math.sin(a)
      // branching odds fall with length so big areas don't grow exponentially many twigs
      if (depth > 0 && Math.random() < Math.min(0.09, 5 / len) && i > 3) grow(x, y, a + rnd(0.5, 1.1) * (Math.random() < 0.5 ? 1 : -1), len * 0.55, Math.max(1, th - 1), depth - 1)
      if (sak.blooms.length < 700 && Math.random() < (depth < 2 ? 0.35 : 0.12)) sak.blooms.push({ x: x * px + rnd(-4, 4), y: y * px + rnd(-5, 5), c: Math.floor(Math.random() * 4), s: Math.random() })
    }
    for (let k = 0; k < 4 && sak.blooms.length < 760; k++) sak.blooms.push({ x: x * px + rnd(-6, 6), y: y * px + rnd(-6, 6), c: Math.floor(Math.random() * 4), s: Math.random() })
  }
  grow(bw - 1, 2, Math.PI * 0.9, bw * 0.95, 3, 3)
  grow(bw - 1, 10, Math.PI * 0.75, bw * 0.4, 2, 2)
  const S = 2
  const img = mk(bw * px * S, bh * px * S)
  const c = img.getContext('2d')!
  for (let y = 0; y < bh; y++)
    for (let x = 0; x < bw; x++) {
      const v = grid[y * bw + x]
      if (!v) continue
      c.fillStyle = v === 2 ? '#6b4033' : '#3d2219'
      c.fillRect(x * px * S, y * px * S, px * S, px * S)
    }
  sak.branch = img
  sak.bw = bw * px
  sak.bh = bh * px
  sak.ax = w - sak.bw
  sak.ay = 0
  // keep blossoms inside the banner strip
  for (const b of sak.blooms) b.y = Math.min(b.y, bh * px - 4)
  sak.blooms.sort((a, b) => a.s - b.s)
  return sak
}
const SAK = perCanvas(buildSakura)
const gust = (t: number) => Math.sin(t * 0.0006) * 0.6 + Math.sin(t * 0.0017 + 1) * 0.4

// ---- totem shield ----

const EMBLEM = [
  '.......YYYYYYYYY.......',
  'YY....YGGGGGGGGGY....YY',
  'YYY...YGGGGWGGGGY...YYY',
  '.YYY..YGGGWWWGGGY..YYY.',
  '..YYYYYGGGGWGGGGYYYYY..',
  '...YYYYGGGGWGGGGYYYY...',
  '.....YYYGGGGGGGYYY.....',
  '.......YGGGGGGGY.......',
  '........YGGGGGY........',
  '.........YGGGY.........',
  '..........YYY..........',
]
let totemImg: HTMLCanvasElement | null = null
const TOTEM = perCanvas((w: number, h: number) => {
  // hex cells along the rim, stored as x, y, perimeter position
  const hx: number[] = []
  const r = 9
  const per = 2 * (w + h)
  const step = r * 1.75
  for (let d = 0; d < per; d += step) {
    let x = 0
    let y = 0
    if (d < w) ((x = d), (y = 0))
    else if (d < w + h) ((x = w), (y = d - w))
    else if (d < 2 * w + h) ((x = w - (d - w - h)), (y = h))
    else ((x = 0), (y = h - (d - 2 * w - h)))
    hx.push(Math.min(w - 7, Math.max(7, x)), Math.min(h - 7, Math.max(7, y)), d)
  }
  return { hexes: hx, per, p: new Pool(420), clk: clock(), emit: 0 }
})
const TOTEM_COLS = ['#facc15', '#fde047', '#a3e635', '#4ade80', '#22c55e', '#fef9c3']

// ---- pixel dragon ----
// Side-view sprite parts (facing right), composed once into 8 frames (4 wing beats × jaw shut/open)
// plus their mirror images. The tail is drawn per frame so it can undulate. Frames are shared and
// never change after the build; everything that moves lives in per-canvas state (DrgState).

const DRG_PAL: Record<string, string> = {
  o: '#1c0b33', D: '#4c1d95', B: '#7c3aed', L: '#a78bfa', b: '#fbcfe8', p: '#f472b6', s: '#f0abfc',
  h: '#fef3c7', H: '#d4b483', e: '#ffffff', k: '#1c0b33', y: '#facc15', m: '#9d174d', t: '#ffffff',
  n: '#2e1065', c: '#fef3c7', W: '#6d28d9', w: '#8b5cf6', r: '#c4b5fd', R: '#ede9fe', X: '#c4b5fd',
}
/** Far wing: same art, dimmed. */
const DRG_PAL_FAR: Record<string, string> = { o: '#1c0b33', W: '#3b1470', w: '#4c1d95', r: '#6d4fb0', R: '#8b74c9', X: '#6d4fb0' }
const DRG_BODY = [
  '........................',
  '...................s....',
  '.................sooo...',
  '...........s..s..oBBo...',
  '.........soo.sooooBBo...',
  '.......ooooBoooBBBBBBo..',
  '.....ooBBBBBBBBBBLLBbo..',
  '....oBBBLLLLLLLBBBBbbo..',
  '...oBBLLBBBBBBBBBBbbo...',
  '..oBBBBBBBBBBBBBBbbpo...',
  '..oDBBBBBBBBBBBBbbbo....',
  '..oDDBBBBBBBBBBbbpbo....',
  '...oDDDBBBBBbbbbbbo.....',
  '....ooDDDDDbpbbbboo.....',
  '.....oDDDooooooDBBo.....',
  '...ccoDDo....ccoDBo.....',
  '.....ooo.......ooo......',
]
const DRG_HEAD = [
  'hh..............',
  '.hHh............',
  '..hHhoooo.......',
  '..ohBBBBBoo.....',
  '.oBBLLLLLBBooo..',
  '.oBBByeBBBBBBBo.',
  'oBBBBykBBBBBBnBo',
  'oDBBBBBBBBBBBBBo',
  'oDDBBBBBBBBtBtBo',
  '.oDDbbbbbbbbbbo.',
  '..oobbbbbbbbbo..',
  '....ooooooooo...',
]
const DRG_HEAD_OPEN = [
  'hh..............',
  '.hHh............',
  '..hHhoooo.......',
  '..ohBBBBBoo.....',
  '.oBBLLLLLBBooo..',
  '.oBBByeBBBBBBBo.',
  'oBBBBykBBBBBBnBo',
  'oDBBBBBBBBBBBBBo',
  'oDDBBBBBBtototoo',
  '.oDDBmmmmmmmm...',
  '..oDbbmmmmmmm...',
  '...obbbbtototo..',
  '....oobbbbbbo...',
  '......oooooo....',
]
/** Wing beat: up, half up, level, down. 'X' is the shoulder joint. */
const DRG_WINGS = [
  [
    '.r..............',
    'or..............',
    'oRr.............',
    'oWRr............',
    'oWwRr...........',
    '.oWwRr..........',
    '.oWWwRrr........',
    '..oWWwWRrr......',
    '..oWWWwWWRrr....',
    '...oWWWwWWWRrr..',
    '....oWWWwWWWWRr.',
    '.....ooWWwWWWWr.',
    '.......oooWWWWrX',
  ],
  [
    'rr..............',
    'oRrrr...........',
    'oWwRRrrr........',
    '.oWWwwRRrrr.....',
    '..oWWWwwWRRrr...',
    '...ooWWWwWWRRr..',
    '.....ooWWWwWWRr.',
    '.......ooWWWWWr.',
    '.........ooWWWr.',
    '...........oooRX',
  ],
  [
    '..........rrrr..',
    '.....rrrrrRRRRr.',
    'rrrrrRRRRWWWWWWX',
    'oWWWWwWWWWwWWWo.',
    '.ooWWwWWWwWWWo..',
    '...ooWwWWwWWo...',
    '.....ooWwWWo....',
    '.......oooo.....',
  ],
  [
    '...........rrrrX',
    '.........rrRWWo.',
    '.......rrRWWwo..',
    '.....rrRWWwWo...',
    '....rRWWwWWWo...',
    '...rRWwWWWo.....',
    '..rRWwWWo.......',
    '..rWwWo.........',
    '..rwo...........',
    '..ro............',
    '...o............',
  ],
]
const DRG_TIP = ['..oo.', '.osso', 'osssB', '.osso', '..oo.']
const DRG_FIRE = ['#ffffff', '#fef08a', '#f9a8d4', '#e879f9', '#a855f7', '#6b21a8']
/** Frame size and the dragon's reference point inside it (middle of the body). */
const DRG_W = 56
const DRG_H = 40
const DRG_AX = 30
const DRG_AY = 20

function paintArt(c: CanvasRenderingContext2D, rows: string[], pal: Record<string, string>, ox: number, oy: number) {
  for (let y = 0; y < rows.length; y++)
    for (let x = 0; x < rows[y].length; x++) {
      const col = pal[rows[y][x]]
      if (!col) continue
      c.fillStyle = col
      c.fillRect(ox + x, oy + y, 1, 1)
    }
}
const shoulderOf = (rows: string[]) => {
  for (let y = 0; y < rows.length; y++) {
    const x = rows[y].indexOf('X')
    if (x >= 0) return [x, y]
  }
  return [0, 0]
}
const mirror = (src: HTMLCanvasElement) => {
  const m = mk(src.width, src.height)
  const c = m.getContext('2d')!
  c.translate(src.width, 0)
  c.scale(-1, 1)
  c.drawImage(src, 0, 0)
  return m
}

interface DrgArt {
  /** [facing right, facing left][jaw * 4 + wing frame] */
  fr: HTMLCanvasElement[][]
  tip: HTMLCanvasElement[]
  /** Eye (top-left of 2×2) per wing frame, right-facing frame coordinates. */
  eye: number[]
  /** Vertical body offset per wing frame (the body lifts on the downstroke). */
  bob: number[]
}
let drgArt: DrgArt | null = null
function dragonArt() {
  if (drgArt) return drgArt
  const right: HTMLCanvasElement[] = []
  const eye: number[] = []
  const bob = [0, 0, -1, -1]
  for (let jaw = 0; jaw < 2; jaw++)
    for (let f = 0; f < 4; f++) {
      const cv = mk(DRG_W, DRG_H)
      const c = cv.getContext('2d')!
      const b = bob[f]
      const hy = 8 + b + (f === 2 ? 1 : 0)
      // the far wing beats with the near one, peeking out above and behind it
      const far = DRG_WINGS[f]
      const [fx, fy] = shoulderOf(far)
      paintArt(c, far, DRG_PAL_FAR, 33 - fx, 16 + b - fy)
      paintArt(c, DRG_BODY, DRG_PAL, 18, 14 + b)
      paintArt(c, jaw ? DRG_HEAD_OPEN : DRG_HEAD, DRG_PAL, 35, hy)
      const near = DRG_WINGS[f]
      const [nx, ny] = shoulderOf(near)
      paintArt(c, near, DRG_PAL, 29 - nx, 18 + b - ny)
      right.push(cv)
      if (!jaw) eye.push(40, hy + 5)
    }
  const tip = mk(5, 5)
  paintArt(tip.getContext('2d')!, DRG_TIP, DRG_PAL, 0, 0)
  drgArt = { fr: [right, right.map(mirror)], tip: [tip, mirror(tip)], eye, bob }
  return drgArt
}

/** Per-canvas dragon state, so a card and an area layer showing it at once don't clash. */
interface DrgState {
  w: number
  h: number
  q: number
  low: HTMLCanvasElement
  lc: CanvasRenderingContext2D
  fire: Pool
  clk: (t: number) => number
  wing: number
  emit: number
  puff: number
  x: number
  y: number
}
const drgStates = new WeakMap<CanvasRenderingContext2D, DrgState>()
function dragonState(c: CanvasRenderingContext2D, w: number, h: number) {
  let st = drgStates.get(c)
  if (st && st.w === w && st.h === h) return st
  // Art pixel size: 3 on a profile card, growing with big area layers.
  const q = Math.max(2, Math.min(6, Math.round(Math.min(w, h) / 120)))
  const low = mk(w / q + 1, h / q + 1)
  const lc = low.getContext('2d')
  if (!lc) return null
  if (!st) st = { w, h, q, low, lc, fire: new Pool(220), clk: clock(), wing: 0, emit: 0, puff: 0, x: -999, y: 0 }
  else Object.assign(st, { w, h, q, low, lc, x: -999 })
  st.fire.n = 0
  drgStates.set(c, st)
  return st
}
/** Loop flight: steady sweeps across the top, turning around with the head at the edge (s ≥ 3.8). */
const DRG_LOOP = 11
const DRG_K = Math.asin(0.985)
/** Loop phase at s = 3.8: heading right at 3/4 of the width, where the intro ends. */
const DRG_U0 = Math.asin(Math.sin(0.4 * DRG_K) / 0.985)
function dragonLoop(s: number, L: number, H: number, out: { x: number; y: number; dir: number }) {
  const R = Math.max(L / 2 - 18, L * 0.2)
  const u = DRG_U0 + ((s - 3.8) / DRG_LOOP) * Math.PI * 2
  // rounded triangle wave: constant speed, quick turns
  out.x = L / 2 + (R * Math.asin(0.985 * Math.sin(u))) / DRG_K
  out.dir = Math.cos(u) >= 0 ? 1 : -1
  out.y = Math.max(16, H * 0.15 + Math.sin(u * 2 + 0.7) * H * 0.035 + Math.sin(s * 1.7) * 1.5)
}
const drgPos = { x: 0, y: 0, dir: 1 }

export const FX: Record<string, Fx> = {
  // Swirling purple portal behind the card, ignites from the middle, framed by dark pixel blocks.
  portalwirbel: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  vec2 q = floor(P / 3.0) * 3.0 + 1.5;
  float t = mod(u_time, 120.0);
  vec2 d = (q - vec2(W * 0.5, 175.0)) / 200.0;
  float r = length(d) * (1.0 + 0.04 * sin(t * 2.1));
  float a = atan(d.y, d.x);
  float sw = a + 2.2 / (r * 3.0 + 0.45) - t * 0.35;
  vec2 w = vec2(cos(sw), sin(sw)) * (r * 2.5 + 0.6);
  float n = fbm4(w * 1.3 + vec2(t * 0.15, 0.0));
  float v = fbm4(w * 2.2 + n * 2.5 + vec2(0.0, -t * 0.22));
  float rib = pow(abs(sin(sw * 3.0 + v * 7.0 + r * 6.0)), 8.0);
  vec3 col = mix(vec3(0.10, 0.01, 0.22), vec3(0.45, 0.08, 0.78), smoothstep(0.25, 0.65, v));
  col = mix(col, vec3(0.92, 0.62, 1.0), smoothstep(0.58, 0.82, v) * 0.85);
  col += vec3(0.6, 0.3, 0.9) * rib * 0.35;
  col += vec3(0.7, 0.4, 1.0) * exp(-r * 5.0) * 0.7;
  // drifting portal motes
  vec2 g = q + vec2(sin(q.y * 0.02 + t) * 6.0, -t * 24.0);
  vec2 cell = floor(g / 15.0);
  float hm = h12(cell);
  vec2 f = fract(g / 15.0) - h22(cell) * 0.7 - 0.15;
  float mote = step(0.86, hm) * step(max(abs(f.x), abs(f.y)), 0.1) * (0.5 + 0.5 * sin(t * 4.0 + hm * 30.0));
  col += vec3(0.85, 0.55, 1.0) * mote;
  // ignition from the centre
  float R = u_time * 0.55;
  float lit = smoothstep(R, R - 0.12, r);
  float ring = exp(-abs(r - R) * 22.0) * (1.0 - smoothstep(2.5, 3.6, u_time));
  col = col * lit * (0.52 + 0.48 * u_k) + vec3(1.0, 0.8, 1.0) * ring * 1.3;
  col = max(col, vec3(0.035, 0.015, 0.06));
  // obsidian-like frame, lit by the portal
  float e = min(min(P.x, W - P.x), min(P.y, 420.0 - P.y));
  if (e < 12.0) {
    vec2 b = floor(P / 3.0);
    float hn = h12(b);
    vec2 bl = fract(P / 12.0);
    float seam = step(0.92, max(bl.x, bl.y));
    vec3 ob = vec3(0.05, 0.03, 0.09) + vec3(0.03) * hn + vec3(0.18, 0.08, 0.28) * step(0.86, hn);
    ob *= 1.0 - seam * 0.5;
    ob += vec3(0.5, 0.2, 0.8) * (1.0 - e / 12.0) * 0.25 * lit;
    col = ob;
  }
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // Layered parallax starfield of a gateway into the void; the intro flies in at warp speed.
  'endtor-sterne': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  float t = mod(u_time, 240.0);
  vec2 c = vec2(W * 0.5, 190.0);
  float zi = 1.0 - smoothstep(0.0, 3.4, u_time);
  float zoom = 1.0 + 5.0 * zi * zi;
  vec2 uv = (P - c) / 420.0;
  vec3 col = vec3(0.0, 0.015, 0.025);
  float hz = fbm4(uv * 3.0 + vec2(t * 0.02, -t * 0.015));
  col += vec3(0.0, 0.14, 0.15) * hz * hz * 1.6;
  col += vec3(0.08, 0.0, 0.12) * smoothstep(0.5, 0.8, fbm4(uv * 2.0 - 5.0 + t * 0.01));
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float ang = fi * 1.7;
    mat2 m = mat2(cos(ang), sin(ang), -sin(ang), cos(ang));
    float depth = 0.45 + fi * 0.22;
    vec2 gp = m * (P - c) / (zoom * depth) + vec2(t * (3.0 + fi * 2.5), t * (1.0 - fi * 0.3)) + fi * 37.0;
    vec2 cell = floor(gp / 6.0);
    float h = h12(cell + fi * 11.0);
    vec2 f = fract(gp / 6.0) - (h22(cell) * 0.6 + 0.2);
    float s = step(max(abs(f.x), abs(f.y)), 0.13 + 0.07 * step(0.97, h)) * step(0.9, h);
    float tw = 0.55 + 0.45 * sin(6.2832 * fract(t * 0.4 + h * 7.0));
    vec3 sc = mix(vec3(0.2, 0.95, 0.8), vec3(0.45, 1.0, 0.55), step(0.5, fract(h * 7.0)));
    sc = mix(sc, vec3(0.35, 0.6, 1.0), step(0.75, fract(h * 13.0)));
    sc = mix(sc, vec3(1.0), step(0.92, fract(h * 17.0)));
    col += sc * s * tw * (1.15 - fi * 0.09);
  }
  // warp streaks and the gateway beam during the intro
  float r = length(uv);
  float a = atan(uv.y, uv.x);
  float st = pow(vn(vec2(a * 22.0, r * 4.0 - u_time * 9.0)), 7.0);
  col += vec3(0.5, 1.0, 0.9) * st * zi * 2.5 * smoothstep(0.02, 0.2, r);
  col += vec3(0.7, 1.0, 0.95) * exp(-abs(P.x - c.x) / (5.0 + 40.0 * zi)) * zi * 0.9;
  col += vec3(0.1, 0.5, 0.45) * exp(-r * 6.0) * (0.4 + 0.6 * u_k);
  col *= 0.62 + 0.38 * u_k;
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // Purple enchantment glint streaming over the card, with a bright sweep and sparkling rim.
  verzauberung: {
    kind: 'gl',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  vec2 q = floor(P / 2.0) * 2.0;
  float t = mod(u_time, 100.0);
  vec2 d1 = vec2(0.857, 0.514); vec2 n1 = vec2(-d1.y, d1.x);
  vec2 d2 = vec2(-0.573, 0.819); vec2 n2 = vec2(-d2.y, d2.x);
  float g1 = vn(vec2(dot(q, d1) * 0.012 - t * 0.6, dot(q, n1) * 0.09));
  float g2 = vn(vec2(dot(q, d2) * 0.015 + t * 0.45, dot(q, n2) * 0.07) + 9.0);
  float gli = pow(g1, 3.0) + pow(g2, 3.0) * 0.8;
  float s = dot(v_uv, vec2(0.707, 0.707));
  float pos = u_time < 3.6 ? fract(u_time / 1.8) * 1.9 - 0.25 : mod(u_time - 3.6, 6.0) * 0.8 - 0.25;
  float band = exp(-pow((s - pos) * 7.0, 2.0));
  float e = min(min(P.x, W - P.x), min(P.y, 420.0 - P.y));
  float edge = exp(-e / 9.0);
  float rm = rim(P);
  float a = gli * (0.07 + 0.4 * (u_k - 0.18) + 0.18 * rm) + band * (0.15 + gli * 0.9) * (0.5 + 0.5 * u_k) + edge * (0.25 + 0.2 * gli);
  // pixel sparkles, mostly in the banner and along the rim
  vec2 cell = floor(P / 22.0);
  float hs = h12(cell + 4.0);
  vec2 f = P - (cell + 0.2 + h22(cell) * 0.6) * 22.0;
  float ph = fract(t * 0.35 + hs * 9.0);
  float tw = smoothstep(0.0, 0.1, ph) * (1.0 - smoothstep(0.1, 0.35, ph));
  float crs = (step(abs(f.x), 1.0) * step(abs(f.y), 5.0) + step(abs(f.y), 1.0) * step(abs(f.x), 5.0));
  float sp = min(1.0, crs) * tw * step(0.55, hs) * max(rm, u_k);
  vec3 col = mix(vec3(0.62, 0.32, 1.0), vec3(0.9, 0.75, 1.0), clamp(band + gli * 0.5, 0.0, 1.0));
  a = clamp(a, 0.0, 0.85);
  gl_FragColor = vec4(col * a + vec3(1.0, 0.9, 1.0) * sp, min(1.0, a * 0.55 + sp));
}`,
  },

  // A beacon on a block pyramid shoots its beam up; a searchlight sweeps the night sky.
  'beacon-strahl': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  float t = mod(u_time, 100.0);
  float bx = W - 44.0;
  float by = 42.0;
  // tint by card: cyan, magenta or gold beam
  vec3 tint = u_seed < 0.4 ? vec3(0.45, 0.95, 1.0) : (u_seed < 0.7 ? vec3(1.0, 0.5, 0.95) : vec3(1.0, 0.85, 0.4));
  vec3 col = mix(vec3(0.02, 0.05, 0.09), vec3(0.03, 0.02, 0.08), v_uv.y);
  vec2 sc = floor(P / 3.0);
  float hs = h12(sc);
  col += vec3(0.8, 0.85, 1.0) * step(0.996, hs) * (0.5 + 0.5 * sin(6.2832 * fract(t * 0.3 + hs * 9.0)));
  // searchlight fan
  vec2 d = P - vec2(bx, by + 20.0);
  float ang = atan(d.y, d.x);
  float phi = 1.57 + 1.15 * sin(t * 0.7);
  float fan = exp(-pow((ang - phi) * 5.0, 2.0)) * smoothstep(0.0, 60.0, length(d)) * exp(-length(d) / 380.0);
  float phi2 = 1.57 - 1.0 * sin(t * 0.53 + 1.0);
  fan += 0.6 * exp(-pow((ang - phi2) * 7.0, 2.0)) * smoothstep(0.0, 60.0, length(d)) * exp(-length(d) / 300.0);
  col += tint * fan * (0.16 + 0.25 * u_k);
  // beam
  float top = u_time * 480.0;
  float xr = (P.x - bx) / 9.0;
  float inBeam = step(by, P.y) * smoothstep(top, top - 30.0, P.y);
  float core = exp(-xr * xr * 1.4);
  float th = asin(clamp(xr / 1.6, -1.0, 1.0)) + t * 2.5;
  float stripes = 0.65 + 0.35 * sin(th * 4.0 + P.y * 0.05 - t * 7.0);
  float glow = exp(-abs(P.x - bx) / (18.0 + 40.0 * u_k));
  col += (tint * stripes * core * 1.2 + vec3(1.0) * pow(core, 6.0) * 0.6) * inBeam * (0.75 + 0.25 * u_k);
  col += tint * glow * inBeam * (0.25 + 0.35 * u_k);
  float tip = exp(-length(P - vec2(bx, top)) / 18.0) * (1.0 - smoothstep(0.6, 1.0, u_time));
  col += vec3(1.0) * tip * 2.0;
  // shock ring from the base in the intro
  float rr = length((P - vec2(bx, by)) * vec2(1.0, 2.2));
  float ring = exp(-abs(rr - u_time * 220.0) / 6.0) * (1.0 - smoothstep(0.5, 2.6, u_time));
  col += tint * ring * 1.2;
  // rising sparks along the beam
  vec2 g = vec2(P.x - bx, P.y - t * 60.0);
  vec2 cell = floor(g / 8.0);
  float hp = h12(cell + 2.0);
  vec2 f = fract(g / 8.0) - 0.5;
  col += tint * step(0.93, hp) * step(max(abs(f.x), abs(f.y)), 0.18) * exp(-abs(P.x - bx) / 14.0) * step(by, P.y) * 1.5;
  // pyramid: 5, 3, 1 blocks of 14 px
  float bs = 14.0;
  float row = floor(P.y / bs);
  float hw = row < 1.0 ? 2.5 : (row < 2.0 ? 1.5 : 0.5);
  if (row < 3.0 && abs(P.x - bx) < hw * bs) {
    vec2 lp = fract((P - vec2(bx - hw * bs, 0.0)) / bs);
    vec2 tx = floor(lp * 7.0);
    float hn = h12(tx + floor((P.x - bx) / bs) * 7.0 + row * 31.0);
    float bev = (step(lp.y, 0.14) + step(0.86, lp.x)) * -0.25 + (step(0.86, lp.y) + step(lp.x, 0.14)) * 0.25;
    vec3 bc = row < 2.0 ? vec3(0.62, 0.64, 0.68) + (row < 1.0 ? vec3(0.0) : vec3(0.15, 0.1, -0.2)) : vec3(0.3, 0.75, 0.85);
    bc *= 0.75 + 0.3 * hn + bev;
    if (row > 1.5) bc += tint * 0.6 * step(0.28, lp.x) * step(lp.x, 0.72) * step(0.28, lp.y) * step(lp.y, 0.72);
    col = bc * (0.6 + 0.4 * glow);
  }
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // A pixel stone wall full of diamond ore; a torch wanders past and the ore sparkles.
  'diamant-erz': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  float t = mod(u_time, 120.0);
  vec2 tx = floor(P / 3.0);
  vec2 blk = floor(tx / 16.0);
  vec2 lt = tx - blk * 16.0;
  float hb = h12(blk + 3.1);
  float n = h12(tx);
  float sn = vn(tx * 0.35 + hb * 10.0) * 0.6 + n * 0.4;
  vec3 col = vec3(0.34, 0.34, 0.37) * (0.55 + 0.55 * sn);
  col *= 1.0 - step(0.8, vn(tx * 0.5 + 7.0)) * 0.3;
  float bev = (step(lt.x, 0.5) + step(14.5, lt.y)) * 0.12 - (step(14.5, lt.x) + step(lt.y, 0.5)) * 0.14;
  col *= 1.0 + bev;
  // ore blobs
  float isOre = step(hb, 0.24);
  float ob = step(0.56, vn(tx * 0.55 + hb * 40.0)) * step(1.5, lt.x) * step(lt.x, 13.5) * step(1.5, lt.y) * step(lt.y, 13.5);
  float ore = isOre * ob;
  vec3 dia = mix(vec3(0.08, 0.55, 0.6), vec3(0.45, 1.0, 0.95), n);
  dia = mix(dia, vec3(0.9, 1.0, 1.0), step(0.85, n));
  col = mix(col, dia, ore);
  // torch light
  vec2 lp = vec2(W * 0.5 + sin(t * 0.37) * W * 0.4, 150.0 + sin(t * 0.23) * 110.0);
  float ld = length(P - lp);
  float flick = 0.92 + 0.08 * sin(t * 13.0) * sin(t * 7.3);
  float light = 0.32 + 0.9 * exp(-ld / 120.0) * flick;
  // intro: a light wave reveals the wall and every ore flashes as it passes
  float front = u_time * 210.0;
  float dist = length(P - vec2(0.0, 0.0));
  float rev = smoothstep(front, front - 60.0, dist);
  float wave = exp(-abs(dist - front) / 20.0) * (1.0 - smoothstep(2.6, 3.6, u_time));
  col *= light * vec3(1.05, 0.95, 0.85) * rev;
  col += dia * ore * (0.25 + 0.2 * sin(t * 2.0 + hb * 20.0)) * rev;
  col += vec3(1.0, 0.85, 0.6) * wave * 0.45 + vec3(0.6, 1.0, 1.0) * wave * isOre * 1.2;
  // cyan halo around ore blocks
  vec2 bc = (blk + 0.5) * 48.0;
  col += vec3(0.2, 0.8, 0.85) * isOre * exp(-length(P - bc) / 18.0) * 0.25 * rev;
  // sparkles
  vec2 sp = (blk * 16.0 + 3.0 + floor(h22(blk + floor(t * 0.5 + hb * 3.0)) * 10.0)) * 3.0 + 1.5;
  vec2 f = P - sp;
  float ph = fract(t * 0.5 + hb * 3.0);
  float tw = smoothstep(0.0, 0.08, ph) * (1.0 - smoothstep(0.08, 0.4, ph));
  float crs = min(1.0, step(abs(f.x), 1.5) * step(abs(f.y), 7.5) + step(abs(f.y), 1.5) * step(abs(f.x), 7.5));
  float dot0 = step(max(abs(f.x), abs(f.y)), 3.0);
  col += vec3(0.85, 1.0, 1.0) * (crs * 0.8 + dot0) * tw * isOre * rev;
  col *= 0.7 + 0.3 * u_k;
  gl_FragColor = outc(col, 1.0);
}`,
  },
  // Flight over an endless voxel landscape (2.5D DDA raymarch): grass, sand, water, snow, trees.
  'voxel-flug': {
    kind: 'gl',
    layer: 'back',
    heavy: true,
    scale: 0.5,
    frag: C + `
float hgt(vec2 c) {
  float h = floor(vn(c * 0.07) * 15.0 + vn(c * 0.21 + 5.0) * 4.0);
  return max(h, 4.0);
}
void main() {
  vec2 uv = (v_uv - vec2(0.5, 0.55)) * vec2(u_res.x / u_res.y, 1.0) * 1.6;
  HP float t = mod(u_time, 900.0);
  float ii = smoothstep(0.0, 3.4, u_time);
  float sway = sin(t * 0.21) * 0.25;
  HP vec3 ro = vec3(sin(t * 0.13) * 6.0, mix(60.0, 27.0, ii) + sin(t * 0.3) * 2.0, t * 8.0 - (1.0 - ii) * 40.0);
  vec3 rd = normalize(vec3(uv.x + sway * uv.y, uv.y - mix(1.1, 0.12, ii), 1.0));
  rd.x += 0.0001;
  vec3 sky = mix(vec3(0.55, 0.75, 1.0), vec3(0.18, 0.32, 0.75), clamp(rd.y * 2.0 + 0.3, 0.0, 1.0));
  vec3 sunD = normalize(vec3(-0.5, 0.45, 0.75));
  sky += vec3(1.0, 0.85, 0.55) * pow(max(dot(rd, sunD), 0.0), 40.0) * 1.5;
  HP vec2 cell = floor(ro.xz);
  vec2 st = sign(rd.xz);
  vec2 dl = abs(1.0 / rd.xz);
  HP vec2 tm = (st * (cell - ro.xz) + st * 0.5 + 0.5) * dl;
  float tc = 0.0;
  float axis = 2.0;
  float hit = 0.0;
  float th = 0.0;
  float hh = 0.0;
  HP vec2 hc = cell;
  for (int i = 0; i < 72; i++) {
    float h = hgt(cell);
    float tree = step(0.975, h12(cell)) * step(7.0, h) * step(h, 11.0);
    h += tree * 3.0;
    float tn = min(tm.x, tm.y);
    float ye = ro.y + rd.y * tc;
    float yx = ro.y + rd.y * tn;
    if (ye < h) { hit = 1.0; th = tc; hh = h; hc = cell; break; }
    if (yx < h) { hit = 1.0; th = (h - ro.y) / rd.y; axis = 2.0; hh = h; hc = cell; break; }
    if (tm.x < tm.y) { tc = tm.x; tm.x += dl.x; cell.x += st.x; axis = 0.0; }
    else { tc = tm.y; tm.y += dl.y; cell.y += st.y; axis = 1.0; }
  }
  vec3 col = sky;
  if (hit > 0.5) {
    HP vec3 p = ro + rd * th;
    float base = hgt(hc);
    float isTree = step(base + 0.5, hh);
    vec2 tuv = axis > 1.5 ? p.xz : (axis < 0.5 ? p.zy : p.xy);
    float tex = h12(floor(tuv * 8.0) + hc * 3.0);
    float dep = hh - p.y;
    vec3 c;
    if (isTree > 0.5) {
      c = dep < 1.0 || axis > 1.5 ? vec3(0.16, 0.45, 0.14) : vec3(0.36, 0.25, 0.13);
    } else if (hh < 4.5) {
      c = vec3(0.12, 0.35, 0.72) + 0.15 * sin(p.x * 1.3 + p.z * 0.7 + t * 2.0);
    } else if (hh < 5.5) {
      c = vec3(0.86, 0.8, 0.55);
    } else if (hh > 13.5) {
      c = axis > 1.5 || dep < 0.25 ? vec3(0.95, 0.97, 1.0) : vec3(0.5, 0.5, 0.54);
    } else {
      c = axis > 1.5 ? vec3(0.32, 0.66, 0.22) : (dep < 0.2 ? vec3(0.3, 0.6, 0.2) : (dep < 3.0 ? vec3(0.5, 0.35, 0.22) : vec3(0.46, 0.46, 0.5)));
    }
    c *= 0.82 + 0.3 * tex;
    vec3 nrm = axis > 1.5 ? vec3(0.0, 1.0, 0.0) : (axis < 0.5 ? vec3(-st.x, 0.0, 0.0) : vec3(0.0, 0.0, -st.y));
    float dif = max(dot(nrm, sunD), 0.0);
    c *= 0.45 + 0.75 * dif;
    float fog = 1.0 - exp(-th * 0.03);
    col = mix(c, sky, fog * fog);
  }
  // blocky clouds
  if (rd.y > 0.02) {
    HP vec2 cp = ro.xz + rd.xz * ((44.0 - ro.y) / rd.y);
    float cl = step(0.62, vn(floor(cp / 4.0) * 0.35));
    col = mix(col, vec3(1.0), cl * 0.75 * smoothstep(0.02, 0.15, rd.y));
  }
  col *= 0.6 + 0.4 * u_k;
  col = mix(col, col * vec3(0.55, 0.5, 0.75), smoothstep(0.2, 0.75, v_uv.y) * (1.0 - u_k) * 0.6);
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // A hellish cave: lava falls pour down the walls into a seething pool, ash snows, embers rise.
  'nether-asche': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
// a lava fall at x, half width w, whose front has reached y = top (falling down in the intro)
float fall(vec2 P, float x, float w, float top) {
  float d = abs(P.x - x) - w;
  return (1.0 - smoothstep(-2.0, 2.0, d)) * step(top, P.y);
}
void main() {
  vec2 P = cssP();
  float W = cardW();
  float t = mod(u_time, 100.0);
  // heat shimmer
  P.x += sin(P.y * 0.08 + t * 3.0) * 1.2 * smoothstep(120.0, 0.0, P.y);
  vec2 tx = floor(P / 3.0);
  vec2 blk = floor(tx / 16.0);
  float n = h12(tx);
  float rk = vn(tx * 0.3 + h12(blk) * 9.0);
  vec3 col = mix(vec3(0.16, 0.03, 0.04), vec3(0.38, 0.08, 0.07), rk * 0.7 + n * 0.3);
  col *= 0.75 + 0.35 * step(0.82, n);
  float top = 470.0 - u_time * 320.0;
  float x1 = 13.0; float x2 = W - 15.0;
  float done = 1000.0 * step(3.6, u_time);
  float f1 = fall(P, x1, 9.0, top - done);
  float f2 = fall(P, x2, 11.0, top + 90.0 - done);
  float lf = max(f1, f2);
  // pool level rises in the intro
  float lvl = 18.0 + 22.0 * smoothstep(0.6, 3.2, u_time) + 3.0 * sin(t * 0.9 + P.x * 0.05);
  float pool = step(P.y, lvl);
  // glow on the rock from falls and pool
  float gl1 = exp(-abs(P.x - x1) / 40.0) + exp(-abs(P.x - x2) / 46.0);
  float glow = gl1 * 0.5 + exp(-(P.y - lvl) / 60.0) * 0.9;
  col += vec3(0.9, 0.28, 0.04) * glow * (0.35 + 0.25 * u_k);
  // flowing lava texture
  vec2 lp = vec2(tx.x * 0.4, (tx.y + t * 22.0) * 0.12);
  float lv = vn(lp) * 0.6 + vn(lp * 2.3 + 3.0) * 0.4;
  vec3 lava = mix(vec3(0.85, 0.18, 0.02), vec3(1.0, 0.62, 0.08), smoothstep(0.35, 0.7, lv));
  lava = mix(lava, vec3(1.0, 0.92, 0.5), smoothstep(0.72, 0.85, lv));
  col = mix(col, lava, lf);
  float pv = vn(vec2(tx.x * 0.25 + t * 0.6, tx.y * 0.5 - t * 0.3)) * 0.6 + vn(tx * 0.6 - t * 0.5) * 0.4;
  vec3 pl = mix(vec3(0.7, 0.12, 0.02), vec3(1.0, 0.7, 0.12), smoothstep(0.3, 0.75, pv));
  pl += vec3(1.0, 0.8, 0.3) * exp(-(lvl - P.y) / 3.0) * 0.6;
  col = mix(col, pl, pool);
  // splash glow where falls hit the pool
  col += vec3(1.0, 0.6, 0.15) * (exp(-length(P - vec2(x1, lvl)) / 14.0) + exp(-length(P - vec2(x2, lvl)) / 16.0)) * 0.6;
  // ash snow
  vec2 ag = P + vec2(sin(P.y * 0.03 + t * 0.7) * 10.0, t * 18.0);
  vec2 ac = floor(ag / 11.0);
  float ha = h12(ac);
  vec2 af = fract(ag / 11.0) - h22(ac) * 0.6 - 0.2;
  float ash = step(0.8, ha) * step(max(abs(af.x), abs(af.y)), 0.09);
  col = mix(col, vec3(0.62, 0.58, 0.58), ash * 0.85);
  // embers rising
  vec2 eg = P + vec2(sin(P.y * 0.05 + t) * 5.0, -t * 46.0);
  vec2 ec = floor(eg / 13.0);
  float he = h12(ec + 7.0);
  vec2 ef = fract(eg / 13.0) - h22(ec + 3.0) * 0.6 - 0.2;
  float emb = step(0.9, he) * step(max(abs(ef.x), abs(ef.y)), 0.08) * smoothstep(330.0, 60.0, P.y);
  col += vec3(1.0, 0.55, 0.1) * emb * 1.4;
  // intro flash
  col += vec3(1.0, 0.4, 0.1) * exp(-u_time * 2.0) * 0.6;
  col *= 0.68 + 0.32 * u_k;
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // Deep water with caustics and light shafts; a sunken temple's lanterns pulse awake.
  'ozean-monument': {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  float t = mod(u_time, 200.0);
  vec3 col = mix(vec3(0.0, 0.05, 0.1), vec3(0.02, 0.25, 0.35), v_uv.y);
  // caustics
  vec2 p = P * 0.018;
  vec2 i = p;
  float c = 1.0;
  for (int n = 0; n < 4; n++) {
    float tt = t * 0.35 * (1.0 - 3.5 / float(n + 1));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / 0.006), p.y / (cos(i.y + tt) / 0.006)));
  }
  c /= 4.0;
  c = 1.17 - pow(c, 1.4);
  float cau = clamp(pow(abs(c), 8.0), 0.0, 1.0);
  col += vec3(0.2, 0.75, 0.8) * clamp(cau, 0.0, 1.0) * 0.35 * v_uv.y;
  // light shafts from the surface
  vec2 sd = P - vec2(W * 0.4, 560.0);
  float ang = atan(sd.x, -sd.y);
  float rays = vn(vec2(ang * 14.0, t * 0.25)) * vn(vec2(ang * 31.0 + 4.0, -t * 0.2));
  col += vec3(0.35, 0.85, 0.85) * rays * smoothstep(0.0, 420.0, P.y) * (0.35 + 0.4 * u_k);
  // temple: stepped silhouette of bricks
  float cx = W * 0.5;
  float dx = abs(P.x - cx);
  float tier = P.y < 46.0 ? 140.0 : (P.y < 86.0 ? 104.0 : (P.y < 122.0 ? 68.0 : (P.y < 150.0 ? 30.0 : 0.0)));
  float spire = step(dx, 6.0) * step(P.y, 180.0);
  if (dx < tier || spire > 0.5) {
    vec2 bp = P + vec2(step(1.0, mod(floor(P.y / 8.0), 2.0)) * 8.0, 0.0);
    vec2 br = fract(bp / vec2(16.0, 8.0));
    vec2 tx = floor(P / 2.0);
    float hn = h12(tx);
    float hb = h12(floor(bp / vec2(16.0, 8.0)));
    vec3 bc = mix(vec3(0.15, 0.42, 0.4), vec3(0.28, 0.6, 0.55), hb * 0.7 + hn * 0.3);
    bc = mix(bc, vec3(0.1, 0.3, 0.38), step(0.75, vn(tx * 0.3 + t * 0.05)));
    bc *= 1.0 - 0.45 * step(0.88, max(br.x, br.y));
    col = bc * (0.55 + 0.45 * smoothstep(0.0, 200.0, P.y)) + vec3(0.2, 0.7, 0.7) * cau * 0.12;
  }
  // lanterns: glowing blocks on the tiers, waking up from the bottom in the intro
  for (int k = 0; k < 7; k++) {
    float fk = float(k);
    vec2 lp = k == 0 ? vec2(cx, 165.0) : (k < 3 ? vec2(cx + (fk - 1.5) * 90.0, 104.0) : (k < 5 ? vec2(cx + (fk - 3.5) * 150.0, 64.0) : vec2(cx + (fk - 5.5) * 220.0, 24.0)));
    float wake = smoothstep(2.8 - lp.y * 0.012, 3.1 - lp.y * 0.012, u_time) + step(3.6, u_time);
    float pulse = 0.65 + 0.35 * sin(t * 1.6 + fk * 1.3);
    vec2 d = abs(P - lp);
    float blk = step(max(d.x, d.y), 7.0);
    float inner = step(mod(floor((P.x - lp.x + 7.0) / 3.5) + floor((P.y - lp.y + 7.0) / 3.5), 2.0), 0.5);
    col = mix(col, mix(vec3(0.75, 0.95, 0.92), vec3(1.0), inner), blk * min(wake, 1.0));
    col += vec3(0.45, 0.95, 0.9) * exp(-length(P - lp) / (26.0 + 30.0 * u_k)) * pulse * min(wake, 1.0) * 0.8;
  }
  float pring = exp(-abs(length(P - vec2(cx, 100.0)) - u_time * 160.0) / 10.0) * (1.0 - smoothstep(1.5, 3.4, u_time));
  col += vec3(0.5, 1.0, 0.95) * pring * 0.8;
  // bubbles
  vec2 bg = P + vec2(sin(P.y * 0.04 + t) * 4.0, -t * 35.0);
  vec2 bcell = floor(bg / 24.0);
  float hb = h12(bcell + 5.0);
  vec2 bf = (fract(bg / 24.0) - 0.5 - (h22(bcell) - 0.5) * 0.5) * 24.0;
  float rb = 1.5 + hb * 3.0;
  float ring = smoothstep(1.0, 0.0, abs(length(bf) - rb)) * step(0.86, hb);
  col += vec3(0.6, 0.95, 1.0) * ring * 0.55;
  col *= 0.72 + 0.28 * u_k;
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // Retro synthwave: a striped sun rising behind neon mountains over an endless scrolling grid.
  synthwave: {
    kind: 'gl',
    layer: 'back',
    scale: 0.6,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  float t = mod(u_time, 100.0);
  float ii = smoothstep(0.0, 3.2, u_time);
  float hz = 150.0;
  vec3 col = mix(vec3(0.32, 0.05, 0.35), vec3(0.03, 0.01, 0.1), smoothstep(hz, 420.0, P.y));
  vec2 sc = floor(P / 2.0);
  float hs = h12(sc);
  col += vec3(1.0, 0.85, 1.0) * step(0.994, hs) * smoothstep(hz + 60.0, 420.0, P.y) * (0.6 + 0.4 * sin(6.2832 * fract(t * 0.25 + hs * 5.0)));
  if (P.y > hz) {
    // sun
    vec2 sp = vec2(W * 0.5, mix(hz - 80.0, hz + 52.0, ii));
    float r = length(P - sp);
    float R = 72.0;
    vec3 sunc = mix(vec3(1.0, 0.15, 0.55), vec3(1.0, 0.86, 0.3), clamp((P.y - sp.y + R) / (2.0 * R), 0.0, 1.0));
    float yy = (sp.y - P.y) / R;
    float gap = step(0.0, yy) * step(fract(yy * 5.0 + t * 0.35), (yy + 0.1) * 0.55);
    float sun = step(r, R) * (1.0 - gap);
    col = mix(col, sunc, sun);
    col += vec3(1.0, 0.25, 0.55) * exp(-max(r - R, 0.0) / 30.0) * 0.45 * (1.0 - sun);
    // mountains
    float m = hz + 34.0 * vn(vec2(P.x * 0.025, 1.0)) + 26.0 * vn(vec2(P.x * 0.07, 7.0)) * smoothstep(0.0, 0.45, abs(v_uv.x - 0.5));
    float mm = step(P.y, m);
    vec3 mc = vec3(0.07, 0.02, 0.14) + vec3(0.6, 0.1, 0.8) * smoothstep(m - 30.0, m, P.y) * 0.3;
    col = mix(col, mc, mm);
    col += vec3(0.4, 0.9, 1.0) * exp(-abs(P.y - m) / 1.5) * 0.9;
  } else {
    // grid floor
    float dy = hz - P.y;
    float z = 260.0 / (dy + 2.0);
    float gx = (P.x - W * 0.5) * z / 26.0;
    float gz = z * 0.9 + t * 2.4;
    float reveal = step(dy, ii * 170.0);
    // about 1.5 px wide lines in grid units, faded out where they get thinner than a pixel
    float wx = min(1.5 * z / 26.0, 0.5);
    float wz = min(1.5 * 0.9 * z * z / 260.0, 0.5);
    float lx = 1.0 - smoothstep(0.0, wx, 0.5 - abs(fract(gx) - 0.5));
    float lz = 1.0 - smoothstep(0.0, wz, 0.5 - abs(fract(gz) - 0.5));
    float ln = max(lx * (1.0 - smoothstep(0.2, 0.45, wx)), lz * (1.0 - smoothstep(0.2, 0.45, wz)));
    ln = max(ln, 0.35 * smoothstep(0.2, 0.5, wz));
    col = mix(vec3(0.08, 0.0, 0.14), vec3(0.03, 0.0, 0.06), smoothstep(0.0, 150.0, dy));
    col += vec3(1.0, 0.2, 0.8) * ln * exp(-z * 0.04) * reveal * 1.3;
    col += vec3(1.0, 0.3, 0.7) * exp(-dy / 12.0) * 0.7;
    // sun reflection on the floor
    col += vec3(1.0, 0.5, 0.4) * exp(-abs(P.x - W * 0.5) / 30.0) * exp(-dy / 40.0) * 0.35 * ii;
  }
  col *= 0.62 + 0.38 * u_k;
  gl_FragColor = outc(col, 1.0);
}`,
  },

  // Cyberpunk city at night: parallax towers, flickering neon signs, rain and a wet street.
  neonregen: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
vec3 city(vec2 P, float t, float on) {
  vec3 col = vec3(0.0);
  float hit = 0.0;
  for (int l = 0; l < 3; l++) {
    if (hit > 0.5) break;
    float fl = float(2 - l);
    float bw = 26.0 + fl * 12.0;
    float x = P.x + t * (3.0 + fl * 6.0) + fl * 400.0;
    float bi = floor(x / bw);
    float hb = h12(vec2(bi, fl * 7.0));
    float h = 40.0 + fl * 30.0 + hb * (60.0 + fl * 45.0);
    float lx = x - bi * bw;
    float inset = 3.0 + hb * 4.0;
    if (P.y < h && lx > inset * 0.5 && lx < bw - inset * 0.5) {
      hit = 1.0;
      float shade = 0.02 + fl * 0.03;
      col = vec3(shade * 0.9, shade * 0.6, shade * 1.4);
      // rim light on the roof edge
      col += vec3(0.7, 0.3, 0.9) * exp(-(h - P.y) / 2.0) * (0.25 + fl * 0.1);
      vec2 wc = floor(vec2(lx, P.y) / vec2(6.0, 9.0));
      vec2 wf = fract(vec2(lx, P.y) / vec2(6.0, 9.0));
      float hw = h12(wc + bi * 13.0 + fl * 5.0);
      float win = step(0.25, wf.x) * step(wf.x, 0.75) * step(0.3, wf.y) * step(wf.y, 0.7) * step(0.7, hw) * step(hw, 0.7 + 0.3 * on);
      vec3 wcol = hw > 0.85 ? vec3(0.4, 0.9, 1.0) : vec3(1.0, 0.75, 0.45);
      col += wcol * win * (0.75 - fl * 0.22) * (0.85 + 0.15 * sin(t * 3.0 + hw * 50.0));
      // neon sign
      float sx = bw * 0.5 + (hb - 0.5) * 8.0;
      float sy = h * (0.45 + hb * 0.35);
      float sg = step(abs(lx - sx), 2.5) * step(abs(P.y - sy), 18.0) * step(0.35, hb);
      float fk = step(0.15, fract(sin(floor(t * 8.0) + hb * 91.0) * 43.7));
      vec3 nc = hb > 0.7 ? vec3(1.0, 0.2, 0.7) : vec3(0.2, 0.9, 1.0);
      col += nc * sg * fk * 1.4;
      col += nc * exp(-length(vec2(lx - sx, max(abs(P.y - sy) - 18.0, 0.0))) / 10.0) * 0.5 * fk * step(0.35, hb);
      // rooftop light
      col += vec3(1.0, 0.1, 0.1) * step(length(vec2(lx - bw * 0.5, P.y - h + 3.0)), 1.6) * step(0.5, fract(t * 0.7 + hb));
    }
  }
  return col;
}
void main() {
  vec2 P = cssP();
  float W = cardW();
  float t = mod(u_time, 200.0);
  float street = 46.0;
  vec3 sky = mix(vec3(0.55, 0.12, 0.45), vec3(0.03, 0.02, 0.1), smoothstep(90.0, 380.0, P.y));
  sky += vec3(0.1, 0.3, 0.5) * smoothstep(0.55, 0.9, fbm4(P * vec2(0.008, 0.02) + vec2(t * 0.03, 0.0))) * 0.5;
  float on = clamp(u_time / 3.0, 0.0, 1.0);
  vec3 col;
  if (P.y > street) {
    vec3 c = city(P - vec2(0.0, street), t, on);
    col = length(c) > 0.0 ? c : sky;
    col += vec3(0.5, 0.1, 0.5) * exp(-(P.y - street) / 70.0) * 0.4;
  } else {
    // wet street reflects the city with ripples
    float dy = street - P.y;
    vec2 rp = vec2(P.x + sin(P.y * 0.9 + t * 4.0) * 2.0 * (0.4 + dy * 0.03), street + dy * 1.6);
    vec3 c = city(rp - vec2(0.0, street), t, on);
    col = mix(vec3(0.02, 0.02, 0.05), c * 0.55 + sky * 0.2, 0.9);
    col += vec3(0.04) * step(0.97, h12(floor(P / 2.0)));
  }
  // rain
  for (int r = 0; r < 2; r++) {
    float fr = float(r);
    vec2 g = vec2(P.x + P.y * 0.18 + fr * 7.0, P.y + t * (420.0 + fr * 160.0));
    vec2 cell = floor(g / vec2(5.0 + fr * 2.0, 34.0));
    float hr = h12(cell + fr * 31.0);
    vec2 f = fract(g / vec2(5.0 + fr * 2.0, 34.0));
    float drop = step(0.84, hr) * step(abs(f.x - 0.5), 0.1) * smoothstep(0.0, 0.6, f.y) * step(f.y, 0.62 + 0.3 * hr);
    col += vec3(0.55, 0.7, 0.95) * drop * (0.25 + fr * 0.15);
  }
  // splashes on the street
  vec2 sc = floor(vec2(P.x / 9.0, t * 6.0));
  float hs = h12(sc);
  float sp = step(0.8, hs) * exp(-length(vec2(fract(P.x / 9.0) - 0.5, (P.y - hs * 40.0) / 9.0)) * 8.0);
  col += vec3(0.6, 0.75, 1.0) * sp * 0.6 * step(P.y, street);
  // lightning in the intro
  float flash = step(0.0, sin(u_time * 23.0)) * exp(-pow((u_time - 0.5) * 4.0, 2.0)) + exp(-pow((u_time - 1.3) * 7.0, 2.0)) * 0.7;
  col += vec3(0.7, 0.75, 1.0) * flash * 0.6;
  col *= 0.7 + 0.3 * u_k;
  gl_FragColor = outc(col, 1.0);
}`,
  },
  // An old CRT: power-on line, static, scanlines, phosphor mask and chromatic glitch tears.
  'crt-glitch': {
    kind: 'gl',
    scale: 0.75,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  HP float t = mod(u_time, 300.0);
  vec2 c = v_uv - 0.5;
  // power-on: everything dark, a bright line opens up from the middle
  float on = smoothstep(0.15, 0.75, u_time);
  float open = abs(c.y) - on * 0.55;
  float lineA = exp(-abs(c.y) * 160.0 / (0.2 + on * 3.0)) * (1.0 - smoothstep(0.6, 1.1, u_time));
  float black = smoothstep(-0.01, 0.01, open) * (1.0 - smoothstep(0.7, 1.0, u_time));
  // static noise burst, fading out over the intro
  float fr = floor(t * 30.0);
  float stat = h12(floor(P / 2.0) + fr * 7.13);
  float statA = (1.0 - smoothstep(0.5, 2.2, u_time)) * 0.55;
  // scanlines, rolling bar and phosphor mask
  float scan = step(1.8, mod(P.y, 3.0));
  float roll = exp(-pow((fract(v_uv.y * 0.6 + t * 0.12) - 0.5) * 9.0, 2.0));
  float m = mod(floor(P.x), 3.0);
  vec3 mask = m < 1.0 ? vec3(1.0, 0.0, 0.0) : (m < 2.0 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0));
  // curved screen edges
  vec2 q = abs(c) * vec2(W / 420.0, 1.0) * 2.0;
  float vig = smoothstep(0.55, 1.05, length(pow(q, vec2(4.0))) * 0.9 + max(q.x, q.y) * 0.1);
  // glitch tears: horizontal bands that jump sideways in red and cyan
  float gt = floor(t * 14.0);
  float burst = step(0.72, h12(vec2(floor(t * 2.5), 3.0))) + step(u_time, 3.6) * 0.6;
  float band = step(1.0 - 0.18 * min(burst, 1.0), h12(vec2(floor(P.y / (6.0 + 18.0 * h12(vec2(gt, 1.0)))), gt)));
  float off = (h12(vec2(gt, floor(P.y / 9.0))) - 0.5) * 30.0;
  float seg = step(0.5, h12(vec2(floor((P.x + off) / 40.0), gt + floor(P.y / 9.0))));
  float tear = band * seg * min(burst, 1.0) * max(rim(P), step(u_time, 3.6) * 0.8 + 0.25);
  vec3 col = vec3(0.0);
  float a = 0.0;
  a += scan * (0.1 + 0.1 * u_k);
  col += mask * 0.06; a += 0.03;
  col += vec3(0.7, 1.0, 0.8) * roll * 0.06; a += roll * 0.03;
  a = mix(a, 1.0, vig * 0.85);
  col += vec3(stat) * statA; a += stat * statA;
  float sh = (h12(vec2(gt, 9.0)) - 0.5) * 8.0;
  vec3 tc = h12(vec2(floor((P.x + sh) / 3.0), gt)) > 0.5 ? vec3(1.0, 0.1, 0.35) : vec3(0.1, 0.95, 1.0);
  col += tc * tear * 0.55; a += tear * 0.35;
  col = mix(col, vec3(0.0), black); a = mix(a, 1.0, black);
  col += vec3(0.85, 0.95, 1.0) * lineA; a += lineA;
  a = clamp(a, 0.0, 1.0);
  gl_FragColor = vec4(min(col, vec3(a)), a);
}`,
  },

  // Holographic foil: iridescent rainbow that shifts like a tilted trading card, with glitter.
  holofolie: {
    kind: 'gl',
    scale: 0.6,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  float t = mod(u_time, 120.0);
  float tilt = sin(t * 0.45) * 0.6 + sin(t * 0.21) * 0.4;
  float n = fbm4(P * 0.012 + vec2(t * 0.05, 0.0));
  float hue = dot(P, vec2(0.0028, 0.0018)) + tilt * 0.5 + n * 0.45;
  vec3 rb = 0.5 + 0.5 * cos(6.2832 * (hue + vec3(0.0, 0.33, 0.67)));
  rb = mix(rb, vec3(1.0), 0.25);
  // diffraction rays from a moving light point
  vec2 lp = vec2(W * (0.5 + tilt * 0.6), 330.0 - tilt * 60.0);
  vec2 d = P - lp;
  float ang = atan(d.y, d.x);
  float rays = pow(0.5 + 0.5 * sin(ang * 18.0 + length(d) * 0.02), 6.0) * exp(-length(d) / 160.0);
  // embossed foil pattern: tiny diamonds that catch the light
  vec2 g = fract(P / 14.0) - 0.5;
  float dia = step(abs(g.x) + abs(g.y), 0.22) * (0.5 + 0.5 * sin(hue * 9.0));
  // glitter
  vec2 cell = floor(P / 3.0);
  float hg = h12(cell);
  float tw = pow(0.5 + 0.5 * sin(6.2832 * fract(t * 0.3 + hg * 13.0) + tilt * 6.0), 10.0);
  float glit = step(0.9, hg) * tw * max(rim(P), 0.12 + 0.88 * u_k);
  float sweepPos = u_time < 3.6 ? u_time / 3.0 * 1.8 - 0.4 : 0.5 + tilt * 0.9;
  float sweep = exp(-pow((dot(v_uv, vec2(0.6, 0.8)) - sweepPos) * (u_time < 3.6 ? 5.0 : 3.0), 2.0));
  float rm = rim(P);
  float a = 0.1 + 0.25 * sweep * (0.5 + 0.5 * u_k) + 0.25 * rm + rays * 0.4 + dia * 0.1 * (0.4 + sweep);
  a = a * (0.75 + 0.25 * u_k + 0.4 * rm);
  vec3 col = rb * a + vec3(1.0) * glit * (0.6 + 0.4 * max(rm, sweep));
  float al = clamp(a * 0.6 + glit * 0.6, 0.0, 1.0);
  gl_FragColor = vec4(min(col, vec3(1.0)), al);
}`,
  },

  // A blocky campfire behind the card: pixel flames, logs, glow, sparks and drifting smoke.
  lagerfeuer: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  vec2 P = cssP();
  float W = cardW();
  float t = mod(u_time, 120.0);
  vec2 q = floor(P / 4.0) * 4.0 + 2.0;
  float cx = W * 0.5;
  float flare = 1.0 + 1.1 * (1.0 - smoothstep(0.4, 3.4, u_time)) * smoothstep(0.0, 0.4, u_time);
  float H = 130.0 * flare;
  float base = 26.0;
  float y = (q.y - base) / H;
  float x = (q.x - cx) / (42.0 * (0.7 + 0.3 * flare));
  float n = fbm4(vec2(q.x * 0.045, q.y * 0.03 - t * 2.2)) * 0.7 + vn(vec2(q.x * 0.1, q.y * 0.07 - t * 4.0)) * 0.3;
  float shape = 1.0 - abs(x + sin(y * 4.0 - t * 3.0) * 0.12 * y) / max(0.05, 1.0 - y * 0.85);
  float f = max(shape, -1.0) * max(1.15 - y, 0.0) + n * 0.8 - 0.75;
  f *= step(0.0, y + 0.05) * step(y, 1.1);
  // quantised retro palette
  float lv = floor(clamp(f, 0.0, 1.0) * 5.0) / 5.0;
  vec3 fire = lv < 0.19 ? vec3(0.0) : (lv < 0.39 ? vec3(0.6, 0.08, 0.02) : (lv < 0.59 ? vec3(0.95, 0.35, 0.03) : (lv < 0.79 ? vec3(1.0, 0.68, 0.1) : vec3(1.0, 0.95, 0.6))));
  float fa = step(0.19, lv);
  // glow on the ground and the card
  float gd = length((P - vec2(cx, base + 30.0)) * vec2(1.0, 1.3));
  float flick = 0.85 + 0.15 * sin(t * 11.0) * sin(t * 6.7 + 1.0);
  float glow = exp(-gd / (110.0 * flare)) * flick;
  vec3 col = vec3(1.0, 0.5, 0.15);
  float a = glow * 0.55;
  // ground
  if (P.y < base) {
    vec2 tx = floor(P / 4.0);
    float hn = h12(tx);
    vec3 gc = P.y > base - 4.0 ? vec3(0.2, 0.42, 0.15) : vec3(0.3, 0.2, 0.12);
    gc *= 0.7 + 0.4 * hn;
    col = gc * (0.25 + 0.9 * glow);
    a = 1.0;
  }
  // crossed logs
  vec2 lp = P - vec2(cx, base + 6.0);
  float l1 = step(abs(lp.y - lp.x * 0.35), 5.0) * step(abs(lp.x), 40.0);
  float l2 = step(abs(lp.y + lp.x * 0.35), 5.0) * step(abs(lp.x), 40.0);
  float logs = max(l1, l2);
  vec3 lc = mix(vec3(0.32, 0.2, 0.1), vec3(0.45, 0.3, 0.16), step(0.5, h12(floor(P / 4.0))));
  lc += vec3(1.0, 0.4, 0.05) * step(0.75, vn(floor(P / 4.0) * 0.6 + t * 0.8)) * 0.6;
  col = mix(col, lc, logs);
  a = max(a, logs);
  col = mix(col, fire, fa);
  a = max(a, fa);
  // sparks
  vec2 sg = P + vec2(sin(P.y * 0.06 + t * 2.0) * 8.0, -t * 70.0);
  vec2 cell = floor(sg / 10.0);
  float hs = h12(cell);
  vec2 sf = fract(sg / 10.0) - 0.5;
  float spark = step(0.94, hs) * step(max(abs(sf.x), abs(sf.y)), 0.13) * exp(-abs(P.x - cx) / 40.0) * smoothstep(320.0 * flare, base + 40.0, P.y) * step(base + 20.0, P.y);
  col += vec3(1.0, 0.7, 0.2) * spark;
  a = max(a, spark);
  // smoke puffs
  vec2 sm = vec2((P.x - cx) * 0.02 - sin(P.y * 0.01 + t * 0.4) * 0.6, P.y * 0.012 - t * 0.35);
  float smoke = smoothstep(0.55, 0.8, fbm4(floor(sm * 14.0) / 14.0)) * smoothstep(base + H * 0.6, base + H * 1.3, P.y) * smoothstep(330.0, 190.0, P.y) * exp(-abs(P.x - cx - (P.y - 100.0) * 0.15) / 50.0);
  col = mix(col, vec3(0.35, 0.33, 0.35), smoke * 0.35 * (1.0 - fa));
  a = max(a, smoke * 0.35 * (1.0 - fa));
  a *= 0.7 + 0.3 * u_k + 0.3 * step(P.y, base + 120.0);
  a = clamp(a, 0.0, 1.0);
  gl_FragColor = vec4(min(col * (0.75 + 0.25 * u_k), vec3(1.0)) * a, a);
}`,
  },

  // Minecart ride through a torch-lit mine tunnel: rails, sleepers, ore glints, rushing intro.
  lorenfahrt: {
    kind: 'gl',
    layer: 'back',
    scale: 0.5,
    frag: C + `
void main() {
  HP float t = mod(u_time, 400.0);
  float ii = smoothstep(0.0, 3.4, u_time);
  // distance travelled: fast in the intro, then a steady ride
  HP float zt = u_time < 3.6 ? u_time * 9.0 - u_time * u_time * 0.9 : 20.7 + (t - 3.6) * 3.0;
  zt = mod(zt, 1000.0);
  vec2 ctr = vec2(0.5 + sin(t * 0.37) * 0.05, 0.4 + sin(t * 0.53) * 0.025 + sin(t * 9.0) * 0.002);
  vec2 p = (v_uv - ctr) * vec2(u_res.x / u_res.y, 1.0);
  float side = step(abs(p.y) * 1.15, abs(p.x));
  float r = side > 0.5 ? abs(p.x) : abs(p.y) * 1.15;
  float depth = 0.36 / max(r, 0.004);
  float lat = side > 0.5 ? p.y / abs(p.x) : p.x / (abs(p.y) * 1.15);
  HP float z = depth + zt;
  vec2 tuv = vec2(lat * 2.0, z);
  vec2 tx = floor(tuv * 8.0);
  float hn = h12(tx);
  vec3 col;
  float isFloor = (1.0 - side) * step(p.y, 0.0);
  if (isFloor > 0.5) {
    // gravel, sleepers and two rails
    col = vec3(0.32, 0.29, 0.27) * (0.6 + 0.5 * hn);
    float sl = step(fract(z * 1.4), 0.32) * step(abs(lat), 0.62);
    col = mix(col, vec3(0.42, 0.28, 0.14) * (0.8 + 0.3 * hn), sl);
    float rl = step(abs(abs(lat) - 0.42), 0.05);
    col = mix(col, vec3(0.62, 0.6, 0.58) * (0.85 + 0.2 * step(0.5, hn)), rl);
  } else {
    col = vec3(0.4, 0.4, 0.43) * (0.55 + 0.55 * hn) * (0.85 + 0.3 * vn(tx * 0.25));
    // ores in the walls
    vec2 ob = floor(tuv * vec2(1.0, 1.0));
    float ho = h12(ob + 9.0);
    float blob = step(0.55, vn(tx * 0.7 + ho * 30.0));
    vec3 oc = ho < 0.05 ? vec3(0.4, 1.0, 0.95) : (ho < 0.1 ? vec3(1.0, 0.85, 0.3) : vec3(1.0, 0.2, 0.15));
    float ore = step(ho, 0.14) * blob;
    col = mix(col, oc, ore);
    // wooden support frame every 4 units
    float fz = fract(z / 4.0);
    float beam = step(fz, 0.06);
    col = mix(col, vec3(0.45, 0.3, 0.15) * (0.8 + 0.3 * hn), beam);
  }
  // torches on both walls every 4 units, half a unit after the frame
  HP float tz = floor((z - 0.5) / 4.0) * 4.0 + 0.5;
  float dz = z - tz;
  float near = min(abs(dz), abs(dz - 4.0));
  float torch = side * step(abs(lat + 0.15), 0.16) * step(near, 0.08);
  float lamp = exp(-near * 1.4) * (0.6 + 0.4 * side);
  float flick = 0.9 + 0.1 * sin(t * 17.0 + tz);
  vec3 light = vec3(1.0, 0.72, 0.42) * (0.26 + 1.3 * lamp * flick);
  col *= light;
  col = mix(col, vec3(1.0, 0.85, 0.4), torch);
  col += vec3(1.0, 0.6, 0.2) * torch * 0.5;
  // darkness in the distance, with the light of the next cave far ahead
  float fog = exp(-depth * 0.16);
  col *= fog;
  col += vec3(1.0, 0.55, 0.2) * exp(-r * 30.0) * 0.35;
  // speed streaks in the intro
  float speed = 1.0 - ii;
  col += vec3(1.0, 0.8, 0.5) * pow(vn(vec2(atan(p.y, p.x) * 30.0, depth * 0.5 + zt * 2.0)), 6.0) * speed * smoothstep(0.05, 0.3, r) * 1.6;
  col *= 0.65 + 0.35 * u_k;
  gl_FragColor = outc(col, 1.0);
}`,
  },
  // Redstone dust circuits behind the card: signals race along the traces and light the lamps.
  'redstone-netz': {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t) => {
      const rs = RS.of(c, w, h)
      if (rs.bg) c.drawImage(rs.bg, 0, 0, w, h)
      const s = t / 1000
      const pt = rs.pt
      c.lineCap = 'square'
      c.lineJoin = 'miter'
      c.globalCompositeOperation = 'lighter'
      const red = glow('255,40,20')
      const lamp = glow('255,190,90')
      for (let i = 0; i < rs.traces.length; i++) {
        const tr = rs.traces[i]
        const speed = s < 3.6 ? 230 : 150
        const head = s < 3.6 ? (s - 0.35) * speed : ((s - 3.6 + tr.phase) % tr.period) * speed
        if (head < 0) continue
        if (head < tr.len + 80) {
          c.globalAlpha = 0.35
          c.strokeStyle = '#b3140c'
          c.lineWidth = 2
          strokeRange(c, tr, 0, Math.min(head, tr.len))
          c.globalAlpha = 1
          c.strokeStyle = '#ff3b22'
          c.lineWidth = 2.5
          strokeRange(c, tr, head - 60, head)
          c.strokeStyle = '#ffd0b0'
          c.lineWidth = 1.5
          strokeRange(c, tr, head - 10, head)
          if (head < tr.len) {
            along(tr, head, pt)
            blit(c, red, pt.x, pt.y, 16)
          }
        }
        const lit = head - tr.len
        if (lit > 0 && lit < speed * 2.2) {
          const a = Math.min(1, lit / 20) * Math.min(1, (speed * 2.2 - lit) / (speed * 0.8))
          const ex = tr.pts[tr.pts.length - 2]
          const ey = tr.pts[tr.pts.length - 1]
          c.globalAlpha = a
          c.fillStyle = '#ffcf6b'
          c.fillRect(ex - 6, ey - 6, 12, 12)
          c.fillStyle = '#fff3c4'
          c.fillRect(ex - 3, ey - 3, 6, 6)
          blit(c, lamp, ex, ey, 34)
        }
      }
      // the power source pulses
      const pulse = s < 3.6 ? 1 : 0.5 + 0.3 * Math.sin(s * 3)
      c.globalAlpha = pulse
      blit(c, red, rs.cx, rs.cy, 40 + (s < 0.6 ? (0.6 - s) * 300 : 0))
      c.globalAlpha = 1
      c.globalCompositeOperation = 'source-over'
      c.fillStyle = '#9b1208'
      c.fillRect(rs.cx - 7, rs.cy - 7, 14, 14)
      c.fillStyle = '#ff4b2b'
      c.fillRect(rs.cx - 5, rs.cy - 5, 4, 4)
      c.fillRect(rs.cx + 1, rs.cy + 1, 4, 4)
      c.fillRect(rs.cx + 1, rs.cy - 5, 4, 4)
      c.fillRect(rs.cx - 5, rs.cy + 1, 4, 4)
      // dim the whole circuit a bit in the idle loop so the text stays readable
      c.globalAlpha = s < 3.6 ? 0 : Math.min(0.3, (s - 3.6) * 0.3)
      c.fillStyle = '#000'
      c.fillRect(0, 0, w, h)
      c.globalAlpha = 1
    },
  },

  // Experience orbs burst out of the bottom, bounce, then pour into a filling XP bar (level up!).
  'xp-orbs': {
    rate: 34,
    max: 170,
    // makes this canvas's state the current one before particles spawn
    backdrop: (c, w, h) => void ORBS.of(c, w, h),
    spawn: (w, h, intro) => {
      const st = ORBS.at(w, h)
      if (intro) {
        const data: Orb = { delay: rnd(1.3, 2.6), tx: rnd(20, w - 20), w, h, st }
        return base({ x: w / 2 + rnd(-30, 30), y: h - 16, vx: rnd(-170, 170), vy: rnd(-560, -300), life: 7, size: rnd(0.8, 1.25), data })
      }
      const left = Math.random() < 0.5
      const x = left ? rnd(5, 20) : w - rnd(5, 20)
      const data: Orb = { delay: rnd(0.4, 0.8), tx: x, w, h, st }
      return base({ x, y: rnd(h * 0.3, h * 0.75), vx: left ? rnd(5, 30) : rnd(-30, -5), vy: rnd(-90, -30), life: 6, size: rnd(0.7, 1), data })
    },
    step: (p, dt, t) => {
      const d = p.data as Orb
      const orbs = d.st
      const by = d.h - 11
      if (p.age < d.delay) {
        p.vy += 420 * dt
        if (p.x < 6 || p.x > d.w - 6) p.vx = -p.vx
        if (p.y > d.h - 20 && p.vy > 0) p.vy *= -0.6
        return
      }
      const dx = d.tx - p.x
      const dy = by - p.y
      const dist = Math.hypot(dx, dy) || 1
      const acc = 500 + (p.age - d.delay) * 1800
      p.vx += (dx / dist) * acc * dt
      p.vy += (dy / dist) * acc * dt
      p.vx *= 1 - 4 * dt
      p.vy *= 1 - 4 * dt
      if (dist < 9) {
        p.age = p.life
        orbs.fill += 0.03
        orbs.ring = t
        orbs.rx = d.tx
        if (orbs.fill >= 1) {
          orbs.fill = 0
          orbs.lvl++
          orbs.flash = t
        }
      }
    },
    draw: (c, p, t) => {
      const s = (p.size * 14) | 0
      const ph = Math.sin(t * 0.009 + p.seed)
      c.globalAlpha = Math.min(1, p.age * 6)
      c.globalCompositeOperation = 'lighter'
      blit(c, glow('170,255,60'), p.x, p.y, s * 1.3)
      c.globalCompositeOperation = 'source-over'
      c.drawImage(orbSprite(ph > 0.5 ? 2 : ph > 0 ? 1 : ph > -0.5 ? 3 : 0), Math.round(p.x - s / 2), Math.round(p.y - s / 2), s, s)
    },
    overlay: (c, w, h, t) => {
      const orbs = ORBS.of(c, w, h)
      const by = h - 11
      const x0 = 14
      const bw = w - 28
      const fl = t - orbs.flash
      c.globalAlpha = 0.85
      c.fillStyle = '#0b1a05'
      c.fillRect(x0 - 1, by - 3, bw + 2, 6)
      c.fillStyle = fl < 500 ? '#ffffff' : '#7dd321'
      c.fillRect(x0, by - 2, bw * orbs.fill, 4)
      c.fillStyle = '#c5ff6b'
      c.fillRect(x0, by - 2, bw * orbs.fill, 1)
      c.fillStyle = '#0b1a05'
      for (let i = 1; i < 18; i++) c.fillRect(x0 + (bw * i) / 18, by - 2, 1, 4)
      c.globalAlpha = 1
      c.font = 'bold 11px ui-monospace, monospace'
      c.textAlign = 'center'
      const lv = String(orbs.lvl)
      c.fillStyle = '#0b1a05'
      c.fillText(lv, w / 2 + 1, by - 6)
      c.fillText(lv, w / 2 - 1, by - 6)
      c.fillText(lv, w / 2, by - 5)
      c.fillText(lv, w / 2, by - 7)
      c.fillStyle = '#9dff3a'
      c.fillText(lv, w / 2, by - 6)
      const rg = (t - orbs.ring) / 1000
      if (rg < 0.35) {
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = 1 - rg / 0.35
        blit(c, glow('200,255,90'), orbs.rx, by, 10 + rg * 60)
      }
      if (fl < 1400) {
        const a = 1 - fl / 1400
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = a
        blit(c, glow('190,255,80'), w / 2, by, 40 + fl * 0.12)
        c.globalCompositeOperation = 'source-over'
        c.font = 'bold 13px ui-monospace, monospace'
        c.fillStyle = '#eaffc0'
        c.fillText('LEVEL UP!', w / 2, by - 20 - fl * 0.02)
      }
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
    },
  },

  // A row of explosive blocks along the top goes off in a chain: flash, shockwave, debris, smoke.
  'tnt-kette': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t) => {
      tnt = TNT.of(c, w, h)
      if (!tntImg) tntImg = sprite(TNT_ART, { R: '#d8312a', r: '#8f1d18', W: '#efe9da', k: '#2b2b2b', g: '#6b6b6b' }, 4)
      const s = t / 1000
      const dt = tnt.clk(t)
      if (s < tnt.prev) tnt.prev = 0
      // fire the explosions whose time was crossed this frame
      for (let i = 0; i < tnt.n; i++) {
        const T = 0.5 + i * 0.2
        const bx = tnt.x0 + i * tnt.gap
        if (tnt.prev < T && s >= T) tntBoom(bx, tnt.y, t, true)
        const e = tntExplode(s, i)
        if (e > 0 && tnt.prev < e && s >= e) tntBoom(bx, tnt.y, t, false)
      }
      tnt.prev = s
      tnt.debris.step(dt, 640, 0.3)
      tnt.smoke.step(dt, -30, 1.2)
      // blocks
      const bs = 22
      for (let i = 0; i < tnt.n; i++) {
        const st = tntState(i, s)
        if (!st.vis) continue
        const bx = tnt.x0 + i * tnt.gap - bs / 2
        const by = tnt.y - bs / 2 + st.dy
        c.globalAlpha = 1
        c.drawImage(tntImg, bx, by - 4, bs, bs)
        if (st.lit) {
          const blink = Math.sin(t * 0.03) > 0
          if (blink) {
            c.globalAlpha = 0.8
            c.fillStyle = '#ffffff'
            c.fillRect(bx, by + 4, bs, bs - 8)
          }
          c.globalCompositeOperation = 'lighter'
          c.globalAlpha = 1
          blit(c, glow('255,200,80'), bx + bs / 2, by - 4, 7 + Math.random() * 4)
          c.globalCompositeOperation = 'source-over'
        }
      }
      // smoke
      const sm = tnt.smoke
      c.fillStyle = '#9a9a9a'
      for (let i = 0; i < sm.n; i++) {
        if (sm.c[i]) continue
        const l = sm.left(i)
        const r = Math.round(sm.size[i] * (1 + (1 - l) * 2))
        c.globalAlpha = l * 0.45
        c.fillRect(Math.round(sm.x[i] - r / 2), Math.round(sm.y[i] - r / 2), r, r)
      }
      c.globalCompositeOperation = 'lighter'
      const fire = glow('255,120,30')
      for (let i = 0; i < sm.n; i++) {
        if (!sm.c[i]) continue
        const l = sm.left(i)
        c.globalAlpha = l
        blit(c, fire, sm.x[i], sm.y[i], sm.size[i] * (0.6 + l))
      }
      c.globalCompositeOperation = 'source-over'
      // flashes and shockwaves
      c.globalCompositeOperation = 'lighter'
      for (const b of tnt.booms) {
        const a = (t - b.t) / 1000
        if (a > 0.7) continue
        c.globalAlpha = Math.max(0, 1 - a / 0.35)
        blit(c, glow('255,170,60'), b.x, b.y, 30 + a * 160)
        blit(c, glow('255,255,230'), b.x, b.y, 18 + a * 40)
        c.globalAlpha = Math.max(0, 1 - a / 0.7) * 0.9
        c.strokeStyle = '#ffe2a8'
        c.lineWidth = 3 * (1 - a / 0.7) + 0.5
        c.beginPath()
        c.arc(b.x, b.y, 8 + a * 190, 0, Math.PI * 2)
        c.stroke()
      }
      c.globalCompositeOperation = 'source-over'
      const last = 0.5 + (tnt.n - 1) * 0.2
      if (s > last && s < last + 0.4) {
        c.globalAlpha = (1 - (s - last) / 0.4) * 0.35
        c.fillStyle = '#fff4dc'
        c.fillRect(0, 0, w, h)
      }
      // debris cubes
      const d = tnt.debris
      for (let i = 0; i < d.n; i++) {
        const sz = d.size[i]
        c.globalAlpha = Math.min(1, d.left(i) * 3)
        c.fillStyle = TNT_COLORS[d.c[i]]
        c.fillRect(d.x[i] - sz / 2, d.y[i] - sz / 2, sz, sz)
      }
      c.globalAlpha = 1
    },
  },

  // Blocks rain down and stack up into a castle behind the card; flags wave, windows glow, then it
  // crumbles and builds itself again.
  burgbau: {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      const castle = CASTLE.of(c, w, h)
      const s = t / 1000
      const bs = castle.bs
      const g = c.createLinearGradient(0, h - 240, 0, h)
      g.addColorStop(0, 'rgba(255,140,80,0)')
      g.addColorStop(1, 'rgba(255,120,70,0.22)')
      c.fillStyle = g
      c.fillRect(0, h - 240, w, 240)
      const n = castle.bricks.length
      const o = { dx: 0, dy: 0, a: 1, hit: 0 }
      let done = 0
      for (let i = 0; i < n; i++) {
        const b = castle.bricks[i]
        brickAt(i, n, s, o)
        if (o.a <= 0) continue
        if (o.dy === 0 && o.dx === 0) done++
        c.globalAlpha = o.a * 0.92
        const img = castle.imgs[b.kind === 1 ? 3 : b.kind === 2 ? 4 : b.v]
        c.drawImage(img, b.x + o.dx, b.y + o.dy, bs, bs)
        if (o.hit > 0) {
          c.globalAlpha = o.hit * 0.7
          c.fillStyle = '#ffffff'
          c.fillRect(b.x, b.y, bs, bs)
          c.fillStyle = '#d6cbb8'
          const sp = (1 - o.hit) * 10
          c.fillRect(b.x - sp, b.y + bs - 2, 2, 2)
          c.fillRect(b.x + bs + sp - 2, b.y + bs - 2, 2, 2)
        }
      }
      c.globalAlpha = 1
      const built = done / Math.max(1, n)
      if (built > 0.97) {
        // windows glow, flags wave
        c.globalCompositeOperation = 'lighter'
        for (const wd of castle.windows) {
          c.globalAlpha = 0.55 + 0.25 * Math.sin(s * 7 + wd.x) * Math.sin(s * 3.1 + wd.y)
          blit(c, glow('255,160,60'), wd.x, wd.y, bs * 1.6)
        }
        c.globalCompositeOperation = 'source-over'
        c.globalAlpha = 1
        for (let i = 0; i < castle.flags.length; i++) {
          const f = castle.flags[i]
          c.fillStyle = '#3a2a1a'
          c.fillRect(f.x - 1, f.y - 26, 2, 26)
          c.fillStyle = i === 2 ? '#facc15' : '#dc2626'
          const fw = 16
          for (let x = 0; x < fw; x += 2) {
            const wv = Math.sin(s * 6 - x * 0.35 + i) * (x / fw) * 3
            c.fillRect(f.x + 1 + x, f.y - 26 + wv, 2, 9)
          }
        }
      }
      if (k > 0.5 && s < 3.6) {
        c.fillStyle = 'rgba(255,230,200,0.06)'
        c.fillRect(0, 0, w, h)
      }
    },
  },

  // Ender-purple motes spiral in from everywhere, implode with a flash and burst out again; then
  // a gentle swirl keeps drifting through the banner.
  'ender-partikel': {
    rate: 120,
    max: 360,
    trail: 0.28,
    spawn: (w, h, intro) => {
      const R = intro ? rnd(0.25, 0.62) * h : rnd(40, w * 0.55)
      const sp: Spiral = { r: R, a: rnd(0, Math.PI * 2), vr: intro ? -rnd(120, 220) : -rnd(14, 30), va: rnd(1.2, 2.2) * (Math.random() < 0.85 ? 1 : -1), pop: false, w, h }
      return base({ life: intro ? 5 : rnd(4, 7), size: pick([2, 2, 3, 3, 4]), color: pick(ENDER_COLS), data: sp, x: -100, y: -100 })
    },
    step: (p, dt, t) => {
      const d = p.data as Spiral
      if (!d.pop && t > 2350 && t < 3600) {
        d.pop = true
        d.vr = rnd(180, 420)
      }
      d.a += d.va * dt * (1 + 50 / (d.r + 25))
      d.r += d.vr * dt
      if (d.r < 3) p.age = p.life
      p.x = d.w / 2 + Math.cos(d.a) * d.r
      p.y = enderCy(d.h, t) + Math.sin(d.a) * d.r * 0.6
    },
    draw: (c, p) => {
      const d = p.data as Spiral
      const a = fadeIn(p) * Math.min(1, d.r / 30)
      c.globalAlpha = a
      c.fillStyle = p.color
      c.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size)
      if (p.size > 3) {
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = a * 0.6
        blit(c, glow('200,80,255'), p.x, p.y, 9)
        c.globalCompositeOperation = 'source-over'
      }
    },
    overlay: (c, w, h, t) => {
      const s = t / 1000
      const ecx = w / 2
      const ecy = enderCy(h, t)
      c.globalCompositeOperation = 'lighter'
      const core = s < 2.35 ? 0.3 + (s / 2.35) * 0.7 : s < 3.6 ? Math.max(0, 1 - (s - 2.35) * 2) : 0.25 + 0.1 * Math.sin(s * 2.5)
      c.globalAlpha = core
      blit(c, glow('190,70,255'), ecx, ecy, 26 + core * 30)
      if (s > 2.35 && s < 3.4) {
        const a = s - 2.35
        c.globalAlpha = Math.max(0, 1 - a)
        blit(c, glow('255,200,255'), ecx, ecy, 40 + a * 300)
        c.strokeStyle = '#f0abfc'
        c.lineWidth = 3 * (1 - a)
        c.beginPath()
        c.ellipse(ecx, ecy, a * 380, a * 230, 0, 0, Math.PI * 2)
        c.stroke()
      }
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
    },
  },
  // Vaporwave dream: pastel dusk, a perspective checkerboard rushing in, spinning wireframes, palms
  // and a VHS tracking line.
  vaporwave: {
    layer: 'back',
    rate: 0,
    spawn: none,
    draw: noDraw,
    backdrop: (c, w, h, t, k) => {
      const s = t / 1000
      const hy = h * 0.68
      const sky = c.createLinearGradient(0, h * 0.2, 0, hy)
      sky.addColorStop(0, '#140726')
      sky.addColorStop(0.55, '#3d1052')
      sky.addColorStop(1, '#b1488f')
      c.fillStyle = sky
      c.fillRect(0, 0, w, hy)
      // pastel cloud bands
      c.globalAlpha = 0.18
      c.fillStyle = '#ff9ad5'
      for (let i = 0; i < 5; i++) {
        const y = hy - 18 - i * 16
        const off = ((s * (6 + i * 3)) % (w + 120)) - 60
        c.fillRect(off - 80 + i * 37, y, 90 - i * 8, 3)
        c.fillRect(((off + w * 0.6) % (w + 120)) - 60, y + 6, 60, 2)
      }
      c.globalAlpha = 1
      // floor
      const spd = s < 3.6 ? 6 + (3.6 - s) * 6 : 1.6
      const zoff = s < 3.6 ? (6 * s + 3 * (3.6 * s - (s * s) / 2)) : 6 * 3.6 + 3 * 3.6 * 1.8 + (s - 3.6) * spd
      c.fillStyle = '#1b0a2e'
      c.fillRect(0, hy, w, h - hy)
      for (let y = hy + 1; y < h; y += 2) {
        const dy = y - hy
        const z = 90 / dy
        const row = Math.floor(z + zoff) & 1
        const tw = 34 / z
        const fog = Math.min(1, dy / 70)
        if (tw < 3) continue
        let i = Math.floor(-w / 2 / tw) - 1
        for (let x = w / 2 + i * tw; x < w; x += tw, i++) {
          if (((i & 1) ^ row) === 0) continue
          c.globalAlpha = fog * 0.9
          c.fillStyle = y & 2 ? '#c23f9e' : '#bb3c99'
          c.fillRect(x, y, tw + 0.5, 2)
        }
      }
      c.globalAlpha = 1
      const hg = c.createLinearGradient(0, hy - 14, 0, hy + 30)
      hg.addColorStop(0, 'rgba(255,140,220,0)')
      hg.addColorStop(0.4, 'rgba(255,150,220,0.55)')
      hg.addColorStop(1, 'rgba(120,230,255,0)')
      c.fillStyle = hg
      c.fillRect(0, hy - 14, w, 44)
      // palms
      const sw = Math.sin(s * 1.3)
      palm(c, 18, hy + 26, 110, 1, sw)
      palm(c, w - 14, hy + 30, 92, -1, -sw)
      // wireframes, zooming in during the intro
      const zi = s < 3.6 ? Math.min(1, s / 2.2) : 1
      const spin = s < 3.6 ? s * 2.4 : 3.6 * 2.4 + (s - 3.6) * 0.6
      c.lineWidth = 1.5
      c.globalCompositeOperation = 'lighter'
      const ox = w * 0.7
      const oy = h * 0.47
      for (let p = 0; p < 2; p++) {
        c.strokeStyle = p ? '#22d3ee' : '#f472b6'
        wire(c, OCTA, OCTA_E, ox, oy, 46 * zi, spin * 0.7, spin, p ? 1.5 : -1.5)
        wire(c, CUBE, CUBE_E, w * 0.3, hy + 26 - Math.sin(s * 1.5) * 4, 17 * zi, spin * 0.4 + 0.5, -spin * 0.8, p ? 1.2 : -1.2)
      }
      // orbit ring of dots around the octahedron
      c.fillStyle = '#fff1fb'
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2 + spin * 0.5
        const z = Math.sin(a)
        c.globalAlpha = 0.4 + 0.4 * (z + 1) * 0.5
        c.fillRect(ox + Math.cos(a) * 70 * zi, oy + z * 14 * zi + Math.cos(a) * 8, 2, 2)
      }
      c.globalCompositeOperation = 'source-over'
      c.globalAlpha = 1
      // VHS tracking band and overlay text
      const by = ((s * 40) % (h + 60)) - 30
      c.fillStyle = '#ffffff'
      for (let i = 0; i < 14; i++) {
        c.globalAlpha = 0.06 + Math.random() * 0.12
        c.fillRect(Math.random() * w, by + Math.random() * 12, 10 + Math.random() * 60, 1)
      }
      c.globalAlpha = s < 3.6 ? 0.9 : 0.55
      c.font = 'bold 11px ui-monospace, monospace'
      c.textAlign = 'left'
      c.fillStyle = '#f5f5f5'
      const sec = Math.floor(s)
      const label = `▶ PLAY   SP ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
      // shrink the label to fit narrow areas (it is about 185 px wide at 11 px)
      const lx = Math.min(12, Math.round(w * 0.04))
      const tw = c.measureText(label).width
      if (tw > w - lx * 2) c.font = `bold ${Math.max(5, Math.floor((11 * (w - lx * 2)) / tw))}px ui-monospace, monospace`
      c.fillText(label, lx, h - Math.min(10, Math.round(h * 0.06)))
      if (k > 0.5 && s < 0.5) {
        c.globalAlpha = 1 - s * 2
        c.fillStyle = '#0ff'
        c.fillRect(0, 0, w, h)
      }
      c.globalAlpha = 1
    },
  },

  // A hacker terminal takes over the card in a cascade of logs, flashes ACCESS GRANTED, then shrinks
  // into a small live log in the banner corner (in a big area: a panel in the bottom corner).
  'hacker-terminal': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t) => {
      const st = termState(c, w, h, t)
      const s = t / 1000
      const e = Math.min(1, Math.max(0, (s - 3.2) / 0.8))
      const ease = e * e * (3 - 2 * e)
      // box: whole card in the intro, easing into the idle panel
      const x = Math.round(6 + (st.px - 6) * ease)
      const y = Math.round(6 + (st.py - 6) * ease)
      const bw = Math.round(w - 12 + (st.pw - (w - 12)) * ease)
      const bh = Math.round(h - 12 + (st.ph - (h - 12)) * ease)
      const fs = e < 0.5 ? 10 : st.fs
      const lh = e < 0.5 ? 12 : st.lh
      c.globalAlpha = 0.86 - (st.area ? 0.18 : 0.08) * ease
      c.fillStyle = '#020c06'
      c.fillRect(x, y, bw, bh)
      c.globalAlpha = 1
      c.strokeStyle = '#22c55e'
      c.lineWidth = 1
      c.strokeRect(x + 0.5, y + 0.5, bw - 1, bh - 1)
      c.fillStyle = '#14532d'
      c.fillRect(x + 1, y + 1, bw - 2, 11)
      c.textAlign = 'left'
      c.textBaseline = 'alphabetic'
      c.font = `9px ${TERM_FONT}`
      c.fillStyle = '#86efac'
      c.save()
      c.beginPath()
      c.rect(x + 1, y + 1, bw - 2, bh - 2)
      c.clip()
      c.fillText('breach.sh — tty1', x + 5, y + 10)
      c.fillStyle = Math.floor(s * 2) % 2 ? '#4ade80' : '#166534'
      c.fillRect(x + bw - 9, y + 4, 4, 4)
      // scrolling log: one line per row, each cut to the box width
      const rate = s < 3.6 ? 24 : 1.6
      const n = s < 3.6 ? s * rate : 3.6 * 24 + (s - 3.6) * rate
      const cur = Math.floor(n)
      const top = y + 13
      const vis = Math.max(1, Math.floor((bh - 16) / lh))
      const lines = termCut(c, st, fs, bw - 12)
      c.font = `${fs}px ${TERM_FONT}`
      const L = lines.length
      const cw = st.cw[fs]
      for (let i = 0; i < vis; i++) {
        const li = cur - (vis - 1 - i)
        if (li < 0) continue
        const idx = li % L
        const by = top + 2 + (i + 1) * lh - 3
        const str = lines[idx]
        c.fillStyle = TERM_COLS[st.kinds[idx]]
        if (li === cur) {
          // the line being typed: reveal it character by character
          const k = Math.floor((n - cur) * str.length)
          if (k > 0) c.fillText(k >= str.length ? str : str.slice(0, k), x + 6, by)
          if (Math.floor(s * 3) % 2 === 0) {
            c.fillStyle = '#4ade80'
            c.fillRect(Math.round(x + 6 + k * cw + 1), by - fs + 2, Math.max(4, Math.round(cw)), fs)
          }
        } else c.fillText(str, x + 6, by)
      }
      // scanlines
      c.fillStyle = '#000'
      c.globalAlpha = 0.2
      for (let yy = top; yy < y + bh; yy += 3) c.fillRect(x, yy, bw, 1)
      c.restore()
      c.globalAlpha = 1
      // ACCESS GRANTED
      if (s > 2.4 && s < 3.4) {
        const blink = Math.floor(s * 8) % 2 === 0
        const cx = Math.round(w / 2)
        const cy = Math.round(h / 2)
        const gw = Math.min(184, w - 24)
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = 0.8
        blit(c, glow('60,255,120'), cx, cy, 140)
        c.globalCompositeOperation = 'source-over'
        c.globalAlpha = 1
        c.fillStyle = '#031a0b'
        c.fillRect(cx - gw / 2, cy - 22, gw, 44)
        c.strokeStyle = '#4ade80'
        c.lineWidth = 2
        c.strokeRect(cx - gw / 2, cy - 22, gw, 44)
        if (blink) {
          c.font = `bold ${gw < 184 ? 15 : 18}px ui-monospace, monospace`
          c.textAlign = 'center'
          c.fillStyle = '#bbf7d0'
          c.fillText('ACCESS GRANTED', cx, cy + 6)
          c.textAlign = 'left'
        }
      }
    },
  },

  // 8-bit space shooter: a starfield, waves of pixel aliens, lasers and explosions; afterwards the
  // battle continues in the banner.
  'pixel-shooter': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t) => {
      const shoot = SHOOT.of(c, w, h)
      const img = shooterSprites()
      const s = t / 1000
      const dt = shoot.clk(t)
      const ie = Math.min(1, Math.max(0, (s - 3.3) / 1))
      const m = ie * ie * (3 - 2 * ie)
      // play field: whole card in the intro, the banner later
      const fh = h + (Math.min(90, h * 0.22) - h) * m
      const shipY = fh - 18 - 8 * (1 - m)
      // stars
      const st = shoot.stars
      const warp = s < 3.6 ? 4 : 1
      for (let i = 0; i < st.length; i += 3) {
        st[i + 1] += st[i + 2] * 22 * warp * dt
        if (st[i + 1] > h) ((st[i + 1] = 0), (st[i] = Math.random() * w))
        if (st[i + 1] > fh) continue
        c.globalAlpha = 0.25 + st[i + 2] * 0.2
        c.fillStyle = st[i + 2] > 2 ? '#ffffff' : '#93c5fd'
        c.fillRect(st[i] | 0, st[i + 1] | 0, 1, st[i + 2] * (warp > 1 ? 3 : 1))
      }
      c.globalAlpha = 1
      // aliens
      const frame = Math.floor(s * 3) % 2
      const spread = w * (0.86 - 0.12 * m)
      const ax0 = (w - spread) / 2
      const top = 18 + (1 - m) * (40 + Math.sin(s * 1.3) * 20)
      const rowH = 22 - 6 * m
      let target = w / 2
      let best = 1e9
      for (let i = 0; i < shoot.foes.length; i++) {
        const f = shoot.foes[i]
        if (f.dead >= 0 && s - f.dead > 2.2) f.dead = -1
        if (f.dead >= 0) continue
        const fx = ax0 + f.bx * spread + Math.sin(s * 1.1) * 18 * (1 - m * 0.5)
        const fy = top + f.by * rowH + Math.sin(s * 2.2 + i) * 3
        const fimg = img[f.kind * 2 + frame]
        c.drawImage(fimg, Math.round(fx - 8), Math.round(fy - 7))
        const d = Math.abs(fx - shoot.ship)
        if (d < best) ((best = d), (target = fx))
        // hits
        const sh = shoot.shots
        for (let k = sh.n - 1; k >= 0; k--) {
          if (Math.abs(sh.x[k] - fx) < 9 && Math.abs(sh.y[k] - fy) < 8) {
            sh.kill(k)
            f.dead = s
            shoot.score += 50 * (f.kind + 1)
            for (let q = 0; q < 22; q++) {
              const a = rnd(0, Math.PI * 2)
              const v = rnd(30, 170)
              shoot.boom.add(fx, fy, Math.cos(a) * v, Math.sin(a) * v, rnd(0.3, 0.8), rnd(1.5, 3.5), Math.floor(Math.random() * BOOM_COLS.length))
            }
            break
          }
        }
        if (Math.random() < dt * 0.25) shoot.bombs.add(fx, fy + 6, 0, 90, 3, 2, 0)
      }
      // ship
      shoot.ship += (target - shoot.ship) * Math.min(1, dt * 3)
      shoot.cool -= dt
      if (shoot.cool <= 0 && (best < 14 || s < 3.6)) {
        shoot.cool = s < 3.6 ? 0.14 : 0.45
        shoot.shots.add(shoot.ship, shipY - 6, 0, -380, 2, 2, 0)
      }
      c.drawImage(img[4], Math.round(shoot.ship - 9), Math.round(shipY - 7))
      c.fillStyle = Math.random() < 0.5 ? '#fb923c' : '#fde047'
      c.fillRect(Math.round(shoot.ship - 1), Math.round(shipY + 7), 2, 2 + Math.random() * 4)
      // shots, bombs, explosions
      shoot.shots.step(dt, 0)
      shoot.bombs.step(dt, 0)
      shoot.boom.step(dt, 0, 2)
      c.globalCompositeOperation = 'lighter'
      const sh = shoot.shots
      for (let i = sh.n - 1; i >= 0; i--) {
        if (sh.y[i] < -10) {
          sh.kill(i)
          continue
        }
        c.fillStyle = '#7dd3fc'
        c.fillRect(sh.x[i] - 1, sh.y[i] - 5, 2, 8)
        c.globalAlpha = 0.5
        blit(c, glow('125,211,252'), sh.x[i], sh.y[i], 6)
        c.globalAlpha = 1
      }
      const bo = shoot.bombs
      for (let i = bo.n - 1; i >= 0; i--) {
        if (bo.y[i] > fh) {
          bo.kill(i)
          continue
        }
        c.fillStyle = '#f43f5e'
        c.fillRect(bo.x[i] - 1, bo.y[i] - 2, 2, 4)
      }
      c.globalCompositeOperation = 'source-over'
      const b = shoot.boom
      for (let i = 0; i < b.n; i++) {
        c.globalAlpha = b.left(i)
        c.fillStyle = BOOM_COLS[b.c[i]]
        const sz = b.size[i]
        c.fillRect(b.x[i] - sz / 2, b.y[i] - sz / 2, sz, sz)
      }
      c.globalAlpha = 0.9
      c.font = 'bold 8px ui-monospace, monospace'
      c.textAlign = 'right'
      c.fillStyle = '#fef08a'
      c.fillText(`1UP ${String(shoot.score).padStart(6, '0')}`, w - 8, 10)
      c.globalAlpha = 1
    },
  },

  // A pixel-art cherry branch blooms in the corner; gusts carry fluttering pixel petals over the card.
  'pixel-sakura': {
    rate: 46,
    max: 260,
    spawn: (w, h, intro) => {
      if (intro) return base({ x: w + 8, y: rnd(-10, h * 0.9), vx: rnd(-280, -150), vy: rnd(-30, 50), life: 5, size: pick([2, 3, 3]), rot: rnd(0, 6), vr: rnd(4, 9), color: pick(SAK_COLS) })
      const sak = SAK.at(w, h)
      const b = sak.blooms.length ? pick(sak.blooms) : { x: w * 0.8, y: 20 }
      return base({ x: sak.ax + b.x, y: sak.ay + b.y, vx: rnd(-20, 5), vy: rnd(5, 20), life: 12, size: pick([2, 3, 3]), rot: rnd(0, 6), vr: rnd(3, 7), color: pick(SAK_COLS) })
    },
    step: (p, dt, t) => {
      const g = gust(t)
      p.vx += (-25 - g * 55 - p.vx) * 0.8 * dt
      p.vy += (26 + Math.sin(t * 0.004 + p.seed) * 18 - p.vy) * 1.2 * dt
    },
    draw: (c, p) => {
      const fw = Math.max(1, Math.round(Math.abs(Math.cos(p.rot)) * p.size))
      c.globalAlpha = fadeIn(p)
      c.fillStyle = p.color
      const x = Math.round(p.x)
      const y = Math.round(p.y)
      c.fillRect(x, y, fw, p.size)
      if (p.size > 2 && fw > 1) {
        c.fillStyle = '#fff5fa'
        c.fillRect(x, y, 1, 1)
      }
    },
    backdrop: (c, w, h, t) => {
      const sak = SAK.of(c, w, h)
      if (!sak.branch) return
      const s = t / 1000
      const ang = Math.sin(s * 0.9) * 0.012 + gust(t) * 0.02
      c.save()
      c.translate(w, 0)
      c.rotate(ang)
      c.translate(-w, 0)
      c.drawImage(sak.branch, sak.ax, sak.ay, sak.bw, sak.bh)
      const n = sak.blooms.length
      for (let i = 0; i < n; i++) {
        const b = sak.blooms[i]
        const appear = s < 3.6 ? Math.min(1, Math.max(0, (s - b.s * 2.6) * 4)) : 1
        if (appear <= 0) continue
        const x = Math.round(sak.ax + b.x)
        const y = Math.round(sak.ay + b.y)
        const r = appear < 1 ? Math.ceil(appear * 3) : 3
        c.globalAlpha = 1
        c.fillStyle = SAK_COLS[b.c]
        c.fillRect(x - r, y - 1, r * 2 + 1, 3)
        c.fillRect(x - 1, y - r, 3, r * 2 + 1)
        c.fillStyle = SAK_COLS[(b.c + 1) % 4]
        c.fillRect(x - r + 1, y - r + 1, 2, 2)
        c.fillStyle = '#fde68a'
        c.fillRect(x, y, 1, 1)
      }
      c.restore()
      c.globalAlpha = 1
    },
  },

  // A golden winged shield bursts out of the card in a spiral storm of green and gold; afterwards an
  // energy shield of hex cells ripples around the rim.
  'totem-schild': {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t) => {
      const totem = TOTEM.of(c, w, h)
      if (!totemImg) totemImg = sprite(EMBLEM, { Y: '#facc15', G: '#16a34a', W: '#fef9c3' }, 4)
      const s = t / 1000
      const dt = totem.clk(t)
      const cx = w / 2
      const cy = h * 0.42
      const P = totem.p
      // spiral emitter: strong in the intro, small sparks from the bottom corners later
      totem.emit += dt * (s < 1.9 ? 220 : s < 3.6 ? 40 : 6)
      while (totem.emit >= 1) {
        totem.emit -= 1
        if (s < 3.6) {
          const a = s * 9 + (P.n % 2) * Math.PI + rnd(-0.2, 0.2)
          const v = rnd(90, 260)
          P.add(cx, cy, Math.cos(a) * v, Math.sin(a) * v - 40, rnd(1, 2.2), rnd(2, 4), Math.floor(Math.random() * TOTEM_COLS.length), a)
        } else {
          const left = Math.random() < 0.5
          P.add(left ? 8 : w - 8, h - 8, left ? rnd(10, 50) : rnd(-50, -10), rnd(-90, -40), rnd(1.2, 2), rnd(1.5, 3), Math.floor(Math.random() * TOTEM_COLS.length))
        }
      }
      // curl particles around their path (the spiral look)
      for (let i = 0; i < P.n; i++) {
        const vx = P.vx[i]
        const vy = P.vy[i]
        const k = 2.6 * dt
        P.vx[i] = vx - vy * k
        P.vy[i] = vy + vx * k
      }
      P.step(dt, 60, 0.9)
      // golden rays + emblem in the intro
      if (s < 3.6) {
        const pop = Math.min(1, s / 0.45)
        const sc = s < 0.45 ? 1.25 * (1 - Math.pow(1 - pop, 3)) : 1.25 - Math.min(0.15, (s - 0.45) * 0.3)
        const fade = s < 2.6 ? 1 : Math.max(0, 1 - (s - 2.6) / 0.9)
        const rise = s < 2.6 ? 0 : (s - 2.6) * 60
        c.globalCompositeOperation = 'lighter'
        c.globalAlpha = fade * 0.5
        c.fillStyle = '#fde047'
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2 + s * 0.8
          c.beginPath()
          c.moveTo(cx, cy - rise)
          c.lineTo(cx + Math.cos(a - 0.08) * 260, cy - rise + Math.sin(a - 0.08) * 260)
          c.lineTo(cx + Math.cos(a + 0.08) * 260, cy - rise + Math.sin(a + 0.08) * 260)
          c.fill()
        }
        c.globalAlpha = fade
        blit(c, glow('250,220,90'), cx, cy - rise, 110 * sc)
        c.globalCompositeOperation = 'source-over'
        if (totemImg) {
          const iw = totemImg.width * 0.5 * sc * 1.6
          const ih = totemImg.height * 0.5 * sc * 1.6
          c.globalAlpha = fade
          c.imageSmoothingEnabled = false
          c.drawImage(totemImg, Math.round(cx - iw / 2), Math.round(cy - rise - ih / 2), iw, ih)
          c.imageSmoothingEnabled = true
        }
        if (s < 0.35) {
          c.globalAlpha = (0.35 - s) * 2.2
          c.fillStyle = '#fffbe0'
          c.fillRect(0, 0, w, h)
        }
      }
      // particles
      for (let i = 0; i < P.n; i++) {
        const sz = P.size[i]
        c.globalAlpha = Math.min(1, P.left(i) * 2.5)
        c.fillStyle = TOTEM_COLS[P.c[i]]
        c.fillRect(Math.round(P.x[i] - sz / 2), Math.round(P.y[i] - sz / 2), sz, sz)
      }
      // hex energy shield around the rim
      const hx = totem.hexes
      const wave = s < 3.6 ? s * totem.per * 0.5 : (s * 220) % totem.per
      const base = s < 3.6 ? 0.15 : 0.06
      c.lineWidth = 1.2
      for (let i = 0; i < hx.length; i += 3) {
        let d = Math.abs(hx[i + 2] - wave)
        d = Math.min(d, totem.per - d)
        const a = base + Math.exp(-d / 40) * 0.85
        if (a < 0.03) continue
        c.globalAlpha = a
        c.strokeStyle = a > 0.5 ? '#fef08a' : '#4ade80'
        const x = hx[i]
        const y = hx[i + 1]
        c.beginPath()
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2 + Math.PI / 6
          const px = x + Math.cos(ang) * 7
          const py = y + Math.sin(ang) * 7
          if (k) c.lineTo(px, py)
          else c.moveTo(px, py)
        }
        c.closePath()
        c.stroke()
      }
      c.globalAlpha = 1
    },
  },

  // An original pixel dragon (sprite frames on a low-resolution canvas for real pixels): swoops up
  // across the card breathing fire in the intro, then cruises back and forth over the banner,
  // flapping, blinking, puffing smoke and now and then breathing a burst of fire.
  pixeldrache: {
    rate: 0,
    spawn: none,
    draw: noDraw,
    overlay: (c, w, h, t) => {
      const st = dragonState(c, w, h)
      if (!st) return
      const art = dragonArt()
      const { lc, low, q } = st
      const s = t / 1000
      const dt = st.clk(t)
      const L = w / q
      const H = h / q
      // flight path
      let breathe = false
      if (s < 3.8) {
        const p = Math.max(0, s) / 3.8
        dragonLoop(3.8, L, H, drgPos)
        const sm = p * p * (3 - 2 * p)
        drgPos.x = -40 + (drgPos.x + 40) * (p * 0.8 + sm * 0.2)
        drgPos.y = H * 0.7 + (drgPos.y - H * 0.7) * sm - Math.sin(p * Math.PI) * H * 0.08
        drgPos.dir = 1
        breathe = s > 1.3 && s < 2.5
      } else {
        dragonLoop(s, L, H, drgPos)
        // one pass per half loop; most passes get a fire burst near the middle
        const v = (DRG_U0 + ((s - 3.8) / DRG_LOOP) * Math.PI * 2 - Math.PI / 2) / Math.PI
        const k = Math.floor(v)
        const a = 0.28 + hash(k + 7) * 0.3
        breathe = hash(k) > 0.25 && v - k > a && v - k < a + 0.14
      }
      const x = drgPos.x
      const y = drgPos.y
      const dir = drgPos.dir
      const vx = st.x < -900 || dt <= 0 ? 0 : (x - st.x) / dt
      const vy = st.x < -900 || dt <= 0 ? 0 : (y - st.y) / dt
      st.x = x
      st.y = y
      st.wing += dt * (breathe ? 5 : 9)
      const f = Math.floor(st.wing) % 4
      const bob = art.bob[f]
      const ox = Math.round(x)
      const oy = Math.round(y)
      // fire from the mouth, smoke puffs from the nostrils in between
      const mx = ox + dir * 21
      const my = oy - 3 + bob
      const F = st.fire
      if (breathe) {
        st.emit += dt * 110
        while (st.emit >= 1) {
          st.emit -= 1
          F.add(mx, my + rnd(-1, 1), vx * 0.6 + dir * rnd(60, 100), vy * 0.5 + rnd(-6, 20), rnd(0.4, 0.8), rnd(1.4, 3), Math.random() < 0.3 ? 0 : 1)
        }
      } else {
        st.emit = 0
        st.puff -= dt
        if (st.puff <= 0) {
          st.puff = rnd(0.9, 2.2)
          F.add(ox + dir * 19, oy - 6 + bob, vx * 0.5 + dir * 4, rnd(-14, -8), rnd(0.8, 1.3), 1, 9)
        }
      }
      F.step(dt, -18, 1.4)
      lc.clearRect(0, 0, low.width, low.height)
      // tail behind the body, swinging in a travelling wave
      const ax = ox - dir * 9
      const ay = oy + 4 + bob
      const tp = s * 4.5
      const N = 14
      let ty = ay
      for (let i = 0; i < N; i++) {
        const fr = i / N
        const cx = ax - dir * i
        ty = ay + Math.round(Math.sin(tp - i * 0.38) * 3 * fr + fr * 1.5)
        const th = Math.max(1, Math.round(3.2 * (1 - fr) + 0.6))
        lc.fillStyle = '#1c0b33'
        lc.fillRect(cx, ty - 1, 1, th + 2)
        lc.fillStyle = '#7c3aed'
        lc.fillRect(cx, ty, 1, th)
        if (th > 1) {
          lc.fillStyle = '#fbcfe8'
          lc.fillRect(cx, ty + th - 1, 1, 1)
        }
      }
      const tipX = ax - dir * N
      lc.drawImage(art.tip[dir > 0 ? 0 : 1], dir > 0 ? tipX - 4 : tipX, ty - 1)
      // body, head and wings
      const fl = dir > 0 ? 0 : 1
      const fi = breathe ? 4 + f : f
      lc.drawImage(art.fr[fl][fi], ox - (dir > 0 ? DRG_AX : DRG_W - DRG_AX), oy - DRG_AY)
      // blink every few seconds
      if (s % 3.7 < 0.13) {
        const ex = art.eye[f * 2]
        const ey = art.eye[f * 2 + 1]
        lc.fillStyle = '#7c3aed'
        lc.fillRect(ox - (dir > 0 ? DRG_AX : DRG_W - DRG_AX) + (dir > 0 ? ex : DRG_W - 2 - ex), oy - DRG_AY + ey, 2, 2)
      }
      // flames and smoke as chunky pixels
      for (let i = 0; i < F.n; i++) {
        const l = F.left(i)
        if (F.c[i] === 9) {
          lc.globalAlpha = l * 0.6
          lc.fillStyle = '#c4b5fd'
          const sz = l > 0.5 ? 1 : 2
          lc.fillRect(Math.round(F.x[i]), Math.round(F.y[i]), sz, sz)
          continue
        }
        const ci = Math.min(5, F.c[i] + Math.floor((1 - l) * 5))
        lc.globalAlpha = Math.min(1, l * 2.5)
        lc.fillStyle = DRG_FIRE[ci]
        const sz = Math.max(1, Math.round(F.size[i] * (0.6 + (1 - l) * 1.2)))
        lc.fillRect(Math.round(F.x[i] - sz / 2), Math.round(F.y[i] - sz / 2), sz, sz)
      }
      lc.globalAlpha = 1
      c.imageSmoothingEnabled = false
      c.drawImage(low, 0, 0, low.width * q, low.height * q)
      c.imageSmoothingEnabled = true
      // soft glow on the flames
      if (F.n) {
        c.globalCompositeOperation = 'lighter'
        const g = glow('236,120,250')
        for (let i = 0; i < F.n; i += 2) {
          if (F.c[i] === 9) continue
          c.globalAlpha = F.left(i) * 0.3
          blit(c, g, F.x[i] * q, F.y[i] * q, 6 * q)
        }
        if (breathe) {
          c.globalAlpha = 0.5
          blit(c, g, mx * q, my * q, 9 * q)
        }
        c.globalCompositeOperation = 'source-over'
        c.globalAlpha = 1
      }
    },
  },
}
